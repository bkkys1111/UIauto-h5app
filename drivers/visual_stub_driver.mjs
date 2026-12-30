/**
 * 无 DOM 端（iOS App Store 正式包 / 鸿蒙 HarmonyOS Next）视觉驱动桩。
 * 用于验证同一份 cases/practice_p0.json 不改一行就能路由到「截图 + VLM 视觉 + 坐标点击」链路。
 * 真实接入时，将这里的 stub 替换为 AI Phone / WDA / hdc 的截屏与注入点击实现即可。
 */
import { DeviceDriver } from "./base.mjs";

export class VisualStubDriver extends DeviceDriver {
  constructor(platform = "ios-release / harmony-next") {
    super(`visual-vlm-driver (${platform})`, { dom: false, cdp: false, visual: true });
    this.platform = platform;
    this.orientation = "portrait";
    this.popupDismissed = false;
  }

  async open(_url) {
    this.orientation = "portrait";
    this.popupDismissed = false;
  }

  async checkPopup() {
    if (!this.popupDismissed) {
      this.popupDismissed = true;
      return {
        kind: "eye-care",
        action: "dismissed",
        reason: `[${this.platform}] 无 DOM，经 VLM 视觉识别弹窗并调用原生坐标点击关闭「护眼提醒」`,
      };
    }
    return { kind: "none", action: "none", reason: "" };
  }

  async getOrientation() {
    return this.orientation;
  }

  async waitOrientation(expected) {
    this.orientation = expected;
    return {
      mode: "visual_orientation_sync",
      orientation: expected,
      detail: `[${this.platform}] 从设备传感器/帧宽高确认方向=${expected}，等待连续两帧静止`,
    };
  }

  async clickSemantic(step) {
    if (step.target_id === "toggle_orientation") {
      this.orientation = "landscape";
    }
    return {
      mode: "visual_vlm_tap_stub",
      used_ai: true,
      cache_hit: false,
      detail: `[${this.platform}] VLM 视觉定位 "${step.semantic_description || step.target_id}" → 生成归一化坐标并由 WDA/hdc 注入点击（模拟）`,
    };
  }

  async assertText(expectedText) {
    return {
      mode: "visual_vlm_assert_stub",
      expected_text: expectedText,
      detail: `[${this.platform}] VLM 语义视觉断言通过: "${expectedText}"（模拟）`,
    };
  }
}
