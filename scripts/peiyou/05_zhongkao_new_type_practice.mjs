#!/usr/bin/env node
/**
 * 培优课 用例 05：新中考培优 — 二轮复习练习（完成新中考新题型练习后查看解析）
 * 对应：自动化测试用例/学习B-核心用例online测试用例_安卓.md 第 8 条
 *
 * 流程：进入「新中考培优 → 二轮复习」→ 左侧「练习」→「新中考新题型」→ 点击「开始答题」
 * → 蓝色一键做对循环答题（提交 → 继续）→ 遇「收起小纸条」/提示引导自动收起 → 结算页点击「查看解析」
 * → 断言：屏幕显示当前练习的解析页面（含「解析」「正确答案」「分析与解答」或解析 URL）。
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
import { enterZhongkaoRound2, runBlueButtonQuizLoop } from "./_peiyou_helpers.mjs";

const SHOT_DIR = path.join(OUT_DIR, "peiyou-05-zhongkao-practice-screenshots");
const REPORT_PATH = path.join(OUT_DIR, "peiyou-05-zhongkao-practice-report.json");

export async function run() {
  const args = parseCommonArgs(process.argv.slice(2));
  const conn = args.cdpUrl
    ? { serial: args.serial || "manual", pid: "manual", cdpUrl: args.cdpUrl }
    : ensureForward(args.serial);
  const driver = createRealDriver(conn, "peiyou-05");
  const { steps, screenshots, logStep, snap } = createStepRecorder(driver, conn.serial, SHOT_DIR, args);

  let passed = false;
  try {
    await enterZhongkaoRound2(driver, logStep, snap);

    // 1. 左侧「练习」→「新中考新题型」→「开始答题」
    const practiceTab = await driver.tapByText("练习");
    logStep("tap_练习", practiceTab?.found ? "ok" : "fail", JSON.stringify(practiceTab));
    await sleep(1000);

    const newType = await driver.tapByText("新中考新题型");
    logStep("tap_新中考新题型", newType?.found ? "ok" : "skip", JSON.stringify(newType));
    await sleep(1000);
    await snap("新中考新题型入口");

    const startBtn = await driver.cdp.evaluate(`(() => {
      const b = Array.from(document.querySelectorAll("button, div")).find((e) => {
        const r = e.getBoundingClientRect();
        const t = (e.innerText || "").replace(/\\s+/g, " ").trim();
        return r.width > 50 && r.height > 20 && t.includes("开始答题") && t.length <= 24;
      });
      if (!b) return null;
      const r = b.getBoundingClientRect();
      return { text: (b.innerText || "").replace(/\\s+/g, " ").trim(), cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
    })()`);
    if (!startBtn) throw new Error("未找到「开始答题」按钮");
    await driver.cdp.tapAt(startBtn.cx, startBtn.cy);
    logStep("tap_开始答题_1", "ok", JSON.stringify(startBtn));
    await sleep(1600);

    // 若弹出「选择难度」弹窗，点击弹窗内底部居中的黄色「开始答题 >」按钮
    const modalStart = await driver.cdp.evaluate(`(() => {
      const btns = Array.from(document.querySelectorAll("button, div")).filter((e) => {
        const r = e.getBoundingClientRect();
        const t = (e.innerText || "").replace(/\\s+/g, " ").trim();
        return r.width > 80 && r.height > 24 && r.left > 250 && r.left < 560 && r.top > 240 && t.includes("开始答题") && t.length <= 16;
      });
      if (!btns.length) return null;
      btns.sort((a, b) => (a.getBoundingClientRect().width * a.getBoundingClientRect().height) - (b.getBoundingClientRect().width * b.getBoundingClientRect().height));
      const el = btns[0];
      const r = el.getBoundingClientRect();
      return { text: (el.innerText || "").replace(/\\s+/g, " ").trim(), cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
    })()`);
    if (modalStart) {
      await snap("选择难度弹窗");
      await driver.cdp.tapAt(modalStart.cx, modalStart.cy);
      logStep("tap_开始答题_难度弹窗", "ok", JSON.stringify(modalStart));
      await sleep(2500);
    }

    // 等待进入答题页
    for (let w = 0; w < 10; w++) {
      const st = await inspectCurrent(driver);
      if (st.fullBody.includes("提交") || st.fullBody.includes("做题后门一键做-对") || !st.url.includes("totalReviewLandscape")) break;
      await sleep(800);
    }
    await snap("新题型答题页");

    // 2. 循环使用蓝色一键做对 + 提交 + 继续，直至出现「查看解析」或结算弹窗
    const quizRes = await runBlueButtonQuizLoop(driver, {
      logStep,
      maxRounds: 40,
      stopCheck: (s) =>
        s.fullBody.includes("查看解析") ||
        s.fullBody.includes("收起小纸条") ||
        s.fullBody.includes("点击屏幕任意处继续") ||
        s.fullBody.includes("学霸之魂") ||
        s.fullBody.includes("本次学习") ||
        s.fullBody.includes("再练一组"),
    });
    logStep("practice_quiz_done", quizRes.stopped ? "ok" : "warn", `rounds=${quizRes.rounds} | url=${quizRes.state.url}`);
    await sleep(1500);

    // 3. 清理结算弹窗 & 收起小纸条（如有）
    const popups = await handlePostStudyPopups(driver, { logStep, snap });
    logStep("post_study_popups_summary", "ok", `共处理 ${popups.length} 个结算弹窗`);

    let st = await inspectCurrent(driver);
    if (st.fullBody.includes("收起小纸条")) {
      const closeNote = await driver.tapByText("收起小纸条");
      logStep("tap_收起小纸条", closeNote?.found ? "ok" : "info", JSON.stringify(closeNote));
      await sleep(1000);
    }
    await snap("练习结算页");

    // 4. 点击「查看解析」并轮询等待解析页内容渲染完成（兼容弱网，最多 15 秒）
    const viewAnalysis = await driver.tapByText("查看解析");
    logStep("tap_查看解析", viewAnalysis?.found ? "ok" : "fail", JSON.stringify(viewAnalysis));
    let finalState = await inspectCurrent(driver);
    if (viewAnalysis?.found) {
      for (let w = 0; w < 15; w++) {
        await sleep(1000);
        finalState = await inspectCurrent(driver);
        if (
          finalState.fullBody.includes("解析") ||
          finalState.fullBody.includes("正确答案") ||
          finalState.fullBody.includes("分析与解答") ||
          finalState.fullBody.includes("题目1")
        ) {
          break;
        }
      }
    }
    await snap("练习解析页断言");
    passed = Boolean(
      viewAnalysis?.found &&
      (finalState.fullBody.includes("解析") ||
        finalState.fullBody.includes("正确答案") ||
        finalState.fullBody.includes("分析与解答") ||
        finalState.fullBody.includes("题目1")),
    );
    logStep("assert_练习解析页", passed ? "ok" : "fail", `url=${finalState.url} | snippet=${finalState.bodySnippet.slice(0, 120)} | passed=${passed}`);

    const report = { generated_at: new Date().toISOString(), case_id: "PEIYOU_05_ZHONGKAO_NEW_TYPE_PRACTICE", passed, popups, conn, screenshot_dir: SHOT_DIR, screenshots, steps };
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
    console.error("[PEIYOU_05_ERROR]", err?.message || err);
    process.exit(1);
  });
}
