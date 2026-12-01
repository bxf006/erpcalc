(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.EN14825HistoryStore = api;
})(typeof globalThis === "object" ? globalThis : this, function () {
  "use strict";
  const DB_NAME = "en14825-toolkit-history";
  const scopes = ["scop-heating", "scop-cooling", "pump", "temperature"];
  const clone = (value) => JSON.parse(JSON.stringify(value));
  let sequence = 0;

  function createStore(indexedDB, timeoutMs = 5000) {
    let opening = null;
    function open() {
      if (opening) return opening;
      opening = new Promise((resolve, reject) => {
        let settled = false;
        const timer = setTimeout(() => finish(new Error("打开本地历史数据库超时。")), timeoutMs);
        function finish(error, db) {
          if (settled) { if (db) db.close(); return; }
          settled = true;
          clearTimeout(timer);
          if (error) reject(error); else resolve(db);
        }
        try {
          if (!indexedDB) throw new Error("当前浏览器未提供 IndexedDB。");
          const request = indexedDB.open(DB_NAME, 1);
          request.onupgradeneeded = () => {
            const db = request.result;
            if (!db.objectStoreNames.contains("calculations")) db.createObjectStore("calculations", { keyPath: "id" });
            if (!db.objectStoreNames.contains("preferences")) db.createObjectStore("preferences", { keyPath: "scope" });
          };
          request.onsuccess = () => {
            const db = request.result;
            db.onversionchange = () => { db.close(); opening = null; };
            db.onclose = () => { opening = null; };
            finish(null, db);
          };
          request.onerror = () => finish(request.error || new Error("无法打开本地历史数据库。"));
          request.onblocked = () => finish(new Error("本地数据库被其他页面占用，请关闭旧页面后重试。"));
        } catch (error) { finish(error); }
      });
      opening.catch(() => { opening = null; });
      return opening;
    }

    async function transact(mode, work) {
      const db = await open();
      return new Promise((resolve, reject) => {
        let tx, settled = false;
        const output = {};
        const timer = setTimeout(() => {
          try { if (tx) tx.abort(); } catch (_) {}
          finish(new Error("本地历史数据库读写超时。"));
        }, timeoutMs);
        function finish(error) {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (error) reject(error); else resolve(output.value);
        }
        try {
          tx = db.transaction(["calculations", "preferences"], mode);
          tx.oncomplete = () => finish();
          tx.onabort = () => finish(tx.error || new Error("本地保存事务已中止。"));
          tx.onerror = () => finish(tx.error || new Error("本地历史读写失败。"));
          work(tx, output);
        } catch (error) {
          try { if (tx) tx.abort(); } catch (_) {}
          finish(error);
        }
      });
    }
    function checkScope(scope) {
      if (!scopes.includes(scope)) throw new Error("历史计算类型无效。");
    }
    return {
      append(scope, data, summary) {
        checkScope(scope);
        const now = Date.now();
        const unique = typeof crypto === "object" && crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2);
        // Clone before any await: subsequent form edits must not mutate the saved calculation.
        const row = { id: String(now) + "-" + String(++sequence).padStart(6, "0") + "-" + unique, schemaVersion: 1, scope, savedAt: new Date(now).toISOString(), data: clone(data), summary: clone(summary) };
        return transact("readwrite", (tx, output) => {
          tx.objectStore("calculations").put(row);
          tx.objectStore("preferences").put({ scope, activeId: row.id });
          output.value = row;
        });
      },
      load(scope) {
        checkScope(scope);
        return transact("readonly", (tx, output) => {
          const state = { records: [], activeId: null };
          output.value = state;
          tx.objectStore("calculations").getAll().onsuccess = (event) => {
            state.records = event.target.result.filter((row) => row.scope === scope && row.schemaVersion === 1)
              .sort((a, b) => b.id.localeCompare(a.id));
          };
          tx.objectStore("preferences").get(scope).onsuccess = (event) => {
            state.activeId = event.target.result?.activeId || null;
          };
        });
      },
      setActive(scope, id) {
        checkScope(scope);
        return transact("readwrite", (tx) => tx.objectStore("preferences").put({ scope, activeId: id || null }));
      },
      remove(scope, id) {
        checkScope(scope);
        if (typeof id !== "string" || !id) throw new Error("历史记录标识无效。");
        return transact("readwrite", (tx, output) => {
          const calculations = tx.objectStore("calculations");
          const preferences = tx.objectStore("preferences");
          calculations.get(id).onsuccess = (event) => {
            const row = event.target.result;
            output.value = false;
            if (row && row.scope !== scope) return;
            if (row) { calculations.delete(id); output.value = true; }
            // Remove the selection atomically, so reopening cannot point at a deleted row.
            preferences.get(scope).onsuccess = (event) => {
              if (event.target.result?.activeId === id) preferences.put({ scope, activeId: null });
            };
          };
        });
      }
    };
  }
  return { createStore, DB_NAME };
});
