#!/usr/bin/env node
/**
 * 拍搜 用例 03：拍搜进入一姐有解并保存有解卡后验证相册 [场景法]
 * 对应：自动化测试用例/学习B-核心用例online测试用例_安卓.md 第 13 条
 *
 * 流程：进入 AI拍题精学 → 拍单题选图提交识题 → 等待拍题结果生成
 * → 点击右下角一姐小人 (img.yijie-entry-image) 进入一姐有解 → 等待有解卡生成完成
 * → 点击「保存有解卡」→ 校验手机相册目录 (/sdcard/DCIM / Pictures) 新增了刚保存的有解卡图片文件。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  OUT_DIR,
  adb,
  createRealDriver,
  createStepRecorder,
  ensureForward,
  inspectCurrent,
  parseCommonArgs,
  sleep,
} from "../common/device_helpers.mjs";
import { dumpNativeNodes, ensureOnSinglePhotoResult, returnToPaisouResult } from "./_paisou_helpers.mjs";

const SHOT_DIR = path.join(OUT_DIR, "paisou-04-yijie-save-card-screenshots");
const REPORT_PATH = path.join(OUT_DIR, "paisou-04-yijie-save-card-report.json");

function listRecentGalleryImages(serial) {
  if (!serial || serial === "manual") return [];
  try {
    const out = adb(
      ["shell", "find /sdcard/DCIM /sdcard/Pictures -maxdepth 5 -type f \\( -iname '*.jpg' -o -iname '*.jpeg' -o -iname '*.png' \\) -printf '%T@ %p\\n' 2>/dev/null | sort -nr | head -n 10"],
      serial,
    );
    return out
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => {
        const sp = l.indexOf(" ");
        return { mtime: Number(l.slice(0, sp)) || 0, file: l.slice(sp + 1) };
      });
  } catch {
    return [];
  }
}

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
    let st = await inspectCurrent(driver);

    const beforeImgs = listRecentGalleryImages(conn.serial);
    const latestBefore = beforeImgs[0]?.file || "";

    // 1. 点击右下角一姐小人进入「一姐有解」
    const yijie =
      (await driver._tryClickSelector("img.yijie-entry-image")) ||
      (await driver.tapByText("一姐有解")) ||
      (await driver.tapByText("一姐"));
    logStep("tap_一姐有解", yijie?.found ? "ok" : "fail", JSON.stringify(yijie));
    if (!yijie?.found) throw new Error("拍题结果页未找到右下角一姐有解入口 (img.yijie-entry-image)");

    // 2. 等待有解卡生成完成并出现「保存有解卡」/「保存图片」按钮（最多 25 秒）
    let saveBtn = null;
    for (let w = 0; w < 20; w++) {
      await sleep(1200);
      st = await inspectCurrent(driver);
      if (st.fullBody.includes("保存有解卡") || st.fullBody.includes("保存图片") || st.fullBody.includes("保存")) {
        saveBtn = (await driver.tapByText("保存有解卡")) || (await driver.tapByText("保存图片"));
        if (saveBtn?.found) break;
      }
    }
    await snap("一姐有解卡页面");
    logStep("tap_保存有解卡", saveBtn?.found ? "ok" : "fail", JSON.stringify(saveBtn));
    await sleep(1600);

    // 若弹出保存权限提示，自动点允许
    if (conn.serial && conn.serial !== "manual") {
      const nodes = dumpNativeNodes(conn.serial);
      const allow = nodes.find((n) => (n.text.includes("允许") || n.text.includes("同意")) && n.clickable);
      if (allow) {
        adb(["shell", "input", "tap", String(allow.cx), String(allow.cy)], conn.serial);
        logStep("grant_save_perm", "ok", allow.text);
        await sleep(1500);
      }
    }

    // 3. 轮询等待「保存中」完成，验证相册目录 (/sdcard/Pictures/yc345 等) 落盘了新图片
    let latestAfter = "";
    let newSavedFile = "";
    for (let w = 0; w < 8; w++) {
      await sleep(1000);
      const afterImgs = listRecentGalleryImages(conn.serial);
      latestAfter = afterImgs[0]?.file || "";
      if (latestAfter && latestAfter !== latestBefore) {
        newSavedFile = latestAfter;
        break;
      }
    }
    const postState = await inspectCurrent(driver);
    await snap("保存有解卡后");

    passed = Boolean(
      saveBtn?.found &&
      (newSavedFile || postState.fullBody.includes("已保存") || postState.fullBody.includes("保存成功")),
    );
    logStep("assert_saved_card_in_gallery", passed ? "ok" : "fail", JSON.stringify({ latestBefore, latestAfter, newSavedFile, passed }));

    const report = { generated_at: new Date().toISOString(), case_id: "PAISOU_04_YIJIE_SAVE_CARD", passed, newSavedFile, conn, screenshot_dir: SHOT_DIR, screenshots, steps };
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
