#!/usr/bin/env node
/**
 * 拍搜 用例 03：单题拍搜 — 加入错题本
 *
 * 规则：单题拍搜结果页必须存在「加入错题本」入口，缺失即报错失败。
 * 流程：进入单题拍题结果页 → 滚到底部「接下来这样学」→ 点击「加入错题本 → 加入」
 * → 断言：该行按钮状态变为「已加入」。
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
import { clickNextStepRowButton, ensureOnSinglePhotoResult, returnToPaisouResult } from "./_paisou_helpers.mjs";

const SHOT_DIR = path.join(OUT_DIR, "paisou-03-wrong-book-screenshots");
const REPORT_PATH = path.join(OUT_DIR, "paisou-03-wrong-book-report.json");

export async function run() {
  const args = parseCommonArgs(process.argv.slice(2));
  const conn = args.cdpUrl
    ? { serial: args.serial || "manual", pid: "manual", cdpUrl: args.cdpUrl }
    : ensureForward(args.serial);
  const driver = createRealDriver(conn, "paisou-03");
  const { steps, screenshots, logStep, snap } = createStepRecorder(driver, conn.serial, SHOT_DIR, args);

  let passed = false;
  try {
    await ensureOnSinglePhotoResult(driver, conn.serial, { photoIndex: 0, logStep, snap });
    await snap("加入错题本前");

    // 1. 查找并点击「加入错题本」行内的「加入」按钮（若已处于「已加入」也校验存在性）
    const hit = await clickNextStepRowButton(driver, "加入错题本", ["加入", "已加入"]);
    logStep("tap_加入错题本", hit?.found ? "ok" : "fail", JSON.stringify(hit));
    if (!hit?.found) {
      throw new Error("单题拍搜结果页缺失「加入错题本」入口");
    }
    await sleep(1600);
    await snap("点击加入错题本后");

    // 2. 断言：「加入错题本」所在行现在显示「已加入」
    const verify = await driver.cdp.evaluate(`(() => {
      const rows = Array.from(document.querySelectorAll(".next-steps-row, div, li")).filter((e) => {
        const r = e.getBoundingClientRect();
        const t = (e.innerText || "").replace(/\\s+/g, " ").trim();
        return r.width > 180 && r.height >= 20 && r.height <= 90 && t.includes("错题本");
      });
      rows.sort((a, b) => (a.getBoundingClientRect().width * a.getBoundingClientRect().height) - (b.getBoundingClientRect().width * b.getBoundingClientRect().height));
      const row = rows[0];
      const txt = row ? (row.innerText || "").replace(/\\s+/g, " ").trim() : "";
      return { foundRow: Boolean(row), rowText: txt, isAdded: txt.includes("已加入") };
    })()`);
    passed = Boolean(verify.foundRow && verify.isAdded);
    logStep("assert_显示已加入", passed ? "ok" : "fail", JSON.stringify({ ...verify, passed }));

    const report = { generated_at: new Date().toISOString(), case_id: "PAISOU_03_ADD_WRONG_BOOK", passed, verify, conn, screenshot_dir: SHOT_DIR, screenshots, steps };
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
    console.error("[PAISOU_03_ERROR]", err?.message || err);
    process.exit(1);
  });
}
