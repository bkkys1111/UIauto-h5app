#!/usr/bin/env node
/**
 * 公共答题与调试齿轮辅助模块：
 * 1. `tapBlueAutoCorrectButton(driver)`：点击「WEB 调试齿轮」开启后出现的蓝色圆形按钮
 *    （DOM: `button.problem-debug:not(.problem-debug--error)`，文本「做题后门一键做-对」），
 *    自动选中/填入当前题正确答案（同时支持选择题、填空题等）。
 * 2. `ensureWebDebugGear(serial)`：按 App 标准后门路径自动开启「WEB 调试齿轮」并重启 App：
 *    底部「我的」→ 长按右上角小铃铛 (`ib_notification`) 3 秒 →「后门调试页面」打开「WEB 调试齿轮」→ 重启 App。
 */
import path from "node:path";
import { fileURLToPath } from "node:url";

import { PKG, adb, ensureForward, parseCommonArgs, sleep, swipeNativeByRatio } from "./device_helpers.mjs";

/**
 * 点击答题页右侧的蓝色圆形「做题后门一键做-对」按钮。
 * 返回 `{ found, text, cls, cx, cy }` 或 `null`。
 */
export async function tapBlueAutoCorrectButton(driver) {
  const btn = await driver.cdp.evaluate(`(() => {
    const candidates = Array.from(document.querySelectorAll("button.problem-debug:not(.problem-debug--error)")).filter((el) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 &&
        s.visibility !== "hidden" && s.display !== "none" && parseFloat(s.opacity) > 0 &&
        r.right > 0 && r.left < innerWidth && r.bottom > 0 && r.top < innerHeight;
    });
    const el = candidates[0] || Array.from(document.querySelectorAll("button")).find((e) => {
      const r = e.getBoundingClientRect();
      const t = (e.innerText || "").trim();
      return r.width > 0 && r.width < 120 && r.height > 0 && r.height < 120 &&
        r.right > 0 && r.left < innerWidth && r.bottom > 0 && r.top < innerHeight &&
        t.includes("做题后门一键做-对");
    });
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return {
      cls: String(el.className || ""),
      text: (el.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 30),
      cx: r.left + r.width / 2,
      cy: r.top + r.height / 2,
    };
  })()`);
  if (!btn) return null;
  await driver.cdp.tapAt(btn.cx, btn.cy);
  return { found: true, ...btn };
}

function dumpNativeXml(serial) {
  adb(["shell", "uiautomator", "dump", "/sdcard/yc_debug_gear.xml"], serial);
  return adb(["shell", "cat", "/sdcard/yc_debug_gear.xml"], serial);
}

function findNode(xml, predicate) {
  const regex = /<node\s+([^>]+)\/?>/g;
  let m;
  while ((m = regex.exec(xml)) !== null) {
    const attrs = m[1];
    const get = (k) => (attrs.match(new RegExp(`${k}="([^"]*)"`)) || [])[1] || "";
    const b = get("bounds").match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/);
    if (!b) continue;
    const node = {
      text: get("text"),
      id: get("resource-id"),
      desc: get("content-desc"),
      cls: get("class"),
      checked: get("checked") === "true",
      clickable: get("clickable") === "true",
      bounds: [+b[1], +b[2], +b[3], +b[4]],
      cx: Math.round((+b[1] + +b[3]) / 2),
      cy: Math.round((+b[2] + +b[4]) / 2),
    };
    if (predicate(node)) return node;
  }
  return null;
}

/**
 * 通过原生 UI 操作自动开启「WEB 调试齿轮」（TEST_ONLINE/STAGING 包两小时后自动关闭）并重启 App。
 */
export async function ensureWebDebugGear(serial = "") {
  if (!serial) serial = ensureForward().serial;
  // 1. 回到主页面并点击底部「我的」Tab（index = 4）
  let xml = dumpNativeXml(serial);
  let bell = findNode(xml, (n) => n.id.endsWith(":id/ib_notification"));
  if (!bell) {
    const mineTab = findNode(xml, (n) => n.desc.includes("index = 4") && n.id.endsWith(":id/clickView"));
    if (mineTab) {
      adb(["shell", "input", "tap", String(mineTab.cx), String(mineTab.cy)], serial);
      await sleep(1200);
      xml = dumpNativeXml(serial);
      bell = findNode(xml, (n) => n.id.endsWith(":id/ib_notification"));
    }
  }
  if (!bell) {
    throw new Error("未找到「我的」页右上角小铃铛 (ib_notification)，请先回到首页后再开启 WEB 调试齿轮");
  }

  // 2. 长按小铃铛 3.2 秒打开「后门调试页面」
  adb(
    ["shell", "input", "swipe", String(bell.cx), String(bell.cy), String(bell.cx), String(bell.cy), "3200"],
    serial,
  );
  await sleep(1500);

  // 3. 在「后门调试页面」滚动查找「WEB 调试齿轮」开关
  let toggled = false;
  let alreadyOn = false;
  for (let i = 0; i < 6; i++) {
    xml = dumpNativeXml(serial);
    const label = findNode(xml, (n) => n.text.includes("WEB 调试齿轮") || n.text.includes("WEB调试齿轮"));
    if (label) {
      // 同行右侧的 Switch / CheckBox
      const sw = findNode(
        xml,
        (n) =>
          (n.cls.includes("Switch") || n.cls.includes("CheckBox") || n.cls.includes("Toggle")) &&
          Math.abs(n.cy - label.cy) < 120 &&
          n.cx > label.cx,
      );
      if (sw) {
        if (sw.checked) {
          alreadyOn = true;
        } else {
          adb(["shell", "input", "tap", String(sw.cx), String(sw.cy)], serial);
          toggled = true;
          await sleep(600);
        }
        break;
      }
    }
    swipeNativeByRatio(serial, 0.5, 0.67, 0.5, 0.26, 350);
    await sleep(700);
  }
  if (!toggled && !alreadyOn) {
    throw new Error("在后门调试页面未找到「WEB 调试齿轮」开关");
  }

  // 4. 重启 App 使 WEB 调试齿轮生效
  adb(["shell", "am", "force-stop", PKG], serial);
  await sleep(1000);
  const conn = ensureForward(serial);
  return { alreadyOn, toggled, restarted: true, conn };
}

if (path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1] || "")) {
  const args = parseCommonArgs(process.argv.slice(2));
  ensureWebDebugGear(args.serial)
    .then((res) => console.log("[WEB_DEBUG_GEAR_OK]", JSON.stringify(res)))
    .catch((err) => {
      console.error("[WEB_DEBUG_GEAR_ERROR]", err?.message || err);
      process.exit(1);
    });
}
