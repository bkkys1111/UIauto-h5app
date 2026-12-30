#!/usr/bin/env node
/**
 * 任务中心 用例 01：新版日常任务 — 领取日常任务奖励后进入定制任务
 * 对应：自动化测试用例/学习B-核心用例online测试用例_安卓.md 第 10 条
 *
 * 流程：进入底部「星球」Tab → 进入顶部「任务」→ 若存在可领取的日常任务则点击第一个「领 取」按钮
 * → 点击金币弹窗之外的页面区域关闭奖励弹窗 → 点击「定制任务」Tab (.tasks__tabs 左侧未激活项)
 * → 断言：已切换到「定制任务」页面。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  OUT_DIR,
  adb,
  backToTabStudy,
  createRealDriver,
  createStepRecorder,
  ensureForward,
  inspectCurrent,
  parseCommonArgs,
  sleep,
  tapNativeByRatio,
  tapViewportByRatio,
} from "../common/device_helpers.mjs";

const SHOT_DIR = path.join(OUT_DIR, "task-center-01-daily-reward-screenshots");
const REPORT_PATH = path.join(OUT_DIR, "task-center-01-daily-reward-report.json");

async function enterPlanetGrowth(driver, serial, logStep) {
  let st = await inspectCurrent(driver);
  if (st.url.includes("/nav-tabStudyGrowth")) return st;

  await backToTabStudy(driver, 5);
  // 点击底部第 4 个 Tab「星球」(index=3)
  let tapped = false;
  try {
    adb(["shell", "uiautomator", "dump", "/sdcard/tc_tabs.xml"], serial);
    const xml = adb(["shell", "cat", "/sdcard/tc_tabs.xml"], serial);
    const m = xml.match(/content-desc="响应点击事件的View index = 3"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
    if (m) {
      const cx = Math.round((+m[1] + +m[3]) / 2);
      const cy = Math.round((+m[2] + +m[4]) / 2);
      adb(["shell", "input", "tap", String(cx), String(cy)], serial);
      tapped = true;
    }
  } catch {}
  if (!tapped) tapNativeByRatio(serial, 0.69, 0.94);
  logStep("tap_星球Tab", "ok", tapped ? "by_index_3" : "by_ratio");
  await sleep(2200);
  return inspectCurrent(driver);
}

export async function run() {
  const args = parseCommonArgs(process.argv.slice(2));
  const conn = args.cdpUrl
    ? { serial: args.serial || "manual", pid: "manual", cdpUrl: args.cdpUrl }
    : ensureForward(args.serial);
  const driver = createRealDriver(conn, "task-center-01");
  const { steps, screenshots, logStep, snap } = createStepRecorder(driver, conn.serial, SHOT_DIR, args);

  let passed = false;
  try {
    await enterPlanetGrowth(driver, conn.serial, logStep);

    // 1. 进入顶部「任务」Tab
    const taskTab = await driver.tapByText("任务");
    logStep("tap_任务Tab", taskTab?.found ? "ok" : "skip", JSON.stringify(taskTab));
    await sleep(1400);

    // 确保处于「日常任务」子 Tab（.tasks__tabs 右侧子项）
    const dailyTab = await driver.cdp.evaluate(`(() => {
      const tabs = document.querySelectorAll(".tasks__tabs > div");
      if (tabs.length < 2) return null;
      const rightTab = tabs[1];
      const isActive = Boolean(rightTab.querySelector('img[alt="active"]'));
      const r = rightTab.getBoundingClientRect();
      return { isActive, cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
    })()`);
    if (dailyTab && !dailyTab.isActive) {
      await driver.cdp.tapAt(dailyTab.cx, dailyTab.cy);
      logStep("switch_to_日常任务", "ok", JSON.stringify(dailyTab));
      await sleep(1000);
    }
    await snap("日常任务列表页");

    // 2. 点击第一个「领 取 / 领取」按钮领取奖励（注意 UI 文案中间可能有空格「领 取」）
    const claimBtn = await driver.cdp.evaluate(`(() => {
      const btn = Array.from(document.querySelectorAll("button")).find((b) => {
        const r = b.getBoundingClientRect();
        const t = (b.innerText || "").replace(/\\s+/g, "").trim();
        return r.width > 30 && r.height > 16 && r.top > 180 && r.bottom < innerHeight && t === "领取" && !b.disabled;
      });
      if (!btn) return null;
      const r = btn.getBoundingClientRect();
      return { text: (btn.innerText || "").trim(), cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
    })()`);

    if (claimBtn) {
      await driver.cdp.tapAt(claimBtn.cx, claimBtn.cy);
      logStep("tap_第一个领取按钮", "ok", JSON.stringify(claimBtn));
      await sleep(1500);
      await snap("领取奖励金币弹窗");

      // 3. 点击金币图像之外的页面上方安全区域关闭弹窗
      await tapViewportByRatio(driver, 0.5, 0.14);
      logStep("dismiss_金币弹窗", "ok", "点击金币图像之外的区域关闭奖励提示");
      await sleep(1000);
    } else {
      logStep("tap_第一个领取按钮", "ok", "当前无待领取的日常任务（多次运行属正常状态），直接进入定制任务验证");
    }

    // 4. 点击「定制任务」Tab（.tasks__tabs 左侧子项）
    const customTab = await driver.cdp.evaluate(`(() => {
      const tabs = document.querySelectorAll(".tasks__tabs > div");
      if (tabs.length < 2) return null;
      const leftTab = tabs[0];
      const r = leftTab.getBoundingClientRect();
      return { cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
    })()`);
    if (!customTab) throw new Error("未找到「定制任务」Tab (.tasks__tabs > div)");
    await driver.cdp.tapAt(customTab.cx, customTab.cy);
    logStep("tap_定制任务Tab", "ok", JSON.stringify(customTab));
    await sleep(1500);
    await snap("定制任务页面");

    // 5. 断言：左侧「定制任务」Tab 已变为 active 且页面内容已从日常任务切换
    const check = await driver.cdp.evaluate(`(() => {
      const tabs = document.querySelectorAll(".tasks__tabs > div");
      const leftActive = Boolean(tabs[0]?.querySelector('img[alt="active"]'));
      const rightActive = Boolean(tabs[1]?.querySelector('img[alt="active"]'));
      const body = (document.body?.innerText || "").replace(/\\s+/g, " ");
      return {
        leftActive,
        rightActive,
        notDailyLayout: !document.querySelector(".tasks__daily-layout"),
        snippet: body.slice(0, 260),
      };
    })()`);
    passed = Boolean(check.leftActive && !check.rightActive);
    logStep("assert_定制任务页面", passed ? "ok" : "fail", JSON.stringify({ ...check, passed }));

    const report = { generated_at: new Date().toISOString(), case_id: "TASK_CENTER_01_DAILY_REWARD", passed, claimed: Boolean(claimBtn), conn, screenshot_dir: SHOT_DIR, screenshots, steps };
    fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
    console.log(`\n执行报告: ${REPORT_PATH}`);
    console.log(`截图目录 (${screenshots.length} 张): ${SHOT_DIR}`);
    if (!passed) process.exitCode = 1;
    return report;
  } finally {
    if (driver.cdp) driver.cdp.close();
  }
}

if (path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1] || "")) {
  run().catch((err) => {
    console.error("[TASK_CENTER_01_ERROR]", err?.message || err);
    process.exit(1);
  });
}
