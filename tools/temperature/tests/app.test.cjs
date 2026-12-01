"use strict";
// Offline interaction harness. This exercises application transitions without opening
// a browser; it does not replace rendering or native file-picker verification.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const engine = require("../calculator.js");
const root = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
const configuration = JSON.parse(fs.readFileSync(path.join(root, "config.json"), "utf8"));

class Element {
  constructor(tag = "div") {
    this.tagName = tag.toUpperCase();
    this.value = "";
    this.defaultValue = "";
    this.checked = false;
    this.disabled = false;
    this.hidden = false;
    this.children = [];
    this.listeners = new Map();
    this.attributes = new Map();
    this.className = "";
    this.files = [];
    this._text = "";
    this.classList = {
      toggle: (name, force) => {
        const values = new Set(this.className.split(/\s+/).filter(Boolean));
        const add = force === undefined ? !values.has(name) : force;
        if (add) values.add(name); else values.delete(name);
        this.className = [...values].join(" ");
        return add;
      },
      add: (name) => this.classList.toggle(name, true),
      remove: (name) => this.classList.toggle(name, false)
    };
  }
  set textContent(text) { this._text = String(text); this.children = []; }
  get textContent() { return this._text + this.children.map((child) => child.textContent).join(""); }
  replaceChildren(...children) { this._text = ""; this.children = children; }
  appendChild(child) { this.children.push(child); child.parent = this; return child; }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((child) => child !== this); }
  setAttribute(key, value) { this.attributes.set(key, value); }
  removeAttribute(key) { this.attributes.delete(key); }
  addEventListener(name, handler) { if (!this.listeners.has(name)) this.listeners.set(name, []); this.listeners.get(name).push(handler); }
  async dispatch(name, extra = {}) {
    for (const handler of this.listeners.get(name) || []) await handler({ target: this, preventDefault() {}, ...extra });
  }
  click() { return this.dispatch("click"); }
  focus() { this.focused = true; }
  scrollIntoView() {}
  showModal() { this.open = true; }
  close() { this.open = false; }
  getBoundingClientRect() { return { left: 0, top: 0, right: 500, bottom: 500 }; }
}

