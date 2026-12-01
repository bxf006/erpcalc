(function () {
  "use strict";

  const tabs = Array.from(document.querySelectorAll(".tool-tab"));
  const tabList = document.querySelector(".tool-tabs");
  const dock = document.getElementById("tool-dock");
  const trigger = document.getElementById("dock-trigger");
  const mobileLayout = window.matchMedia("(max-width: 700px)");
  let closeTimer = null;
  let keyboardMode = false;
  const titles = {
    scop: "SCOP 工具",
    pump: "水泵修正",
    temperature: "温度修正"
  };

  function cancelClose() {
    window.clearTimeout(closeTimer);
    closeTimer = null;
  }

  function openDock() {
    cancelClose();
    dock.inert = false;
    dock.setAttribute("aria-hidden", "false");
    trigger.setAttribute("aria-expanded", "true");
    document.body.classList.add("dock-open");
  }

  function closeDock() {
    cancelClose();
    // 不把焦点留在收起后不可访问的菜单内。
    if (dock.contains(document.activeElement)) trigger.focus({ preventScroll: true });
    document.body.classList.remove("dock-open");
    dock.inert = true;
    dock.setAttribute("aria-hidden", "true");
    trigger.setAttribute("aria-expanded", "false");
  }

  function scheduleClose() {
    cancelClose();
    closeTimer = window.setTimeout(() => {
      if (keyboardMode && (dock.contains(document.activeElement) || document.activeElement === trigger)) return;
      closeDock();
    }, 450);
  }

  trigger.addEventListener("click", openDock);
  trigger.addEventListener("pointerenter", (event) => {
    if (event.pointerType !== "touch") openDock();
  });
  for (const surface of [trigger, dock]) {
    surface.addEventListener("pointerenter", cancelClose);
    surface.addEventListener("pointerleave", scheduleClose);
    surface.addEventListener("focusout", () => {
      window.setTimeout(() => {
        if (!dock.contains(document.activeElement) && document.activeElement !== trigger) closeDock();
      }, 0);
    });
  }
  document.addEventListener("pointerdown", (event) => {
    keyboardMode = false;
    if (!dock.contains(event.target) && !trigger.contains(event.target)) closeDock();
  });
  document.addEventListener("keydown", (event) => {
    keyboardMode = true;
    if (event.key === "Escape" && trigger.getAttribute("aria-expanded") === "true") {
      event.preventDefault();
      closeDock();
      trigger.focus({ preventScroll: true });
    }
  });
  // 子工具在 iframe 内：进入其工作区时，也收起外层导航。
  window.addEventListener("blur", () => {
    window.setTimeout(() => {
      if (document.activeElement && document.activeElement.tagName === "IFRAME") closeDock();
    }, 0);
  });

  function activate(tab, moveFocus = false) {
    for (const item of tabs) {
      const active = item === tab;
      item.setAttribute("aria-selected", String(active));
      item.tabIndex = active ? 0 : -1;
      document.getElementById(item.getAttribute("aria-controls")).hidden = !active;
    }

    const tool = tab.dataset.tool;
    const frame = document.getElementById("frame-" + tool);
    // 只在首次使用时载入；后续切换保留页面、表单、结果及滚动位置。
    if (frame.dataset.src) {
      frame.src = frame.dataset.src;
      delete frame.dataset.src;
    }
    document.title = titles[tool] + " · EN 14825 综合工具包";
    if (moveFocus) tab.focus();
  }

  function updateOrientation() {
    tabList.setAttribute("aria-orientation", mobileLayout.matches ? "horizontal" : "vertical");
  }

  for (const tab of tabs) {
    tab.addEventListener("click", () => {
      activate(tab);
      closeDock();
      document.getElementById("frame-" + tab.dataset.tool).focus({ preventScroll: true });
    });
    tab.addEventListener("keydown", (event) => {
      const previousKey = mobileLayout.matches ? "ArrowLeft" : "ArrowUp";
      const nextKey = mobileLayout.matches ? "ArrowRight" : "ArrowDown";
      let index = tabs.indexOf(tab);
      if (event.key === "Home") index = 0;
      else if (event.key === "End") index = tabs.length - 1;
      else if (event.key === previousKey) index = (index - 1 + tabs.length) % tabs.length;
      else if (event.key === nextKey) index = (index + 1) % tabs.length;
      else return;
      event.preventDefault();
      activate(tabs[index], true);
    });
  }

  mobileLayout.addEventListener("change", updateOrientation);
  updateOrientation();
  // 每次重新打开汇总入口均默认显示 SCOP，不读取上次导航状态。
  activate(document.getElementById("tab-scop"));
})();
