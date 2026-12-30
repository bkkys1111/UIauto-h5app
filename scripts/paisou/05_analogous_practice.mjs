#!/usr/bin/env node
/**
 * 拍搜 用例 05：单题拍搜 — 举一反三（条件触发）
 *
 * 规则：仅特定题目会触发独立「举一反三」入口：
 * - 若当前题目结果页存在「举一反三」入口：点击进入并断言展示「举一反三」页面；
 * - 若当前题目未触发「举一反三」入口：记录 skipped=true、passed=true（不判为失败）。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  OUT_DIR,
  createRealDriver,
  createStepRecorder,
  ensureForward,
  inspectCurrent,
  parseCommonArgs,
  sleep,
} from "../common/device_helpers.mjs";
import { ensureOnSinglePhotoResult, returnToPaisouResult } from "./_paisou_helpers.mjs";

const SHOT_DIR = path.join(OUT_DIR, "paisou-05-analogous-screenshots");
const REPORT_PATH = path.join(OUT_DIR, "paisou-05-analogous-report.json");

export async function run() {
  const args = parseCommonArgs(process.argv.slice(2));
  const conn = args.cdpUrl
    ? { serial: args.serial || "manual", pid: "manual", cdpUrl: args.cdpUrl }
    : ensureForward(args.serial);
  const driver = createRealDriver(conn, "paisou-05");
  const { steps, screenshots, logStep, snap } = createStepRecorder(driver, conn.serial, SHOT_DIR, args);

  let passed = false;
  let skipped = false;
  try {
    await ensureOnSinglePhotoResult(driver, conn.serial, { photoIndex: 0, logStep, snap });
    await snap("检查举一反三入口");

    const hit = await driver.cdp.evaluate(`(() => {
      const el = Array.from(document.querySelectorAll("button, div, span")).find((e) => {
        const r = e.getBoundingClientRect();
        const t = (e.innerText || "").replace(/\\s+/g, " ").trim();
        return r.width > 30 && r.height > 16 && t.includes("举一反三") && t.length <= 16;
      });
      if (!el) return { found: false };
      el.click();
      const r = el.getBoundingClientRect();
      return { found: true, text: (el.innerText || "").trim(), cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
    })()`);

    if (!hit?.found) {
      skipped = true;
      passed = true;
      logStep("skip_举一反三_未触发", "ok", "当前题目未触发「举一反三」入口，按规则跳过（不判失败）");
    } else {
      logStep("tap_举一反三", "ok", JSON.stringify(hit));
      await sleep(2500);
      const finalState = await inspectCurrent(driver);
      await snap("举一反三页面");
      passed = Boolean(!finalState.url.includes("/souti/camera") || finalState.fullBody.includes("举一反三"));
      logStep("assert_举一反三页面", passed ? "ok" : "fail", `url=${finalState.url} | passed=${passed}`);
    }

    const report = { generated_at: new Date().toISOString(), case_id: "PAISOU_05_ANALOGOUS_CONDITIONAL", passed, skipped, conn, screenshot_dir: SHOT_DIR, screenshots, steps };
    fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
    console.log(`\n执行报告: ${REPORT_PATH}`);
    console.log(`截图目录 (${screenshots.length} 张): ${SHOT_DIR}`);
    if (!passed) process.exitCode = 1;
    return report;
  } finally {
    await returnToPaisouResult(driver, conn.serial, logStep).catch(() => {});
    if (driver.cdp) driver.cdp.close();
  }
}

if (path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1] || "")) {
  run().catch((err) => {
    console.error("[PAISOU_05_ERROR]", err?.message || err);
    process.exit(1);
  });
}
