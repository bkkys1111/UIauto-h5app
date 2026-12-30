#!/usr/bin/env node
/**
 * 培优课 用例 04：新中考培优 — AI复习诊断（重新执行 AI 复习诊断后选择第 1 题）
 * 对应：自动化测试用例/学习B-核心用例online测试用例_安卓.md 第 6 条
 *
 * 流程：进入「新中考培优 → 二轮复习」→ 点击左下角「AI复习诊断」(.diagnosis-container)
 * → 若已有诊断结果，点击「重新诊断」并在弹窗再次点击「重新诊断」（若首次进入则点「开始诊断」）
 * → 答题页循环：蓝色一键做对按钮 → 「提交」→「继续」，直至回到「诊断结果」页 (/diagnosisResult)
 * → 点击左侧数字 1 方框 (.diagnosis-report__analyze) → 断言：第 1 题方框变为选中状态或展示第 1 题详情。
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
import { enterZhongkaoRound2, runBlueButtonQuizLoop } from "./_peiyou_helpers.mjs";

const SHOT_DIR = path.join(OUT_DIR, "peiyou-04-zhongkao-ai-diagnosis-screenshots");
const REPORT_PATH = path.join(OUT_DIR, "peiyou-04-zhongkao-ai-diagnosis-report.json");

export async function run() {
  const args = parseCommonArgs(process.argv.slice(2));
  const conn = args.cdpUrl
    ? { serial: args.serial || "manual", pid: "manual", cdpUrl: args.cdpUrl }
    : ensureForward(args.serial);
  const driver = createRealDriver(conn, "peiyou-04");
  const { steps, screenshots, logStep, snap } = createStepRecorder(driver, conn.serial, SHOT_DIR, args);

  let passed = false;
  try {
    let st = await inspectCurrent(driver);
    if (!st.url.includes("diagnosisResult") && !st.url.includes("diagnosis")) {
      await enterZhongkaoRound2(driver, logStep, snap);
      const entry = (await driver._tryClickSelector(".diagnosis-container")) || (await driver._tryClickSelector(".review-diagnosis"));
      logStep("tap_AI复习诊断", entry?.found ? "ok" : "fail", JSON.stringify(entry));
      if (!entry?.found) throw new Error("未找到左下角「AI复习诊断」入口");
      await sleep(2800);
    }

    // 等待诊断页渲染完成
    for (let w = 0; w < 8; w++) {
      st = await inspectCurrent(driver);
      if (st.fullBody.includes("重新诊断") || st.fullBody.includes("开始诊断") || st.fullBody.includes("提交")) break;
      await sleep(800);
    }
    await snap("进入AI复习诊断页");

    // 1. 点击「重新诊断」→ 弹窗再次点击「重新诊断」（若首次进入则点「开始诊断」）
    if (st.fullBody.includes("重新诊断")) {
      const r1 = (await driver._tryClickSelector("button.diagnosis-report__reset")) || (await driver.tapByText("重新诊断"));
      logStep("tap_重新诊断_1", r1?.found ? "ok" : "fail", JSON.stringify(r1));
      await sleep(1200);
      await snap("重新诊断确认弹窗");

      // 弹窗内再次点「重新诊断」（注意区分底部原本的 .diagnosis-report__reset，优先点弹窗里居中的按钮）
      const r2 = await driver.cdp.evaluate(`(() => {
        const btns = Array.from(document.querySelectorAll("button, div")).filter((e) => {
          const r = e.getBoundingClientRect();
          const t = (e.innerText || "").trim();
          return r.width > 50 && r.height > 20 && t === "重新诊断" && !String(e.className || "").includes("diagnosis-report__reset");
        });
        const target = btns[btns.length - 1] || document.querySelector(".oi-dialog button, [class*=modal] button");
        if (!target) return null;
        const r = target.getBoundingClientRect();
        return { text: (target.innerText || "").trim(), cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
      })()`);
      if (r2) {
        await driver.cdp.tapAt(r2.cx, r2.cy);
        logStep("tap_重新诊断_2", "ok", JSON.stringify(r2));
      } else {
        const fallback = await driver.tapByText("重新诊断");
        logStep("tap_重新诊断_2", fallback?.found ? "ok" : "fail", JSON.stringify(fallback));
      }
      await sleep(2500);
    } else if (st.fullBody.includes("开始诊断")) {
      const start = await driver.tapByText("开始诊断");
      logStep("tap_开始诊断", start?.found ? "ok" : "fail", JSON.stringify(start));
      await sleep(2500);
    }

    // 等待进入诊断答题页
    for (let w = 0; w < 10; w++) {
      st = await inspectCurrent(driver);
      if (st.fullBody.includes("提交") || st.fullBody.includes("做题后门一键做-对") || !st.url.includes("diagnosisResult")) break;
      await sleep(800);
    }
    await snap("AI诊断答题页");

    // 2. 循环使用蓝色一键做对 + 提交 + 继续，直到回到诊断结果页
    const quizRes = await runBlueButtonQuizLoop(driver, {
      logStep,
      maxRounds: 45,
      stopCheck: (s) => s.url.includes("diagnosisResult") && s.fullBody.includes("重新诊断"),
    });
    logStep("diagnosis_quiz_done", quizRes.stopped ? "ok" : "warn", `rounds=${quizRes.rounds} | url=${quizRes.state.url}`);
    await sleep(1500);
    await snap("诊断结果页");

    // 3. 点击左侧包含数字 1 的方框 (.diagnosis-report__analyze，兼容带「未做」角标)
    const box1Before = await driver.cdp.evaluate(`(() => {
      const list = Array.from(document.querySelectorAll(".diagnosis-report__analyze"));
      const el = list.find((e) => (e.innerText || "").includes("1")) || list[0];
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { cls: String(el.className || ""), text: (el.innerText || "").replace(/\\s+/g, " ").trim(), bg: getComputedStyle(el).backgroundColor, cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
    })()`);
    if (!box1Before) throw new Error("在诊断结果页未找到左侧数字 1 方框 (.diagnosis-report__analyze)");
    await driver.cdp.tapAt(box1Before.cx, box1Before.cy);
    logStep("tap_第1题方框", "ok", JSON.stringify(box1Before));
    // 4. 轮询等待新打开的第 1 题解析页彻底渲染出题目内容（最多 12 秒，绝不在加载白屏时提前退出）
    let afterState = null;
    for (let w = 0; w < 12; w++) {
      await sleep(1000);
      afterState = await inspectCurrent(driver);
      if (
        afterState.fullBody.includes("题目1") ||
        afterState.fullBody.includes("正确答案") ||
        afterState.fullBody.includes("分析与解答")
      ) {
        break;
      }
    }
    await snap("选中第1题后");
    passed = Boolean(
      quizRes.stopped &&
      afterState &&
      (afterState.fullBody.includes("题目1") ||
        afterState.fullBody.includes("正确答案") ||
        afterState.fullBody.includes("分析与解答")),
    );
    logStep("assert_box1_selected", passed ? "ok" : "fail", `url=${afterState?.url} | snippet=${(afterState?.bodySnippet || "").slice(0, 120)} | passed=${passed}`);

    const report = { generated_at: new Date().toISOString(), case_id: "PEIYOU_04_ZHONGKAO_AI_DIAGNOSIS", passed, conn, screenshot_dir: SHOT_DIR, screenshots, steps };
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
    console.error("[PEIYOU_04_ERROR]", err?.message || err);
    process.exit(1);
  });
}
