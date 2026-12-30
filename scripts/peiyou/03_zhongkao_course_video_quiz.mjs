#!/usr/bin/env node
/**
 * 培优课 用例 03：新中考培优 — 二轮复习课程（完成试学专题视频和答题后返回课程页）
 * 对应：自动化测试用例/学习B-核心用例online测试用例_安卓.md 第 5 条
 *
 * 流程：进入「新中考培优 → 二轮复习」→ 左侧「课程」→ 点击试学专题旁的小电视图标（img[alt="icom-review-course"]）
 * → 视频右滑快进到底自动进入答题页 → 蓝色一键做对循环答题直至结算页
 * → 调用公共模块 `post_study_popups.mjs` 处理「跳过」「点击屏幕继续」「学霸之魂唤醒 → 痛心放弃」「排名提示」
 * → 返回上一页 → 断言：页面顶部显示「数学新中考培优课」。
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
  tapNativeByRatio,
} from "../common/device_helpers.mjs";
import { handlePostStudyPopups } from "../common/post_study_popups.mjs";
import {
  enterZhongkaoRound2,
  nativeSwipeVideoRight,
  runBlueButtonQuizLoop,
} from "./_peiyou_helpers.mjs";

const SHOT_DIR = path.join(OUT_DIR, "peiyou-03-zhongkao-course-screenshots");
const REPORT_PATH = path.join(OUT_DIR, "peiyou-03-zhongkao-course-report.json");

export async function run() {
  const args = parseCommonArgs(process.argv.slice(2));
  const conn = args.cdpUrl
    ? { serial: args.serial || "manual", pid: "manual", cdpUrl: args.cdpUrl }
    : ensureForward(args.serial);
  const driver = createRealDriver(conn, "peiyou-03");
  const { steps, screenshots, logStep, snap } = createStepRecorder(driver, conn.serial, SHOT_DIR, args);

  let passed = false;
  try {
    await enterZhongkaoRound2(driver, logStep, snap);

    // 1. 确保选中左侧「课程」→「试学专题」
    const courseTab = await driver.tapByText("课程");
    logStep("tap_课程", courseTab?.found ? "ok" : "skip", JSON.stringify(courseTab));
    await sleep(800);
    const trialTab = await driver.tapByText("试学专题");
    logStep("tap_试学专题", trialTab?.found ? "ok" : "skip", JSON.stringify(trialTab));
    await sleep(800);
    await snap("二轮复习_试学专题");

    // 2. 点击试学专题下带小电视图标的课程卡片（优先选未 100% 完成的试学卡片，如「半角模型」，否则选第 1 张卡片）
    const courseCard = await driver.cdp.evaluate(`(() => {
      const cards = Array.from(document.querySelectorAll("div")).filter((e) => {
        const r = e.getBoundingClientRect();
        const t = (e.innerText || "").replace(/\\s+/g, " ").trim();
        return r.left > 240 && r.top > 80 && r.bottom < innerHeight - 10 && r.width > 160 && r.width < 260 && r.height > 75 && r.height < 140 && t.includes("难度");
      });
      if (!cards.length) return null;
      const unfinished = cards.find((c) => !(c.innerText || "").includes("100%"));
      const target = unfinished || cards[0];
      const r = target.getBoundingClientRect();
      return { text: (target.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 40), cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
    })()`);
    if (!courseCard) throw new Error("未在「试学专题」找到可点击的课程卡片");
    await driver.cdp.tapAt(courseCard.cx, courseCard.cy);
    logStep("tap_试学课程卡片", "ok", courseCard.text);
    const enteredVideo = true;
    await sleep(3200);
    await snap("进入试学视频页");

    let st;
    // 3. 原生右滑拖视频到底，自动进入答题页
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
      if (st.url.includes("learn-topic-complete") || st.fullBody.includes("完成知识点")) {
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
      if (st.fullBody.includes("提交") || st.url.includes("onion-practice") || st.url.includes("learn-topic-complete")) {
        enteredQuiz = true;
        break;
      }
      await sleep(800);
    }
    await snap("试学专题答题页");

    // 4. 蓝色一键做对循环答题直至进入课后结算页
    const quizRes = await runBlueButtonQuizLoop(driver, {
      logStep,
      maxRounds: 35,
      stopCheck: (s) =>
        s.url.includes("learn-topic-complete") ||
        s.url.includes("totalReviewLandscape") ||
        s.fullBody.includes("完成知识点") ||
        s.fullBody.includes("学霸之魂") ||
        s.fullBody.includes("获得葱能") ||
        s.fullBody.includes("点击屏幕继续") ||
        s.fullBody.includes("点击屏幕任意处继续") ||
        s.fullBody.includes("本次学习"),
    });
    logStep("quiz_loop_done", quizRes.stopped ? "ok" : "warn", `rounds=${quizRes.rounds} | url=${quizRes.state.url}`);

    // 5. 等待结算页动画/视频弹窗就绪，调用公共课后弹窗模块处理「跳过」「点击屏幕继续」「学霸之魂 → 痛心放弃」「排名提示」
    await sleep(2500);
    await snap("课后结算页");
    const popups = await handlePostStudyPopups(driver, { logStep, snap });
    logStep("post_study_popups_summary", "ok", `共处理 ${popups.length} 个课后弹窗`);

    // 6. 返回「新中考培优」课程页（兼容广告跳过残留 + 左上角「返回」原生坐标点击）
    for (let b = 0; b < 4; b++) {
      st = await inspectCurrent(driver);
      if (st.url.includes("totalReviewLandscape") && st.fullBody.includes("新中考培优课")) break;
      const skipAd = await driver.tapByText("跳过");
      if (skipAd?.found) {
        logStep(`skip_late_ad_${b + 1}`, "ok", JSON.stringify(skipAd));
        await sleep(1200);
        continue;
      }
      if (b === 0) {
        const ret = await driver.tapByText("返回");
        if (ret?.found) {
          logStep("tap_返回_1", "ok", JSON.stringify(ret));
          await sleep(1600);
          continue;
        }
      }
      if (conn.serial && conn.serial !== "manual") {
        // 横屏完成页左上角 `< 返回` 物理坐标约 (120, 75)；若仍未退出再走 KEYCODE_BACK
        if (b <= 1) {
          const pt = tapNativeByRatio(conn.serial, 0.045, 0.062, { landscape: true });
          logStep(`tap_topleft_back_${b + 1}`, "ok", `按比例点击横屏左上角「< 返回」(${pt.x}, ${pt.y})`);
        } else {
          adb(["shell", "input", "keyevent", "4"], conn.serial);
          logStep(`native_back_${b + 1}`, "ok", "按原生返回键返回课程页");
        }
      }
      await sleep(1600);
    }

    const finalState = await inspectCurrent(driver);
    await snap("返回课程页断言");
    const didLearn = Boolean(enteredQuiz || quizRes.rounds > 1 || popups.length > 0);
    passed = Boolean(
      enteredVideo &&
      didLearn &&
      finalState.url.includes("totalReviewLandscape") &&
      (finalState.fullBody.includes("数学新中考培优课") || finalState.fullBody.includes("新中考培优课")),
    );
    logStep("assert_数学新中考培优课", passed ? "ok" : "fail", `didLearn=${didLearn} | quizRounds=${quizRes.rounds} | url=${finalState.url} | passed=${passed}`);

    const report = { generated_at: new Date().toISOString(), case_id: "PEIYOU_03_ZHONGKAO_COURSE_VIDEO_QUIZ", passed, popups, conn, screenshot_dir: SHOT_DIR, screenshots, steps };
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
    console.error("[PEIYOU_03_ERROR]", err?.message || err);
    process.exit(1);
  });
}
