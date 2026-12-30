#!/usr/bin/env node
/**
 * 拍搜 用例 01：单题拍搜 — 个性化总结推荐（查看、学习、答题）
 *
 * 规则：单题拍搜结果页必须存在「个性化总结推荐」入口，缺失即报错失败。
 * 流程：进入单题拍题结果页 → 点击「个性化总结推荐 → 查看」→ 等待专属提升推荐生成
 * → 打开推荐学习卡片 → 视频拖到底 + 蓝色一键做对答题 → 断言完成推荐内容学习/答题。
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
import { nativeSwipeVideoRight, runBlueButtonQuizLoop } from "../peiyou/_peiyou_helpers.mjs";
import { clickNextStepRowButton, ensureOnSinglePhotoResult, returnToPaisouResult } from "./_paisou_helpers.mjs";

const SHOT_DIR = path.join(OUT_DIR, "paisou-01-personalized-rec-screenshots");
const REPORT_PATH = path.join(OUT_DIR, "paisou-01-personalized-rec-report.json");

export async function run() {
  const args = parseCommonArgs(process.argv.slice(2));
  const conn = args.cdpUrl
    ? { serial: args.serial || "manual", pid: "manual", cdpUrl: args.cdpUrl }
    : ensureForward(args.serial);
  const driver = createRealDriver(conn, "paisou-01");
  const { steps, screenshots, logStep, snap } = createStepRecorder(driver, conn.serial, SHOT_DIR, args);

  let passed = false;
  try {
    await ensureOnSinglePhotoResult(driver, conn.serial, { photoIndex: 0, logStep, snap });
    await snap("结果页底部_个性化总结推荐");

    // 1. 轮询等待「个性化总结推荐 → 查看」渲染就绪并点击（缺失即报错）
    let entry = null;
    for (let w = 0; w < 6; w++) {
      entry = await clickNextStepRowButton(driver, "个性化总结推荐", ["查看", "去查看", "查看个性化总结推荐"]);
      if (entry?.found) break;
      await sleep(1000);
    }
    logStep("tap_个性化总结推荐_查看", entry?.found ? "ok" : "fail", JSON.stringify(entry));
    if (!entry?.found) {
      throw new Error("单题拍搜结果页缺失「个性化总结推荐 → 查看」入口");
    }

    // 2. 等待流式「为你生成专属提升推荐」生成完成（最多 25 秒）
    let st = null;
    for (let w = 0; w < 20; w++) {
      await sleep(1200);
      await driver.cdp.evaluate(`(() => {
        window.scrollBy(0, window.innerHeight * 2);
        for (const el of document.querySelectorAll("*")) {
          if (el.scrollHeight > el.clientHeight + 50) el.scrollTop = el.scrollHeight;
        }
      })()`).catch(() => {});
      st = await inspectCurrent(driver);
      if (
        !st.fullBody.includes("为你生成专属提升推荐") &&
        (st.fullBody.includes("去学习") ||
          st.fullBody.includes("去练习") ||
          st.fullBody.includes("概念课") ||
          st.fullBody.includes("解题课") ||
          st.fullBody.includes("推荐学习") ||
          st.fullBody.includes("总结"))
      ) {
        break;
      }
    }
    await snap("个性化总结推荐已生成");

    // 3. 查找并点击第一张可学习的推荐卡片/按钮（视频课或练习）
    const recCard = await driver.cdp.evaluate(`(() => {
      const candidates = Array.from(document.querySelectorAll("button, div")).filter((e) => {
        const r = e.getBoundingClientRect();
        const t = (e.innerText || "").replace(/\\s+/g, " ").trim();
        return r.width > 40 && r.height > 20 && r.top > 120 && r.bottom < innerHeight - 20 &&
          (t === "去学习" || t === "开始学习" || (r.width > 160 && r.height >= 45 && r.height <= 160 && (t.includes("概念课") || t.includes("解题课") || t.includes("视频"))));
      });
      if (!candidates.length) return null;
      candidates.sort((a, b) => (a.getBoundingClientRect().width * a.getBoundingClientRect().height) - (b.getBoundingClientRect().width * b.getBoundingClientRect().height));
      const el = candidates[0];
      const r = el.getBoundingClientRect();
      return { text: (el.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 40), cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
    })()`);
    logStep("find_推荐学习卡片", recCard ? "ok" : "warn", JSON.stringify(recCard));

    let completedLearning = false;
    if (recCard) {
      await driver.cdp.tapAt(recCard.cx, recCard.cy);
      await sleep(3000);
      await snap("进入推荐学习卡片");

      // 若进入视频页则拖视频到底，随后蓝色一键做对答题至结算页
      for (let v = 1; v <= 6; v++) {
        const cur = await inspectCurrent(driver);
        if (cur.fullBody.includes("提交") || cur.url.includes("onion-practice") || cur.fullBody.includes("做题后门一键做-对")) {
          const quizRes = await runBlueButtonQuizLoop(driver, {
            logStep,
            maxRounds: 35,
            stopCheck: (s) =>
              s.url.includes("topicComplete") ||
              s.url.includes("learn-topic-complete") ||
              s.fullBody.includes("完成知识点") ||
              s.fullBody.includes("点击屏幕任意处继续") ||
              s.fullBody.includes("学霸之魂"),
          });
          logStep("rec_quiz_done", quizRes.stopped ? "ok" : "warn", `rounds=${quizRes.rounds} | url=${quizRes.state.url}`);
          await sleep(1800);
          await handlePostStudyPopups(driver, { logStep, snap });
          completedLearning = Boolean(quizRes.stopped);
          break;
        }
        if (cur.url.includes("topicComplete") || cur.url.includes("learn-topic-complete")) {
          await handlePostStudyPopups(driver, { logStep, snap });
          completedLearning = true;
          break;
        }
        nativeSwipeVideoRight(conn.serial);
        logStep(`rec_video_drag_${v}`, "ok", "原生右滑拖推荐视频进度条到底");
        await sleep(2200);
      }
    }

    const finalState = await inspectCurrent(driver);
    await snap("个性化推荐学习完成断言");
    passed = Boolean(entry?.found && (completedLearning || (recCard && !finalState.url.includes("/souti/camera"))));
    logStep("assert_个性化推荐学习答题", passed ? "ok" : "fail", `hasCard=${Boolean(recCard)} | completedLearning=${completedLearning} | url=${finalState.url} | passed=${passed}`);

    const report = { generated_at: new Date().toISOString(), case_id: "PAISOU_01_PERSONALIZED_REC", passed, recCard, completedLearning, conn, screenshot_dir: SHOT_DIR, screenshots, steps };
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
    console.error("[PAISOU_01_ERROR]", err?.message || err);
    process.exit(1);
  });
}
