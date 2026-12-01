"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createStore } = require("../storage.js");

// Deliberately small IndexedDB event fixture: writes only become visible after
// commit. Browser QA additionally exercises the native IndexedDB implementation.
function fixture() {
  const databases = new Map();
  const transactions = [];
  let opens = 0, abortNext = false;
  const db = {
    objectStoreNames: { contains: (name) => databases.has(name) },
    createObjectStore(name) { databases.set(name, new Map()); },
    close() {},
    transaction(names, mode) {
      const staged = new Map(names.map((name) => [name, new Map(databases.get(name))]));
      const reads = [], writes = [];
      const tx = {
        mode, error: null, aborted: false,
        objectStore(name) {
          return {
            getAll() { const request = {}; reads.push(() => request.onsuccess?.({ target: { result: structuredClone([...staged.get(name).values()]) } })); return request; },
            get(key) { const request = {}; reads.push(() => request.onsuccess?.({ target: { result: structuredClone(staged.get(name).get(key)) } })); return request; },
            put(value) { const clone = structuredClone(value); writes.push(() => staged.get(name).set(name === "cases" ? clone.operation : clone.key, clone)); return {}; },
            delete(key) { writes.push(() => staged.get(name).delete(key)); return {}; }
          };
        },
        abort() { this.aborted = true; this.error = new Error("aborted"); this.onabort?.(); }
      };
      transactions.push(tx);
      setImmediate(() => {
        if (tx.aborted) return;
        reads.forEach((read) => read());
        if (abortNext) { abortNext = false; tx.abort(); return; }
        writes.forEach((write) => write());
        if (mode === "readwrite") for (const [name, values] of staged) databases.set(name, values);
        tx.oncomplete?.();
      });
      return tx;
    }
  };
  const indexedDB = {
    open() {
      opens++;
      const request = { result: db };
      setImmediate(() => {
        if (!databases.size) request.onupgradeneeded?.();
        request.onsuccess?.();
      });
      return request;
    }
  };
  return { indexedDB, transactions, get opens() { return opens; }, abortNext() { abortNext = true; } };
}
const record = (operation, value) => ({ schemaVersion: 1, operation, input: { operation, measuredCapacityKw: value }, result: { capacityKw: value }, savedAt: "2026-12-01T00:00:00.000Z", demo: false });

test("first open creates stores and returns an empty heating state", async () => {
  const f = fixture(), store = createStore(f.indexedDB);
  assert.deepEqual(await store.readState(), { records: [], activeOperation: "heating" });
  assert.equal(f.transactions[0].mode, "readonly");
});
test("heating and cooling survive a fresh store instance, with the last calculated tab restored", async () => {
  const f = fixture(), first = createStore(f.indexedDB);
  await first.saveCase(record("heating", "10")); await first.saveCase(record("cooling", "12"));
  const state = await createStore(f.indexedDB).readState();
  assert.equal(state.activeOperation, "cooling"); assert.equal(state.records.length, 2);
  assert.equal(state.records.find((r) => r.operation === "heating").input.measuredCapacityKw, "10");
  assert.equal(state.records.find((r) => r.operation === "cooling").result.capacityKw, "12");
});
test("latest successful calculation replaces only its own tab", async () => {
  const f = fixture(), store = createStore(f.indexedDB);
  await store.saveCase(record("heating", "10")); await store.saveCase(record("cooling", "12"));
  await store.saveCase(record("heating", "15"));
  const state = await store.readState(); assert.equal(state.records.length, 2);
  assert.equal(state.records.find((r) => r.operation === "heating").input.measuredCapacityKw, "15");
  assert.equal(state.records.find((r) => r.operation === "cooling").input.measuredCapacityKw, "12");
});
test("clear removes only the active tab and is preserved on reopening", async () => {
  const f = fixture(), store = createStore(f.indexedDB);
  await store.saveCase(record("heating", "10")); await store.saveCase(record("cooling", "12"));
  await store.deleteCase("cooling"); const state = await createStore(f.indexedDB).readState();
  assert.equal(state.activeOperation, "cooling"); assert.equal(state.records.length, 1);
  assert.equal(state.records[0].operation, "heating");
});
test("aborted writes reject without claiming a save or replacing the prior data", async () => {
  const f = fixture(), store = createStore(f.indexedDB);
  await store.saveCase(record("heating", "10")); f.abortNext();
  await assert.rejects(store.saveCase(record("heating", "99")), /aborted/);
  const state = await store.readState(); assert.equal(state.records[0].input.measuredCapacityKw, "10");
});
test("a save resolves only after transaction completion", async () => {
  const f = fixture(), store = createStore(f.indexedDB);
  await store.readState(); let resolved = false;
  const write = store.saveCase(record("heating", "10")).then(() => { resolved = true; });
  await Promise.resolve(); assert.equal(resolved, false); await write; assert.equal(resolved, true);
});
test("unavailable, blocked and failed storage all reject instead of silently succeeding", async () => {
  await assert.rejects(createStore(null).readState(), /未提供 IndexedDB/);
  const blocked = { open() { const request = {}; setImmediate(() => request.onblocked()); return request; } };
  await assert.rejects(createStore(blocked).readState(), /占用/);
  const denied = { open() { throw new Error("SecurityError"); } };
  await assert.rejects(createStore(denied).readState(), /SecurityError/);
});
test("opening timeouts release the UI and a subsequent attempt can recover", async () => {
  let count = 0;
  const f = fixture();
  const sometimesUnavailable = { open(...args) { return ++count === 1 ? {} : f.indexedDB.open(...args); } };
  const store = createStore(sometimesUnavailable, 50);
  await assert.rejects(store.readState(), /超时/);
  assert.deepEqual(await store.readState(), { records: [], activeOperation: "heating" });
});
test("invalid saved record identity cannot overwrite another tab", () => {
  const store = createStore(fixture().indexedDB);
  assert.throws(() => store.saveCase({ ...record("heating", "10"), operation: "cooling" }), /格式无效/);
  assert.throws(() => store.deleteCase("bad"), /模式无效/);
});
