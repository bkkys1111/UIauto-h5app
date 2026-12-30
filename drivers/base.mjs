/**
 * 三端统一驱动契约（Android / iOS / HarmonyOS / PC Mobile Web）。
 * 上层用例只依赖本接口表达业务意图，不关心底层是 CDP DOM、WDA 控件树还是 hdc + VLM 视觉。
 */
export class DeviceDriver {
  constructor(name, capabilities = {}) {
    this.name = name;
    this.capabilities = {
      dom: false,
      cdp: false,
      visual: true,
      ...capabilities,
    };
  }

  async open(_url) { throw new Error("not implemented"); }
  async checkPopup() { return { kind: "none", action: "none", reason: "" }; }
  async getOrientation() { return "portrait"; }
  async waitOrientation(_expected, _timeoutMs = 3000) { throw new Error("not implemented"); }
  async clickSemantic(_step) { throw new Error("not implemented"); }
  async assertText(_expectedText, _timeoutMs = 3000) { throw new Error("not implemented"); }
  async screenshot(_outPath) { return null; }
  async inspectDom() { return null; }
  async close() {}
}
