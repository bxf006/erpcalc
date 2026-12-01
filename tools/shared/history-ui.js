(function () {
  "use strict";
  let store;
  try { store = window.EN14825HistoryStore.createStore(window.indexedDB); }
  catch (error) { store = { load: () => Promise.reject(error), append: () => Promise.reject(error), setActive: () => Promise.reject(error), remove: () => Promise.reject(error) }; }
  const clone = (value) => JSON.parse(JSON.stringify(value));
  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function mount(options) {
    const host = document.getElementById(options.host);
    const status = element("p", "读取本地计算历史…", "calc-history-status");
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    const details = element("details", undefined, "calc-history");
    const summary = element("summary", "历史计算 ");
    const count = element("span", "0 条", "calc-history-count");
    summary.appendChild(count);
    details.appendChild(summary);
    details.appendChild(element("p", "点击任意记录，恢复当时的输入和计算结果。", "calc-history-hint"));
    const scroll = element("div", undefined, "calc-history-scroll");
    const table = element("table");
    table.setAttribute("aria-label", "历史计算记录");
    const head = element("thead"), headings = element("tr");
    for (const text of ["计算时间", "类型", "工况", "结果", "操作"]) {
      const th = element("th", text); th.scope = "col"; headings.appendChild(th);
    }
    head.appendChild(headings); table.appendChild(head);
    const body = element("tbody"); table.appendChild(body); scroll.appendChild(table); details.appendChild(scroll);
    const more = element("button", "显示更多记录", "calc-history-more");
    more.type = "button";
    more.hidden = true;
    details.appendChild(more);
    host.appendChild(status); host.appendChild(details);
    let rows = [], activeId = null, revision = 0, limit = 20;
    const deleting = new Set();
    const message = (text, error = false) => { status.textContent = text; status.classList.toggle("is-error", error); };

    function render() {
      count.textContent = rows.length + " 条";
      body.replaceChildren();
      if (!rows.length) {
        const tr = element("tr"), td = element("td", "暂无历史计算，成功计算后自动保存。");
        td.colSpan = 5; tr.appendChild(td); body.appendChild(tr);
      }
      for (const row of rows.slice(0, limit)) {
        const tr = element("tr");
        if (row.id === activeId) tr.className = "is-current";
        const time = new Date(row.savedAt).toLocaleString("zh-CN", { hour12: false });
        const td = element("td"), button = element("button", time, "calc-history-restore");
        button.type = "button";
        button.setAttribute("aria-label", "恢复记录：" + (row.summary.name || "未命名工况") + " · " + time);
        if (row.id === activeId) button.setAttribute("aria-current", "true");
        td.appendChild(button); tr.appendChild(td);
        for (const text of [row.summary.mode, row.summary.name || "未命名工况", row.summary.result]) tr.appendChild(element("td", text));
        const actions = element("td", undefined, "calc-history-actions");
        const remove = element("button", "×", "calc-history-delete");
        remove.type = "button";
        remove.title = "删除这条历史记录";
        remove.setAttribute("aria-label", "删除记录：" + (row.summary.name || "未命名工况") + " · " + time);
        remove.disabled = deleting.has(row.id);
        remove.addEventListener("click", (event) => {
          event.stopPropagation();
          return removeRecord(row, remove);
        });
        actions.appendChild(remove); tr.appendChild(actions);
        tr.addEventListener("click", () => restore(row));
        body.appendChild(tr);
      }
      more.hidden = rows.length <= limit;
    }
    more.addEventListener("click", () => { limit += 20; render(); });

    async function restore(row) {
      if (deleting.has(row.id)) return;
      revision++;
      try {
        await options.restore(clone(row.data));
        if (deleting.has(row.id) || !rows.some((item) => item.id === row.id)) return;
        activeId = row.id; render();
        message("已恢复历史计算：" + (row.summary.name || row.summary.mode) + "。");
        await enqueue(() => store.setActive(options.scope, row.id));
      } catch (error) { message("恢复或保存选中状态失败：" + error.message, true); }
    }
    async function removeRecord(row, button) {
      if (deleting.has(row.id)) return;
      revision++;
      deleting.add(row.id);
      button.disabled = true;
      message("正在删除历史记录…");
      try {
        await enqueue(() => store.remove(options.scope, row.id));
        rows = rows.filter((item) => item.id !== row.id);
        if (activeId === row.id) activeId = null;
        deleting.delete(row.id);
        if (document.activeElement === button) summary.focus({ preventScroll: true });
        render();
        message("已删除这条历史计算。");
      } catch (error) {
        deleting.delete(row.id);
        render();
        message("删除失败：" + error.message + "，历史记录仍保留。", true);
      }
    }
    const ready = store.load(options.scope).then(async (state) => {
      rows = state.records; activeId = state.activeId; render();
      if (options.beforeRestore) await options.beforeRestore;
      const latest = rows.find((row) => row.id === activeId);
      if (!revision && latest && options.autoRestore !== false) {
        await options.restore(clone(latest.data));
        message("已读取上次计算，历史记录保存在本机。");
      } else message(rows.length ? "本机已保存 " + rows.length + " 条历史计算。" : "成功计算后自动保存到本机。");
    }).catch((error) => { render(); message("本地历史暂不可用：" + error.message + " 计算仍可继续。", true); });
    let queue = ready;
    function enqueue(action) {
      const result = queue.catch(() => {}).then(action);
      queue = result.catch(() => {});
      return result;
    }
    const touch = () => { revision++; };
    for (const form of options.forms || []) {
      document.getElementById(form).addEventListener("input", touch);
      document.getElementById(form).addEventListener("change", touch);
    }
    return {
      ready, touch,
      save(data, metadata) {
        revision++;
        const version = revision, snapshot = clone(data), info = clone(metadata);
        message("正在保存到本机…");
        return enqueue(async () => {
          const row = await store.append(options.scope, snapshot, info);
          rows.unshift(row); activeId = row.id; render();
          if (revision === version) message("已自动保存到本机 · " + new Date(row.savedAt).toLocaleTimeString("zh-CN", { hour12: false }));
          return row;
        }).catch((error) => { message("本地保存失败：" + error.message + " 请导出本次结果。", true); });
      },
      clearCurrent() {
        revision++;
        return enqueue(async () => {
          await store.setActive(options.scope, null);
          activeId = null; render(); message("已清空当前工况，历史计算仍保留。");
        }).catch((error) => message("更新本地状态失败：" + error.message, true));
      }
    };
  }
  window.EN14825History = { mount };
})();
