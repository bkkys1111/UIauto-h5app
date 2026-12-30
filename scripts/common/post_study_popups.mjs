/**
 * 公共课后/交卷弹窗处理模块（供所有学习/练习/试卷用例复用）。
 *
 * 覆盖场景（兼容 H5 DOM 弹窗 与 Android 原生弹窗）：
 * 1. 学霸之魂唤醒（第 1 屏：点击屏幕任意处继续；第 2 屏：选择「痛心放弃」，不点「参与挑战」）
 * 2. 葱能晋级赛 / 排名提升提示（「太棒了！本次学习助你前进 X 名」→ 点击屏幕任意处继续）
 * 3. 课后视频跳过（「跳过」）、获得葱能（「获得葱能」）、通用引导（「我知道了」「点击屏幕继续」）
 */
import { adb, sleep } from "./device_helpers.mjs";

const EXPLICIT_BUTTONS = [
  "痛心放弃",
  "跳过",
  "获得葱能",
  "知道了",
  "我知道了",
  "我知道啦",
  "开心收下",
];

const TAP_CONTINUE_KEYWORDS = [
  "点击屏幕任意处继续",
  "点击屏幕继续",
  "学霸之魂唤醒",
  "葱能晋级赛",
  "本次学习助你前进",
  "下个小目标是连续唤醒",
];

function parseNativeBounds(boundsStr) {
  const m = String(boundsStr || "").match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/);
  if (!m) return null;
  const x1 = Number(m[1]);
  const y1 = Number(m[2]);
  const x2 = Number(m[3]);
  const y2 = Number(m[4]);
  return { cx: Math.round((x1 + x2) / 2), cy: Math.round((y1 + y2) / 2) };
}

/**
 * 检查 Android 原生层是否盖着结算弹窗（如原生 Dialog 形式的学霸之魂/晋级赛）。
 * 仅在有 serial 且非纯本地仿真时执行。
 */
function tryHandleNativePopup(serial) {
  if (!serial || serial === "manual") return null;
  let xml = "";
  try {
    xml = adb(["shell", "uiautomator", "dump", "/dev/tty"], serial);
  } catch {
    return null;
  }
  if (!xml) return null;

  // 1. 优先匹配原生明确按钮（如「痛心放弃」「跳过」）
  for (const label of EXPLICIT_BUTTONS) {
    const re = new RegExp(`text="${label}"[^>]*bounds="(\\[\\d+,\\d+\\]\\[\\d+,\\d+\\])"`);
    const m = xml.match(re);
    if (m) {
      const pt = parseNativeBounds(m[1]);
      if (pt) {
        adb(["shell", "input", "tap", String(pt.cx), String(pt.cy)], serial);
        return { layer: "native", action: "tap_button", label, ...pt };
      }
    }
  }

  // 2. 匹配「点击屏幕任意处继续」等全屏提示层
  for (const kw of TAP_CONTINUE_KEYWORDS) {
    if (xml.includes(kw)) {
      // 点击屏幕下方安全区域（避开底部手势条与顶部返回键）
      const sizeStr = adb(["shell", "wm", "size"], serial);
      const sm = sizeStr.match(/(\d+)x(\d+)/);
      const w = sm ? Number(sm[1]) : 1200;
      const h = sm ? Number(sm[2]) : 2670;
      // 横屏时 adb input tap 使用当前方向逻辑坐标，点屏幕中心偏下安全区
      const cx = Math.round(Math.max(w, h) * 0.5);
      const cy = Math.round(Math.min(w, h) * 0.82);
      adb(["shell", "input", "tap", String(cx), String(cy)], serial);
      return { layer: "native", action: "tap_continue", keyword: kw, cx, cy };
    }
  }
  return null;
}

/**
 * 循环清理所有课后/交卷结算弹窗，直到页面稳定无弹窗。
 * @returns {Promise<Array<object>>} 已处理的弹窗记录列表
 */
export async function handlePostStudyPopups(
  driver,
  { logStep = () => {}, snap = async () => {}, maxRounds = 8, settleMs = 900 } = {}
) {
  const handled = [];
  let delayedRechecked = false;

  for (let round = 1; round <= maxRounds; round++) {
    await driver.syncActiveTarget();

    // A. 先检查 H5 DOM 层的明确按钮（如「痛心放弃」「跳过」「获得葱能」）
    let acted = null;
    for (const label of EXPLICIT_BUTTONS) {
      const hit = await driver.tapByText(label);
      if (hit?.found) {
        acted = { layer: "h5-dom", action: "tap_button", label, cx: Math.round(hit.cx), cy: Math.round(hit.cy) };
        break;
      }
    }

    // B. 再检查 H5 DOM 层的「点击屏幕任意处继续」/ 学霸之魂 / 晋级赛
    if (!acted) {
      const kwHit = await driver.cdp.evaluate(`(() => {
        const body = (document.body?.innerText || "").replace(/\\s+/g, " ");
        const kws = ${JSON.stringify(TAP_CONTINUE_KEYWORDS)};
        const matched = kws.find((k) => body.includes(k));
        if (!matched) return null;
        return {
          keyword: matched,
          cx: Math.round(window.innerWidth * 0.5),
          cy: Math.round(window.innerHeight * 0.82),
        };
      })()`);
      if (kwHit) {
        await driver.cdp.tapAt(kwHit.cx, kwHit.cy);
        acted = { layer: "h5-dom", action: "tap_continue", ...kwHit };
      }
    }

    // C. 最后检查 Android 原生弹窗层（如原生 Dialog 形式的学霸之魂/排名提示/全屏广告视频「跳过」）
    if (!acted && driver.serial && driver.serial !== "manual") {
      acted = tryHandleNativePopup(driver.serial);
    }

    if (!acted) {
      // 某些课后视频广告弹窗（如「添加老师领取福利」右上角「跳过」）会在 2~3 秒后才出现，做一次延迟复查
      if (!delayedRechecked) {
        delayedRechecked = true;
        await sleep(2600);
        continue;
      }
      break;
    }

    delayedRechecked = false;
    handled.push({ round, ...acted });
    logStep(`post_study_popup_${round}`, "ok", JSON.stringify(acted));
    await snap(`课后弹窗处理_${round}_${acted.label || acted.keyword || "continue"}`);
    await sleep(settleMs);
  }

  return handled;
}
