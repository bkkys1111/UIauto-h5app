/**
 * 真机 Android WebView CDP 公共辅助模块（供 scripts/ 下各用例脚本复用）。
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { CdpDomDriver } from "../../drivers/cdp_dom_driver.mjs";
import { LocatorCache } from "../../engine/ai_fallback.mjs";

export const DEMO_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const OUT_DIR = process.env.YC_H5_OUT_DIR ? path.resolve(process.env.YC_H5_OUT_DIR) : path.join(DEMO_DIR, "output");
export const PKG = "com.yangcong345.android.phone";
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function parseCommonArgs(argv) {
  const args = { serial: "", cdpUrl: "", noShots: false };
  for (const raw of argv) {
    if (raw === "--no-shots") args.noShots = true;
    else if (raw.startsWith("--serial=")) args.serial = raw.slice("--serial=".length);
    else if (raw.startsWith("--cdp-url=")) args.cdpUrl = raw.slice("--cdp-url=".length);
  }
  return args;
}

export function adb(args, serial = "") {
  const full = serial ? ["-s", serial, ...args] : args;
  return execFileSync("adb", full, { encoding: "utf8", timeout: 10_000, maxBuffer: 20 * 1024 * 1024 }).trim();
}

const _screenSizeCache = new Map();
export function getNativeScreenSize(serial = "") {
  const key = serial || "_default";
  if (_screenSizeCache.has(key)) return _screenSizeCache.get(key);
  let w = 1200;
  let h = 2670;
  try {
    const out = adb(["shell", "wm", "size"], serial);
    const m = out.match(/(\d+)x(\d+)/);
    if (m) {
      w = Number(m[1]);
      h = Number(m[2]);
    }
  } catch {}
  const res = { w, h };
  _screenSizeCache.set(key, res);
  return res;
}

export function tapNativeByRatio(serial, rx, ry, { landscape = false } = {}) {
  const { w, h } = getNativeScreenSize(serial);
  const bw = landscape ? Math.max(w, h) : Math.min(w, h);
  const bh = landscape ? Math.min(w, h) : Math.max(w, h);
  const x = Math.round(bw * rx);
  const y = Math.round(bh * ry);
  adb(["shell", "input", "tap", String(x), String(y)], serial);
  return { x, y, bw, bh };
}

export function swipeNativeByRatio(serial, rx1, ry1, rx2, ry2, durationMs = 350, { landscape = false } = {}) {
  const { w, h } = getNativeScreenSize(serial);
  const bw = landscape ? Math.max(w, h) : Math.min(w, h);
  const bh = landscape ? Math.min(w, h) : Math.max(w, h);
  const x1 = Math.round(bw * rx1);
  const y1 = Math.round(bh * ry1);
  const x2 = Math.round(bw * rx2);
  const y2 = Math.round(bh * ry2);
  adb(["shell", "input", "swipe", String(x1), String(y1), String(x2), String(y2), String(durationMs)], serial);
  return { x1, y1, x2, y2 };
}

export async function tapViewportByRatio(driver, rx, ry) {
  const pt = await driver.cdp.evaluate(`({ x: Math.round(window.innerWidth * ${rx}), y: Math.round(window.innerHeight * ${ry}) })`);
  await driver.cdp.tapAt(pt.x, pt.y);
  return pt;
}

export function ensureForward(serial = "", port = 9222) {
  if (!serial) {
    const lines = adb(["devices"]).split("\n").slice(1).filter((l) => l.includes("\tdevice"));
    if (!lines.length) throw new Error("未检测到已授权的 adb 设备，请检查数据线与 USB 调试");
    serial = lines[0].split("\t")[0].trim();
  }
  let pid = "";
  try {
    pid = adb(["shell", "pidof", PKG], serial).split(/\s+/)[0];
  } catch {
    pid = "";
  }
  if (!pid) {
    adb(["shell", "monkey", "-p", PKG, "-c", "android.intent.category.LAUNCHER", "1"], serial);
    for (let i = 0; i < 10; i++) {
      execFileSync("sleep", ["0.8"]);
      try {
        pid = adb(["shell", "pidof", PKG], serial).split(/\s+/)[0];
        if (pid) break;
      } catch {}
    }
    if (pid) {
      // 冷启动时等待首页 WebView 稳定，避免连到闪屏页后 WebSocket 关闭
      execFileSync("sleep", ["3.5"]);
    }
  }
  if (!pid) throw new Error(`设备上未能启动 ${PKG}`);
  // 若 App 在后台被系统冻结（导致 WebView CDP 无响应），自动拉回前台
  try {
    const focus = adb(["shell", "dumpsys", "activity", "activities"], serial);
    const resumed = focus.split("\n").find((l) => l.includes("topResumedActivity") || l.includes("mResumedActivity")) || "";
    if (resumed && !resumed.includes(PKG)) {
      adb(["shell", "monkey", "-p", PKG, "-c", "android.intent.category.LAUNCHER", "1"], serial);
      execFileSync("sleep", ["2.5"]);
    }
  } catch {}
  adb(["forward", `tcp:${port}`, `localabstract:webview_devtools_remote_${pid}`], serial);
  try { adb(["shell", "input", "keyevent", "KEYCODE_WAKEUP"], serial); } catch {}
  return { serial, pid, cdpUrl: `http://127.0.0.1:${port}` };
}

/**
 * 杀进程冷启动 App 并等待首页 WebView (/nav-tabStudy) 就绪（供各业务模块 run_all.mjs 启动前调用）。
 */
