(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.PumpStorage = api;
})(typeof globalThis === "object" ? globalThis : this, function () {
  "use strict";
  const DB_NAME = "en14825-pump-correction";
  const DB_VERSION = 1;
  function createStore(indexedDB, timeoutMs = 5000) {
    let opening = null;
    function open() {
      if (opening) return opening;
      opening = new Promise((resolve, reject) => {
        if (!indexedDB || typeof indexedDB.open !== "function") { reject(new Error("浏览器未提供 IndexedDB。")); return; }
        let settled = false;
        const timer = setTimeout(() => finish(new Error("本地数据库打开超时，请关闭其他版本页面后重试。")), timeoutMs);
        function finish(error, database) {
          if (settled) { if (database) database.close(); return; }
          settled = true; clearTimeout(timer);
          if (error) reject(error); else resolve(database);
        }
        let request;
        try { request = indexedDB.open(DB_NAME, DB_VERSION); }
        catch (error) { finish(error); return; }
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains("cases")) db.createObjectStore("cases", { keyPath: "operation" });
          if (!db.objectStoreNames.contains("settings")) db.createObjectStore("settings", { keyPath: "key" });
        };
        request.onerror = () => finish(request.error || new Error("无法打开本地数据库。"));
        request.onblocked = () => finish(new Error("本地数据库正被其他版本页面占用。"));
        request.onsuccess = () => {
          const db = request.result;
          db.onversionchange = () => { db.close(); opening = null; };
          finish(null, db);
        };
      });
      // A failed attempt must not permanently disable later saves.
      opening.catch(() => { opening = null; });
      return opening;
    }
    async function transact(mode, work) {
      const db = await open();
      return new Promise((resolve, reject) => {
        let transaction, result, settled = false;
        const timer = setTimeout(() => {
          try { transaction?.abort(); } catch (_) {}
          finish(new Error("本地数据库读写超时。"));
        }, timeoutMs);
        function finish(error) {
          if (settled) return;
          settled = true; clearTimeout(timer);
          if (error) reject(error); else resolve(result);
        }
        try {
          transaction = db.transaction(["cases", "settings"], mode);
          transaction.oncomplete = () => finish();
          transaction.onabort = () => finish(transaction.error || new Error("本地数据库事务已中止。"));
          transaction.onerror = () => finish(transaction.error || new Error("本地数据库读写失败。"));
          // All requests are issued in the transaction's initial task. Only the
          // transaction complete event confirms a committed read/write.
          work(transaction, (value) => { result = value; });
        } catch (error) {
          try { transaction?.abort(); } catch (_) {}
          finish(error);
        }
      });
    }
    function operation(value) {
      if (!["heating", "cooling"].includes(value)) throw new Error("本地工况运行模式无效。");
      return value;
    }
    return Object.freeze({
      readState() {
        return transact("readonly", (tx, done) => {
          const state = { records: [], activeOperation: "heating" };
          done(state);
          tx.objectStore("cases").getAll().onsuccess = (event) => { state.records = event.target.result; };
          tx.objectStore("settings").get("activeOperation").onsuccess = (event) => {
            const value = event.target.result?.value;
            if (["heating", "cooling"].includes(value)) state.activeOperation = value;
          };
        });
      },
      saveCase(record) {
        operation(record.operation);
        if (record.schemaVersion !== 1 || record.input?.operation !== record.operation || !record.result) throw new Error("本地工况数据格式无效。");
        return transact("readwrite", (tx) => {
          tx.objectStore("cases").put(record);
          tx.objectStore("settings").put({ key: "activeOperation", value: record.operation });
        });
      },
      deleteCase(value) {
        operation(value);
        return transact("readwrite", (tx) => {
          tx.objectStore("cases").delete(value);
          tx.objectStore("settings").put({ key: "activeOperation", value });
        });
      }
    });
  }
  return Object.freeze({ DB_NAME, DB_VERSION, createStore });
});
