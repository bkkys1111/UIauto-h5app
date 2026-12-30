#!/usr/bin/env node
/**
 * 培优课 用例 06：小学总复习培优 — 完成总复习培优试学并切换到图形与几何
 * 对应：自动化测试用例/学习B-核心用例online测试用例_安卓.md 第 9 条
 *
 * 流程：切到「小学 → 数学」→「全部功能」→「总复习培优」(.entrySheet-wrapCell[scene="totalReview"])
 * → 打开右侧第一个白色卡片 (.topic-card) → 视频右滑拖到底 → 蓝色一键做对循环答题直至结算页
 * → 调用公共模块 `post_study_popups.mjs` 清理结算/广告跳过弹窗 → 返回总复习培优页
 * → 选择左侧「2-图形与几何」→ 断言：页面显示「2-图形与几何」模块内容（.left_chapter.active 且含平面图形/立体图形）。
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
} from "../common/device_helpers.mjs";
import { handlePostStudyPopups } from "../common/post_study_popups.mjs";
import {
  dismissLandscapeOverlays,
  nativeSwipeVideoRight,
  runBlueButtonQuizLoop,
} from "./_peiyou_helpers.mjs";

const SHOT_DIR = path.join(OUT_DIR, "peiyou-06-primary-total-review-screenshots");
const REPORT_PATH = path.join(OUT_DIR, "peiyou-06-primary-total-review-report.json");

export async function run() {
  const args = parseCommonArgs(process.argv.slice(2));
  const conn = args.cdpUrl
    ? { serial: args.serial || "manual", pid: "manual", cdpUrl: args.cdpUrl }
    : ensureForward(args.serial);
  const driver = createRealDriver(conn, "peiyou-06");
  const { steps, screenshots, logStep, snap } = createStepRecorder(driver, conn.serial, SHOT_DIR, args);

  let passed = false;
  try {
    let st = await inspectCurrent(driver);
    if (!st.url.includes("oldTotalReview")) {
      await backToTabStudy(driver, 6);
      await driver.tapByText("自主学");
      await sleep(1000);

      // 1. 切换学段「小学」+ 学科「数学」
      const stageBtn = await driver._tryClickSelector(".worldHome__tabStage");
      logStep("open_stage_picker", stageBtn?.found ? "ok" : "info", JSON.stringify(stageBtn));
      await sleep(800);
      const pickPrimary = await driver.tapByText("小学");
      logStep("select_小学", pickPrimary?.found ? "ok" : "skip", JSON.stringify(pickPrimary));
      await sleep(1200);

      const subjBtn = await driver._tryClickSelector(".worldHome__subjectSelector");
      logStep("open_subject_picker", subjBtn?.found ? "ok" : "info", JSON.stringify(subjBtn));
      await sleep(800);
      const pickMath = await driver.tapByText("数学");
      logStep("select_数学", pickMath?.found ? "ok" : "skip", JSON.stringify(pickMath));
      await sleep(1400);

      // 2. 打开「全部功能」→ 进入「总复习培优」(scene="totalReview")
      const allBtn = (await driver._tryClickSelector("#moduleEntryGroup__footerButton")) || (await driver.tapByText("全部功能"));
      logStep("tap_全部功能", allBtn?.found ? "ok" : "fail", JSON.stringify(allBtn));
      await sleep(1500);

      const reviewCell = await driver._tryClickSelector('.entrySheet-wrapCell[scene="totalReview"]');
      logStep("tap_总复习培优", reviewCell?.found ? "ok" : "fail", JSON.stringify(reviewCell));
      if (!reviewCell?.found) throw new Error("未在小学数学「全部功能」找到「总复习培优」(scene=totalReview)");
      await sleep(3200);
    }

    for (let w = 0; w < 10; w++) {
      st = await inspectCurrent(driver);
      const hasCard = await driver.cdp.evaluate(`Boolean(document.querySelector(".topic-card")?.getBoundingClientRect().width)`).catch(() => false);
      if (st.url.includes("oldTotalReview") && hasCard) break;
      await sleep(800);
    }
    await dismissLandscapeOverlays(driver, logStep);
    await snap("小学总复习培优主页");

    // 3. 点击右侧第一个可视白色卡片 (.topic-card)
    const firstCard = await driver.cdp.evaluate(`(() => {
      const card = Array.from(document.querySelectorAll(".topic-card")).find((e) => {
        const r = e.getBoundingClientRect();
        return r.width > 120 && r.height > 50 && r.top > 60 && r.bottom < innerHeight - 10;
      });
      if (!card) return null;
      const r = card.getBoundingClientRect();
      return { text: (card.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 40), cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
    })()`);
    if (!firstCard) throw new Error("未在小学总复习培优页找到可视的 .topic-card");
    await driver.cdp.tapAt(firstCard.cx, firstCard.cy);
    logStep("tap_第一个试学卡片", "ok", firstCard.text);
    await sleep(3000);
    await snap("进入小学总复习视频页");

    // 4. 视频右滑拖到底自动进入答题页/结算页
    let enteredQuiz = false;
    for (let v = 1; v <= 7; v++) {
      st = await inspectCurrent(driver);
      if (
        st.url.includes("problem-app") ||
        st.url.includes("onion-practice") ||
        st.fullBody.includes("提交") ||
        st.fullBody.includes("做题后门一键做-对")
      ) {
        enteredQuiz = true;
        logStep("video_into_quiz", "ok", st.url);
        break;
      }
      if (st.url.includes("topicComplete") || st.url.includes("learn-topic-complete") || st.fullBody.includes("完成知识点")) {
        enteredQuiz = true;
        logStep("video_into_settlement", "ok", st.url);
        break;
      }
      nativeSwipeVideoRight(conn.serial);
      logStep(`video_drag_to_end_${v}`, "ok", "原生右滑拖视频进度条到底");
      await sleep(2200);
    }

    for (let w = 0; w < 8 && !enteredQuiz; w++) {
      st = await inspectCurrent(driver);
      if (st.fullBody.includes("提交") || st.url.includes("onion-practice") || st.url.includes("topicComplete")) {
        enteredQuiz = true;
        break;
      }
      await sleep(800);
    }
    await snap("小学总复习答题页");

    // 5. 蓝色一键做对循环答题至结算页
    const quizRes = await runBlueButtonQuizLoop(driver, {
      logStep,
      maxRounds: 35,
      stopCheck: (s) =>
        s.url.includes("topicComplete") ||
        s.url.includes("learn-topic-complete") ||
        s.url.includes("oldTotalReview") ||
        s.fullBody.includes("完成知识点") ||
        s.fullBody.includes("学霸之魂") ||
        s.fullBody.includes("点击屏幕任意处继续") ||
        s.fullBody.includes("本次学习"),
    });
    logStep("quiz_loop_done", quizRes.stopped ? "ok" : "warn", `rounds=${quizRes.rounds} | url=${quizRes.state.url}`);
    await sleep(2200);

    // 6. 清理课后弹窗（含 2-3 秒延迟广告「跳过」）
    const popups = await handlePostStudyPopups(driver, { logStep, snap });
    logStep("post_study_popups_summary", "ok", `共处理 ${popups.length} 个课后弹窗`);

    // 7. 返回「小学总复习培优」主页面
    for (let b = 0; b < 4; b++) {
      st = await inspectCurrent(driver);
      if (st.url.includes("oldTotalReview")) break;
      const ret = await driver.tapByText("返回");
      if (ret?.found) {
        logStep(`tap_返回_${b + 1}`, "ok", JSON.stringify(ret));
      } else if (conn.serial && conn.serial !== "manual") {
        if (b <= 1) {
          const pt = tapNativeByRatio(conn.serial, 0.045, 0.062, { landscape: true });
          logStep(`tap_topleft_back_${b + 1}`, "ok", `按比例点击横屏左上角返回 (${pt.x}, ${pt.y})`);
        } else {
          adb(["shell", "input", "keyevent", "4"], conn.serial);
          logStep(`native_back_${b + 1}`, "ok", "按原生返回键");
        }
      }
      await sleep(1600);
    }

    // 8. 切换到「2-图形与几何」并断言模块内容
    const geoTab = await driver.tapByText("2-图形与几何");
    logStep("tap_2-图形与几何", geoTab?.found ? "ok" : "fail", JSON.stringify(geoTab));
    await sleep(1200);
    await snap("切换到2-图形与几何后");

    const finalCheck = await driver.cdp.evaluate(`(() => {
      const activeChapter = (document.querySelector(".left_chapter.active")?.innerText || "").replace(/\\s+/g, " ").trim();
      const body = (document.body?.innerText || "").replace(/\\s+/g, " ");
      return {
        url: location.pathname,
        activeChapter,
        hasGeoContent: body.includes("平面图形") || body.includes("立体图形") || body.includes("长方形与正方形"),
        snippet: body.slice(0, 200),
      };
    })()`);
    passed = Boolean(enteredQuiz && finalCheck.activeChapter.includes("2-图形与几何") && finalCheck.hasGeoContent);
    logStep("assert_2-图形与几何", passed ? "ok" : "fail", JSON.stringify({ enteredQuiz, ...finalCheck, passed }));

    const report = { generated_at: new Date().toISOString(), case_id: "PEIYOU_06_PRIMARY_TOTAL_REVIEW", passed, popups, conn, screenshot_dir: SHOT_DIR, screenshots, steps };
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
    console.error("[PEIYOU_06_ERROR]", err?.message || err);
    process.exit(1);
  });
}
