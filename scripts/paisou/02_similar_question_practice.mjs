#!/usr/bin/env node
/**
 * 拍搜 用例 02：单题拍搜 — 练相似题答题
 *
 * 规则：单题拍搜结果页必须存在「练相似题 → 去练习」入口，缺失即报错失败。
 * 流程：进入单题拍题结果页 → 点击「练相似题 → 去练习」→ 进入 `/onion-practice/group-a/analogyPack`
 * → 蓝色一键做对循环答题（提交 → 继续）直至完成结算页 → 清理课后弹窗 → 断言完成练相似题。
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
import { handlePostStudyPopups } from "../common/post_study_popups.mjs";
import { runBlueButtonQuizLoop } from "../peiyou/_peiyou_helpers.mjs";
import { clickNextStepRowButton, ensureOnSinglePhotoResult, returnToPaisouResult } from "./_paisou_helpers.mjs";

const SHOT_DIR = path.join(OUT_DIR, "paisou-02-similar-practice-screenshots");
const REPORT_PATH = path.join(OUT_DIR, "paisou-02-similar-practice-report.json");

export async function run() {
  const args = parseCommonArgs(process.argv.slice(2));
  const conn = args.cdpUrl
    ? { serial: args.serial || "manual", pid: "manual", cdpUrl: args.cdpUrl }
    : ensureForward(args.serial);
  const driver = createRealDriver(conn, "paisou-02");
  const { steps, screenshots, logStep, snap } = createStepRecorder(driver, conn.serial, SHOT_DIR, args);

  let passed = false;
  try {
    let st = await inspectCurrent(driver);
    if (!st.url.includes("analogyPack")) {
      await ensureOnSinglePhotoResult(driver, conn.serial, { photoIndex: 0, logStep, snap });
      await snap("结果页底部_练相似题");

      const entry = await clickNextStepRowButton(driver, "练相似题", ["去练习"]);
      logStep("tap_练相似题_去练习", entry?.found ? "ok" : "fail", JSON.stringify(entry));
      if (!entry?.found) {
        throw new Error("单题拍搜结果页缺失「练相似题 → 去练习」入口");
      }
      await sleep(3000);
    } else {
      logStep("resume_in_analogyPack", "ok", st.url);
    }

    // 等待相似题加载完成（必须真正离开 /souti/camera 进入 analogyPack 答题页）
    let enteredPractice = false;
    for (let w = 0; w < 15; w++) {
      st = await inspectCurrent(driver);
      if (st.url.includes("analogyPack") && (st.fullBody.includes("提交") || st.fullBody.includes("做题后门一键做-对"))) {
        enteredPractice = true;
        break;
      }
      await sleep(900);
    }
    if (!enteredPractice) throw new Error(`点击「去练习」后未进入相似题答题页: ${st.url}`);
    await snap("练相似题答题页");

    // 蓝色一键做对循环答题（含综合多小问解答题自评）直至出现「查看结果」或进入结算页
    const quizRes = await runBlueButtonQuizLoop(driver, {
      logStep,
      maxRounds: 40,
      stopCheck: (s) =>
        (!s.url.includes("analogyPack") && !s.url.includes("specialExercise")) ||
        s.buttons.some((b) => b.txt === "查看结果" && !b.disabled) ||
        s.fullBody.includes("练习完成") ||
        s.fullBody.includes("查看解析") ||
        s.fullBody.includes("再练一组") ||
        s.fullBody.includes("学霸之魂") ||
        s.fullBody.includes("点击屏幕任意处继续") ||
        s.fullBody.includes("本次学习") ||
        s.fullBody.includes("正确率"),
    });
    // 若停在最后一题的「查看结果」按钮，点击一次触发结果展示
    const viewResultBtn = await driver.tapByText("查看结果");
    if (viewResultBtn?.found) {
      logStep("tap_查看结果", "ok", JSON.stringify(viewResultBtn));
      await sleep(2200);
    }
    logStep("similar_quiz_done", quizRes.stopped ? "ok" : "warn", `rounds=${quizRes.rounds} | url=${quizRes.state.url}`);
    await sleep(1800);
    const popups = await handlePostStudyPopups(driver, { logStep, snap });
    logStep("post_study_popups_summary", "ok", `共处理 ${popups.length} 个课后弹窗`);

    const finalState = await inspectCurrent(driver);
    await snap("练相似题完成结算页");
    passed = Boolean(quizRes.stopped);
    logStep("assert_练相似题完成", passed ? "ok" : "fail", `url=${finalState.url} | snippet=${finalState.bodySnippet.slice(0, 120)} | passed=${passed}`);

    const report = { generated_at: new Date().toISOString(), case_id: "PAISOU_02_SIMILAR_PRACTICE", passed, popups, conn, screenshot_dir: SHOT_DIR, screenshots, steps };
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
    console.error("[PAISOU_02_ERROR]", err?.message || err);
    process.exit(1);
  });
}
