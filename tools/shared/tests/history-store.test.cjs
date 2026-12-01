"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createStore } = require("../history-store.js");

// Transactions stage both stores and commit atomically. Tests include reopening
// via a separate connection and injected aborts; browser QA uses native IndexedDB.
function fixture() {
  const databases = new Map();
  const control = { abortNext: false, pause: false, release: null };
  return { control, indexedDB: {
    open(name) {
      const request = {};
      setImmediate(() => {
        const fresh = !databases.has(name);
        if (fresh) databases.set(name, { stores: new Map(), tail: Promise.resolve() });
        const state = databases.get(name);
        request.result = {
          objectStoreNames: { contains: (key) => state.stores.has(key) },
          createObjectStore(key, options) { state.stores.set(key, { keyPath: options.keyPath, rows: new Map() }); },
          close() {},
          transaction(names, mode) {
            const operations = [];
            let aborted = false;
            const tx = {
              abort() { aborted = true; },
              objectStore(key) {
                function enqueue(kind, data) { const req = {}; operations.push({ key, kind, data: structuredClone(data), req }); return req; }
                return { put: (data) => enqueue("put", data), get: (id) => enqueue("get", id), getAll: () => enqueue("all"), delete: (id) => enqueue("delete", id) };
              }
            };
            state.tail = state.tail.then(async () => {
              await new Promise(setImmediate);
              const staged = new Map(names.map((key) => [key, structuredClone(state.stores.get(key))]));
              for (const { key, kind, data, req } of operations) {
                const store = staged.get(key);
                if (kind === "put") store.rows.set(data[store.keyPath], data);
                else if (kind === "delete") store.rows.delete(data);
                else req.result = structuredClone(kind === "all" ? [...store.rows.values()] : store.rows.get(data));
                req.onsuccess?.({ target: req });
              }
              if (mode === "readwrite" && control.pause) await new Promise((resolve) => { control.release = resolve; });
              if (aborted || (mode === "readwrite" && control.abortNext)) {
                control.abortNext = false; tx.error = new Error("Simulated abort"); tx.onabort?.(); return;
              }
              if (mode === "readwrite") for (const [key, value] of staged) state.stores.set(key, value);
              tx.oncomplete?.();
            });
            return tx;
          }
        };
        if (fresh) request.onupgradeneeded?.();
        request.onsuccess?.();
      });
      return request;
    }
  } };
}
const summary = { name: "样机 A", mode: "供暖 SCOP", result: "SCOP 3.603" };

test("every calculation is retained across reopen, independently for all four scopes", async () => {
  const f = fixture(), store = createStore(f.indexedDB);
  const first = await store.append("scop-heating", { input: { designLoad: "10" } }, summary);
  const second = await store.append("scop-heating", { input: { designLoad: "12" } }, summary);
  for (const scope of ["scop-cooling", "pump", "temperature"]) await store.append(scope, { input: { scope } }, summary);
  const reopened = createStore(f.indexedDB);
  const heating = await reopened.load("scop-heating");
  assert.deepEqual(heating.records.map((row) => row.id), [second.id, first.id]);
  assert.equal(heating.activeId, second.id);
  for (const scope of ["scop-cooling", "pump", "temperature"]) assert.equal((await reopened.load(scope)).records.length, 1);
});

test("saved input is captured immediately before database opening or later edits", async () => {
  const f = fixture(), store = createStore(f.indexedDB);
  const data = { input: { points: { C: { method: "bracket", capacity2: "6.123456789" } } } };
  const pending = store.append("scop-heating", data, summary);
  data.input.points.C.capacity2 = "99";
  await pending;
  assert.equal((await store.load("scop-heating")).records[0].data.input.points.C.capacity2, "6.123456789");
});

test("selecting an old record and clearing current state keep the complete history", async () => {
  const f = fixture(), store = createStore(f.indexedDB);
  const old = await store.append("pump", { operation: "heating" }, summary);
  await store.append("pump", { operation: "cooling" }, summary);
  await store.setActive("pump", old.id);
  assert.equal((await createStore(f.indexedDB).load("pump")).activeId, old.id);
  await store.setActive("pump", null);
  const state = await createStore(f.indexedDB).load("pump");
  assert.equal(state.activeId, null); assert.equal(state.records.length, 2);
});

test("an aborted append changes neither history nor selected record", async () => {
  const f = fixture(), store = createStore(f.indexedDB);
  const saved = await store.append("temperature", { round: 1 }, summary);
  f.control.abortNext = true;
  await assert.rejects(store.append("temperature", { round: 2 }, summary), /abort/);
  const state = await store.load("temperature");
  assert.equal(state.records.length, 1); assert.equal(state.activeId, saved.id);
});

test("saving resolves only after commit and missing, blocked or timed-out databases reject", async () => {
  const f = fixture(), store = createStore(f.indexedDB);
  await store.load("pump"); f.control.pause = true;
  let complete = false;
  const pending = store.append("pump", { capacity: 10 }, summary).then(() => { complete = true; });
  while (!f.control.release) await new Promise(setImmediate);
  assert.equal(complete, false);
  f.control.release(); await pending; assert.equal(complete, true);
  await assert.rejects(createStore(null).load("pump"), /IndexedDB/);
  await assert.rejects(createStore({ open() { const req = {}; setImmediate(() => req.onblocked()); return req; } }).load("pump"), /占用/);
  await assert.rejects(createStore({ open() { return {}; } }, 25).load("pump"), /超时/);
});

test("deleting a selected record persists across reopen and clears only its own selection", async () => {
  const f = fixture(), store = createStore(f.indexedDB);
  const old = await store.append("scop-heating", { load: 10 }, summary);
  const selected = await store.append("scop-heating", { load: 12 }, summary);
  const cooling = await store.append("scop-cooling", { load: 15 }, summary);
  assert.equal(await store.remove("scop-heating", selected.id), true);
  const reopened = createStore(f.indexedDB), heating = await reopened.load("scop-heating");
  assert.deepEqual(heating.records.map((row) => row.id), [old.id]);
  assert.equal(heating.activeId, null);
  assert.equal((await reopened.load("scop-cooling")).activeId, cooling.id);
  await store.remove("scop-heating", old.id);
  assert.deepEqual(await reopened.load("scop-heating"), { records: [], activeId: null });
});

test("deletion cannot remove a different tool's record or change the remaining selection", async () => {
  const f = fixture(), store = createStore(f.indexedDB);
  const old = await store.append("pump", { operation: "heating" }, summary);
  const selected = await store.append("pump", { operation: "cooling" }, summary);
  assert.equal(await store.remove("temperature", old.id), false);
  assert.equal((await store.load("pump")).records.length, 2);
  await store.remove("pump", old.id);
  assert.equal((await store.load("pump")).activeId, selected.id);
  assert.equal(await store.remove("pump", "missing"), false);
});

test("an aborted deletion retains both the record and its selected state", async () => {
  const f = fixture(), store = createStore(f.indexedDB);
  const row = await store.append("temperature", { round: 1 }, summary);
  f.control.abortNext = true;
  await assert.rejects(store.remove("temperature", row.id), /abort/);
  const state = await createStore(f.indexedDB).load("temperature");
  assert.equal(state.records.length, 1); assert.equal(state.activeId, row.id);
});