export async function coldRestartApp(serial = "", port = 9222) {
  if (!serial) {
    const lines = adb(["devices"]).split("\n").slice(1).filter((l) => l.includes("\tdevice"));
    if (!lines.length) throw new Error("未检测到已授权的 adb 设备，请检查数据线与 USB 调试");
    serial = lines[0].split("\t")[0].trim();
  }
  console.log(`[COLD_START] 正在杀进程冷启动 ${PKG} (${serial})...`);
  try {
    adb(["shell", "am", "force-stop", PKG], serial);
  } catch {}
  await sleep(1200);
  const conn = ensureForward(serial, port);
  // 等待首页 WebView 渲染完成，避免首条用例连到闪屏页后 WebSocket 关闭
  for (let w = 0; w < 10; w++) {
    try {
      const res = await fetch(`${conn.cdpUrl}/json/list`);
      const list = await res.json();
      if (Array.isArray(list) && list.some((t) => String(t.url || "").includes("/nav-tabStudy"))) {
        await sleep(800);
        console.log(`[COLD_START] 冷启动就绪: pid=${conn.pid}, cdp=${conn.cdpUrl}`);
        return conn;
      }
    } catch {}
    await sleep(900);
  }
  console.log(`[COLD_START] 冷启动完成: pid=${conn.pid}, cdp=${conn.cdpUrl}`);
  return conn;
}

export function cleanUrl(raw) {
  return String(raw || "").split("?")[0];
}

export function createRealDriver(conn, scopeName) {
  const cache = new LocatorCache(path.join(OUT_DIR, `${scopeName}-locator-cache.json`));
  const driver = new CdpDomDriver(null, {
    cache,
    cacheScope: scopeName,
    cdpUrl: conn.cdpUrl,
    useRealTouch: true,
  });
  driver.serial = conn.serial;
  return driver;
}

export async function inspectCurrent(driver) {
  const target = await driver.syncActiveTarget();
  const state = await driver.cdp.evaluate(`(() => {
    const bodyText = (document.body?.innerText || "").replace(/\\s+/g, " ").trim();
    const btns = Array.from(document.querySelectorAll("button, [role=button]")).filter((b) => {
      const r = b.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    }).map((b) => ({
      txt: (b.innerText || "").replace(/\\s+/g, " ").trim(),
      disabled: Boolean(b.disabled || String(b.className || "").includes("disabled")),
    }));
    return {
      head: (document.querySelector(".customize__head")?.innerText || "").replace(/\\s+/g, " ").trim(),
      bodySnippet: bodyText.slice(0, 260),
      fullBody: bodyText,
      buttons: btns,
    };
  })()`);
  return { url: cleanUrl(target?.url), ...state };
}

export async function backToTabStudy(driver, maxTries = 4) {
  let state = await inspectCurrent(driver);
  for (let i = 0; i < maxTries && !state.url.includes("/nav-tabStudy"); i++) {
    if (driver.serial && driver.serial !== "manual") {
      adb(["shell", "input", "keyevent", "4"], driver.serial);
      await sleep(1200);
      state = await inspectCurrent(driver);
    } else {
      break;
    }
  }
  return state;
}

export function createStepRecorder(driver, serial, shotDir, { noShots = false } = {}) {
  fs.rmSync(shotDir, { recursive: true, force: true });
  fs.mkdirSync(shotDir, { recursive: true });
  const steps = [];
  const screenshots = [];
  let shotIdx = 0;

  const logStep = (name, status, detail) => {
    steps.push({ at: new Date().toISOString(), name, status, detail });
    console.log(`[${status.toUpperCase()}] ${name}: ${detail}`);
  };

  const snap = async (label) => {
    if (noShots) return null;
    shotIdx += 1;
    const safe = String(label).replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]+/g, "_").slice(0, 32);
    const file = path.join(shotDir, `${String(shotIdx).padStart(2, "0")}-${safe}.png`);
    try {
      await Promise.race([
        driver.cdp.captureScreenshot(file),
        new Promise((_, rej) => setTimeout(() => rej(new Error("cdp screenshot timeout")), 4000)),
      ]);
    } catch {
      if (serial && serial !== "manual") {
        const buf = execFileSync("adb", ["-s", serial, "exec-out", "screencap", "-p"], {
          timeout: 8000,
          maxBuffer: 20 * 1024 * 1024,
        });
        fs.writeFileSync(file, buf);
      } else {
        return null;
      }
    }
    screenshots.push(file);
    console.log(`  [SHOT] ${path.basename(file)}`);
    return file;
  };

  return { steps, screenshots, logStep, snap };
}
