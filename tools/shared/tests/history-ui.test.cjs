"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const script = fs.readFileSync(path.join(__dirname, "../history-ui.js"), "utf8");

async function harness(remove, restoreHook) {
  let document;
  class Node {
    constructor(tag) { this.tagName = tag; this.children = []; this.attrs = {}; this.listeners = {}; this._text = ""; this.className = ""; this.classList = { toggle() {} }; }
    set textContent(value) { this._text = String(value); this.children = []; }
    get textContent() { return this._text + this.children.map((node) => node.textContent).join(""); }
    appendChild(node) { this.children.push(node); node.parent = this; return node; }
    replaceChildren(...nodes) { this.children = []; nodes.forEach((node) => this.appendChild(node)); }
    setAttribute(key, value) { this.attrs[key] = value; }
    addEventListener(type, callback) { (this.listeners[type] ||= []).push(callback); }
    focus() { document.activeElement = this; }
    async click() {
      let stopped = false;
      const event = { target: this, stopPropagation() { stopped = true; } };
      for (let node = this; node && !stopped; node = node.parent) for (const callback of node.listeners.click || []) await callback(event);
    }
  }
  const host = new Node("section");
  document = { getElementById: () => host, createElement: (tag) => new Node(tag), activeElement: null };
  const restored = [], deleted = [], selected = [];
  const record = { id: "one", scope: "pump", savedAt: "2026-12-01T10:00:00.000Z", data: { input: 10 }, summary: { name: "样机 A", mode: "制热", result: "COP 4" } };
  const store = { load: async () => ({ records: [record], activeId: record.id }), remove: async (...args) => { deleted.push(args); return remove(...args); }, setActive: async (...args) => { selected.push(args); } };
  const window = { EN14825HistoryStore: { createStore: () => store } };
  vm.runInNewContext(script, { window, document });
  const controller = window.EN14825History.mount({ scope: "pump", host: "history", autoRestore: false, restore: (data) => { restored.push(data); return restoreHook?.(data); } });
  await controller.ready;
  const find = (predicate, node = host) => predicate(node) ? node : node.children.map((child) => find(predicate, child)).find(Boolean);
  return { host, restored, deleted, selected, find };
}

test("the × waits for the delete commit, updates the count and never restores the row", async () => {
  let commit;
  const h = await harness(() => new Promise((resolve) => { commit = resolve; }));
  const button = h.find((node) => node.className === "calc-history-delete");
  assert.equal(button.textContent, "×"); assert.match(button.attrs["aria-label"], /删除记录：样机 A/);
  const pending = button.click();
  while (!commit) await new Promise(setImmediate);
  assert.equal(button.disabled, true);
  assert.equal(h.find((node) => node.className === "calc-history-count").textContent, "1 条");
  commit(true); await pending;
  assert.deepEqual(h.deleted, [["pump", "one"]]); assert.equal(h.restored.length, 0);
  assert.equal(h.find((node) => node.className === "calc-history-count").textContent, "0 条");
  assert.match(h.host.textContent, /已删除这条历史计算/);
});

test("failed deletion keeps the row available and reports the failure", async () => {
  const h = await harness(() => Promise.reject(new Error("QuotaError")));
  await h.find((node) => node.className === "calc-history-delete").click();
  assert.equal(h.find((node) => node.className === "calc-history-count").textContent, "1 条");
  assert.equal(h.find((node) => node.className === "calc-history-delete").disabled, false);
  assert.match(h.host.textContent, /删除失败：QuotaError/);
  assert.equal(h.restored.length, 0);
});

test("an in-flight restore cannot reselect a record after its deletion", async () => {
  let finishRestore;
  const h = await harness(() => true, () => new Promise((resolve) => { finishRestore = resolve; }));
  const pending = h.find((node) => node.className === "calc-history-restore").click();
  while (!finishRestore) await new Promise(setImmediate);
  await h.find((node) => node.className === "calc-history-delete").click();
  finishRestore(); await pending;
  assert.equal(h.selected.length, 0);
  assert.equal(h.find((node) => node.className === "calc-history-count").textContent, "0 条");
});