async function createHarness(protocol = "file:", fetchConfig = configuration, fetchStatus = 200, historyApi = null) {
  const elements = {};
  for (const match of html.matchAll(/<([a-z][\w-]*)\b([^>]*\bid="([^"]+)"[^>]*)>/gi)) {
    const [, tag, attrs, id] = match;
    const element = new Element(tag);
    element.id = id;
    element.hidden = /\bhidden(?:\s|$|=)/.test(attrs);
    element.disabled = /\bdisabled(?:\s|$|=)/.test(attrs);
    element.defaultValue = (attrs.match(/\bvalue="([^"]*)"/) || [])[1] || "";
    element.value = element.defaultValue;
    if (tag === "select") {
      const rest = html.slice(match.index + match[0].length).split("</select>")[0];
      element.options = [...rest.matchAll(/<option\b([^>]*)>/g)].map((option) => ({ value: (option[1].match(/value="([^"]+)"/) || [])[1], disabled: /\bdisabled\b/.test(option[1]) }));
      element.defaultValue = element.value = element.options[0].value;
    }
    elements[id] = element;
  }
  const downloads = [];
  const blobs = new Map();
  const body = new Element("body");
  let fetchCount = 0;
  const fetchRequests = [];
  let confirmValue = true;
  let printCount = 0;
  elements.testForm.reset = () => {
    for (const element of Object.values(elements)) {
      if (["INPUT", "SELECT"].includes(element.tagName)) {
        element.value = element.defaultValue;
        element.checked = false;
      }
    }
  };
  const document = {
    body,
    baseURI: protocol === "file:" ? "file:///calculator/index.html" : "https://example.github.io/heating-tool/index.html",
    getElementById: (id) => elements[id] || null,
    createElement: (tag) => {
      const element = new Element(tag);
      if (tag === "a") element.click = () => downloads.push({ href: element.href, name: element.download, blob: blobs.get(element.href) });
      return element;
    },
    createTextNode: (text) => { const element = new Element("#text"); element.textContent = text; return element; }
  };
  class TestURL extends URL {
    static createObjectURL(blob) { const url = "blob:test-" + blobs.size; blobs.set(url, blob); return url; }
    static revokeObjectURL(url) { blobs.delete(url); }
  }
  const window = {
    EN14825Calculator: engine,
    confirm: () => confirmValue,
    print: () => { printCount += 1; }
  };
  if (historyApi) window.EN14825History = historyApi;
  const sandbox = vm.createContext({ window, document, location: { protocol }, URL: TestURL, Blob, console, setTimeout() {}, fetch: async (url, options) => {
    fetchCount += 1;
    fetchRequests.push({ url: String(url), options });
    return { ok: fetchStatus === 200, status: fetchStatus, json: async () => fetchConfig };
  } });
  vm.runInContext(app, sandbox, { filename: "app.js" });
  // Allow the mocked fetch/JSON promises to settle in HTTP mode.
  await new Promise((resolve) => setImmediate(resolve));
  return {
    elements, downloads, fetchRequests,
    get fetchCount() { return fetchCount; },
    get printCount() { return printCount; },
    setConfirm: (value) => { confirmValue = value; },
    async importConfig(value = configuration, name = "config.json") {
      const text = typeof value === "string" ? value : JSON.stringify(value);
      elements.configFile.files = [{ name, size: Buffer.byteLength(text), text: async () => text }];
      await elements.configFile.dispatch("change");
    },
    async fill(values) {
      for (const [id, value] of Object.entries(values)) {
        if (typeof value === "boolean") elements[id].checked = value;
        else elements[id].value = String(value);
        await elements[id].dispatch("input");
      }
    },
    submit: () => elements.testForm.dispatch("submit")
  };
}

test("file mode requires explicit valid config; it never fetches local files or silently supplies a tolerance", async () => {
  const h = await createHarness();
  assert.equal(h.fetchCount, 0);
  assert.equal(h.elements.calculateButton.disabled, true);
  assert.match(h.elements.configNotice.textContent, /导入同目录 config.json/);
  assert.equal(h.elements.reloadConfig.hidden, true);
  await h.importConfig("{ invalid json");
  assert.equal(h.elements.calculateButton.disabled, true);
  await h.importConfig();
  assert.equal(h.elements.loadExample.disabled, false);
  assert.equal(h.elements.toleranceValue.textContent, "收敛偏差 ε = 0.3 K");
  assert.equal(h.elements.configSource.textContent, "手动选择：config.json");
});

test("history restores an earlier round, its configuration and further iteration without duplicating records", async () => {
  const snapshots = []; let options, clears = 0;
  const historyApi = { mount(value) { options = value; return { save(data) { snapshots.push(JSON.parse(JSON.stringify(data))); }, touch() {}, clearCurrent() { clears++; } }; } };
  const h = await createHarness("https:", configuration, 200, historyApi);
  assert.equal(clears, 0, 'initial automatic config must not clear saved history');
  await h.elements.loadExample.click();
  assert.equal(snapshots.length, 2); assert.equal(snapshots[0].records.length, 1);
  options.restore(snapshots[0]);
  assert.equal(h.elements.outletC.value, '30'); assert.equal(h.elements.historyCount.textContent, '1 轮');
  assert.equal(h.elements.primaryResultValue.textContent, '37.14'); assert.equal(h.elements.nextRound.hidden, false);
  await h.elements.nextRound.click();
  await h.fill({ capacityKw: 54, inletC: 29.14, outletC: 37.14 }); await h.submit();
  assert.equal(snapshots.length, 3); assert.equal(snapshots[2].records.length, 2);
  assert.equal(h.elements.primaryResultValue.textContent, '37.14'); assert.equal(h.elements.resultStatus.textContent, '温度已收敛');
  await h.fill({ capacityKw: 0 }); await h.submit(); assert.equal(snapshots.length, 3);
});

test("existing static hosting loads JSON automatically without a backend", async () => {
  const h = await createHarness("https:");
  assert.equal(h.fetchCount, 1);
  assert.equal(h.elements.loadExample.disabled, false);
  assert.equal(h.elements.toleranceValue.textContent, "收敛偏差 ε = 0.3 K");
  assert.equal(h.elements.chooseConfig.hidden, true);
  assert.equal(h.elements.configSource.textContent, "自动加载：config.json");
  const url = new URL(h.fetchRequests[0].url);
  assert.equal(url.pathname, "/heating-tool/config.json");
  assert.ok(url.searchParams.has("v"));
  assert.equal(h.fetchRequests[0].options.cache, "no-store");
});

test("real two-round entry retains measurements, locks context and clears new-round inputs", async () => {
  const h = await createHarness();
  await h.importConfig();
  await h.fill({ climate: "average", ambientC: 12, pdesignhKw: 40.3, targetC: 30, capacityControl: "variable", minimumStepConfirmed: true, waterMode: "fixed-delta", fixedDeltaTK: 8, capacityKw: 58, inletC: 22, outletC: 30 });
  await h.submit();
  assert.equal(h.elements.historyCount.textContent, "1 轮");
  assert.equal(h.elements.contextFields.disabled, true);
  assert.equal(h.elements.primaryResultValue.textContent, "37.14");
  await h.submit();
  assert.equal(h.elements.historyCount.textContent, "1 轮", "repeated click must not duplicate a measurement");
  await h.elements.nextRound.click();
  for (const id of ["capacityKw", "inletC", "outletC"]) assert.equal(h.elements[id].value, "");
  assert.match(h.elements.nextSettings.textContent, /出水 37.14 °C，进水 29.14 °C/);
  await h.fill({ capacityKw: 54, inletC: 29.14, outletC: 37.14 });
  assert.equal(h.elements.nextSettings.hidden, false, "keep next-round setpoints visible while entering measurements");
  await h.submit();
  assert.equal(h.elements.historyCount.textContent, "2 轮");
  assert.equal(h.elements.resultStatus.textContent, "温度已收敛");
  assert.equal(h.elements.primaryResultValue.textContent, "37.14");
  assert.equal(h.elements.nextRound.hidden, true);
  assert.equal(h.elements.historyBody.children.length, 2);
});

test("minimum step confirmation gates recording; an exact 110% measurement has no correction result", async () => {
  const h = await createHarness();
  await h.importConfig();
  await h.fill({ climate: "average", ambientC: 12, pdesignhKw: 65, targetC: 30, capacityKw: 12, inletC: 22, outletC: 30 });
  await h.submit();
  assert.equal(h.elements.resultStatus.textContent, "待确认最小档位");
  assert.equal(h.elements.historyCount.textContent, "0 轮");
  await h.fill({ minimumStepConfirmed: true, capacityKw: 11 });
  await h.submit();
  assert.equal(h.elements.resultStatus.textContent, "未超过 110%");
  assert.equal(h.elements.averageValue.textContent, "不适用");
  assert.equal(h.elements.errorValue.textContent, "不适用");
  assert.equal(h.elements.nextRound.hidden, true);
});

test("minimum flow transition changes water mode and requests actual remeasurement", async () => {
  const h = await createHarness();
  await h.importConfig();
  await h.fill({ climate: "average", ambientC: 12, pdesignhKw: 40.3, targetC: 30, minimumStepConfirmed: true, waterMode: "fixed-delta", fixedDeltaTK: 8, minimumFlowKgS: 2, capacityKw: 54, inletC: 29.14, outletC: 37.14 });
  await h.submit();
  assert.equal(h.elements.resultStatus.textContent, "需调整至最小流量");
  await h.elements.nextRound.click();
  assert.equal(h.elements.waterMode.value, "fixed-flow");
  assert.match(h.elements.nextSettings.textContent, /固定质量流量：2.0000 kg\/s/);
  assert.equal(h.elements.capacityKw.value, "");
});

test("changing config is transactional and resets previous records only after confirmation", async () => {
  const h = await createHarness();
  await h.importConfig();
  await h.elements.loadExample.click();
  assert.equal(h.elements.capacityControl.value, "fixed", "Annex E.3 describes a fixed capacity unit");
  h.setConfirm(false);
  await h.importConfig({ ...configuration, convergenceToleranceK: 0.01 });
  assert.equal(h.elements.historyCount.textContent, "2 轮");
  assert.equal(h.elements.toleranceValue.textContent, "收敛偏差 ε = 0.3 K");
  h.setConfirm(true);
  await h.importConfig({ ...configuration, convergenceToleranceK: 0.01 });
  assert.equal(h.elements.toleranceValue.textContent, "收敛偏差 ε = 0.01 K");
  assert.equal(h.elements.historyCount.textContent, "0 轮");
  await h.elements.loadExample.click();
  assert.equal(h.elements.resultStatus.textContent, "继续迭代");
  assert.equal(h.elements.primaryResultValue.textContent, "37.08");
});

test("CSV contains tested final outlet, precision, units, tolerance and example attribution", async () => {
  const h = await createHarness();
  await h.importConfig();
  await h.elements.loadExample.click();
  await h.elements.exportCsv.click();
  assert.equal(h.downloads.length, 1);
  const bytes = Buffer.from(await h.downloads[0].blob.arrayBuffer());
  assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  const text = bytes.toString("utf8");
  assert.match(text, /附录 E.3 示例数据/);
  assert.match(text, /"收敛允许偏差\(K\)","0.3"/);
  assert.match(text, /"气候","平均气候"/);
  assert.match(text, /"Pdesignh\(kW\)","40.3"/);
  assert.match(text, /"环温\(°C\)","12"/);
  assert.match(text, /30.058518518518518/);
  assert.match(text, /最终采用实测出水温度/);
  assert.match(text, /"37.14"/);
  assert.doesNotMatch(text, /37.081481/);
});

test("printing does not replace an unrecorded draft; reset supports cancellation", async () => {
  const h = await createHarness();
  await h.importConfig();
  await h.elements.loadExample.click();
  await h.fill({ capacityKw: 55 });
  await h.elements.printReport.click();
  assert.equal(h.printCount, 1);
  assert.equal(h.elements.capacityKw.value, "55");
  assert.equal(h.elements.resultContent.hidden, true);
  h.setConfirm(false);
  await h.elements.newCase.click();
  assert.equal(h.elements.historyCount.textContent, "2 轮");
  h.setConfirm(true);
  await h.elements.newCase.click();
  assert.equal(h.elements.contextFields.disabled, false);
  assert.equal(h.elements.historyCount.textContent, "0 轮");
  assert.equal(h.elements.calculateButton.disabled, true, "a new case needs ambient temperature and Pdesignh");
});

test("automatic load updates live from climate, standard points and custom ambient temperatures", async () => {
  const h = await createHarness("https:");
  await h.fill({ pdesignhKw: 10, testPoint: "B" });
  assert.equal(h.elements.ambientC.value, 2);
  assert.equal(h.elements.loadKw.textContent, "5.385");
  assert.equal(h.elements.partLoadValue.textContent, "53.85%");
  await h.fill({ climate: "warmer" });
  assert.equal(h.elements.designTemperatureValue.textContent, "+2 °C");
  assert.equal(h.elements.loadKw.textContent, "10.000");
  assert.equal(h.elements.testPoint.options.find((option) => option.value === "A").disabled, true);
  assert.equal(h.elements.testPoint.options.find((option) => option.value === "G").disabled, true);
  await h.fill({ climate: "colder", testPoint: "G" });
  assert.equal(h.elements.ambientC.value, -15);
  assert.equal(h.elements.partLoadValue.textContent, "81.58%");
  assert.equal(h.elements.loadKw.textContent, "8.158");
  await h.fill({ ambientC: 5.5 });
  assert.equal(h.elements.testPoint.value, "custom");
  assert.equal(h.elements.loadKw.textContent, (10 * (16 - 5.5) / 38).toFixed(3));
  await h.fill({ ambientC: 16 });
  assert.equal(h.elements.loadKw.textContent, "0.000");
  assert.equal(h.elements.calculateButton.disabled, true);
  assert.match(h.elements.loadHint.textContent, /无需修正/);
});

test("a missing or invalid hosted config is reported without prompting for a manual file selection", async () => {
  for (const h of [await createHarness("https:", configuration, 404), await createHarness("https:", { schemaVersion: 99 })]) {
    assert.equal(h.elements.configNotice.hidden, false);
    assert.equal(h.elements.calculateButton.disabled, true);
    assert.equal(h.elements.chooseConfig.hidden, true);
    assert.match(h.elements.configNotice.textContent, /重试/);
    assert.doesNotMatch(h.elements.configNotice.textContent, /选择 config.json/);
  }
});

test("all linked static assets exist and no launcher or runtime service is delivered", () => {
  for (const match of html.matchAll(/(?:src|href)="([^"#]+)"/g)) {
    const resource = match[1];
    if (resource.startsWith("data:")) continue;
    assert.equal(fs.existsSync(path.resolve(root, resource)), true, resource);
  }
  assert.equal(fs.existsSync(path.join(root, "启动工具.cmd")), false);
  assert.equal(fs.existsSync(path.join(root, "start-server.ps1")), false);
  assert.match(html, /<output id="loadKw"/);
  assert.doesNotMatch(html, /<input[^>]*id="loadKw"/);
});
