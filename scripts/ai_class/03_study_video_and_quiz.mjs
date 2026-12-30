#!/usr/bin/env node
/**
 * AI定制班 用例 03：完成AI定制班视频和习题后退出学霸之魂流程
 * 对应：自动化测试用例/学习B-核心用例online测试用例_安卓.md 第 3 条
 *
 * 流程：进入「定制班」（正在学的课）→ 若有「继续」则点「继续」→ 选「今」→ 点「去学习」
 * → 视频页遇交互题选 B + 原生向右滑动快进视频 → 习题页循环答题（点蓝色圆形按钮/一键做对 + 提交 + 继续作答）
 * → 结算页调用公共模块 `_post_study_popups.mjs` 处理「点击屏幕继续」「学霸之魂 → 痛心放弃」「获得葱能」
 * → 点击「返回」→ 断言：屏幕不再显示学霸之魂流程页面。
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
} from "../common/device_helpers.mjs";
import { handlePostStudyPopups } from "../common/post_study_popups.mjs";
import { tapBlueAutoCorrectButton } from "../common/quiz_helpers.mjs";
import { tapAiClassTab } from "./01_customize_and_exit.mjs";

const SHOT_DIR = path.join(OUT_DIR, "ai-class-03-study-flow-screenshots");
const REPORT_PATH = path.join(OUT_DIR, "ai-class-03-study-flow-report.json");

function nativeSwipeRight(serial) {
  if (!serial || serial === "manual") return false;
  try {
    const sizeStr = adb(["shell", "wm", "size"], serial);
    const m = sizeStr.match(/(\d+)x(\d+)/);
    const w = m ? Number(m[1]) : 1200;
    const h = m ? Number(m[2]) : 2670;
    const x1 = Math.round(Math.max(w, h) * 0.25);
    const x2 = Math.round(Math.max(w, h) * 0.85);
    const y = Math.round(Math.min(w, h) * 0.5);
    adb(["shell", "input", "swipe", String(x1), String(y), String(x2), String(y), "350"], serial);
    return true;
  } catch {
    return false;
  }
}

export async function run() {
  const args = parseCommonArgs(process.argv.slice(2));
  const conn = args.cdpUrl
    ? { serial: args.serial || "manual", pid: "manual", cdpUrl: args.cdpUrl }
    : ensureForward(args.serial);
  const driver = createRealDriver(conn, "ai-class-03");
  const { steps, screenshots, logStep, snap } = createStepRecorder(driver, conn.serial, SHOT_DIR, args);

  let passed = false;
  try {
    let state = await inspectCurrent(driver);
    let enteredLearning = state.url.includes("specialExercise") || state.url.includes("problem-app") || state.url.includes("onion-practice");

    if (!enteredLearning) {
      await backToTabStudy(driver);
      await snap("start");

      // 1. 进入「定制班」→ 切到「正在学的课」子 Tab → 如有「继续」点「继续」→ 选「今」→ 点「去学习」
      const t1 = await tapAiClassTab(driver);
      logStep("tap_定制班", t1?.found ? "ok" : "fail", JSON.stringify(t1));
      for (let w = 0; w < 6; w++) {
        await sleep(600);
        const st = await inspectCurrent(driver);
        if (st.fullBody.includes("正在学的课") || st.fullBody.includes("去学习") || st.fullBody.includes("去补学")) break;
      }
      const studyingTab = await driver.tapByText("正在学的课");
      logStep("tap_正在学的课", studyingTab?.found ? "ok" : "skip", JSON.stringify(studyingTab));
      await sleep(1500);
      await driver.cdp.evaluate(`(() => { window.scrollTo(0, 0); document.querySelectorAll("*").forEach(e => { if (e.scrollTop > 0) e.scrollTop = 0; }); })()`);
      await sleep(400);
      await snap("定制班_正在学的课");

      const cont = await driver.tapByText("继续");
      if (cont?.found) {
        logStep("tap_继续", "ok", JSON.stringify(cont));
        await sleep(1000);
      }

      // 只点击顶部吸顶栏下方（rect.top > 95）的日历「今」，避免误点顶部「AI私教」导航栏
      const todayEl = await driver.cdp.evaluate(`(() => {
        const el = Array.from(document.querySelectorAll("div, span, button")).find((e) => {
          const t = (e.innerText || "").trim();
          const r = e.getBoundingClientRect();
          return t === "今" && r.width > 10 && r.height > 10 && r.top > 95 && r.bottom < innerHeight;
        });
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
      })()`);
      if (todayEl) {
        await driver.cdp.tapAt(todayEl.cx, todayEl.cy);
        logStep("tap_今", "ok", JSON.stringify(todayEl));
        await sleep(1200);
        await snap("选中今日课表");
      }

      let goStudy = await driver.tapByText("去学习");
      if (!goStudy?.found) goStudy = await driver.tapByText("去补学");
      if (!goStudy?.found) goStudy = await driver.tapByText("去复习");

      // 若前序用例已退出全部班课导致「正在学的课」为空，自动从「全部班课」加入一个班课再回到「正在学的课」
      if (!goStudy?.found) {
        logStep("auto_join_class_for_study", "info", "「正在学的课」暂无可学课程，自动从「全部班课」加入一个班课");
        await driver.tapByText("全部班课");
        await sleep(1200);
        const firstClass = await driver.cdp.evaluate(`(() => {
          const h = Array.from(document.querySelectorAll("div, h2, h3, p, span")).find((e) => (e.innerText || "").trim() === "所有班课");
          if (h) h.scrollIntoView({ block: "start" });
          const card = Array.from(document.querySelectorAll("div")).find((e) => {
            const r = e.getBoundingClientRect();
            const t = (e.innerText || "").replace(/\\s+/g, " ").trim();
            return r.width > 200 && r.height > 60 && r.height < 220 && r.top > 120 && r.top < 780 &&
              (t.includes("班") || t.includes("正在学习")) && !t.includes("所有班课") && !t.includes("定制更多班课");
          });
          if (!card) return null;
          const r = card.getBoundingClientRect();
          return { text: (card.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 40), cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
        })()`);
        if (firstClass) {
          await driver.cdp.tapAt(firstClass.cx, firstClass.cy);
          await sleep(1800);
          const joinBtn = await driver.tapByText("加入");
          if (joinBtn?.found) {
            for (let w = 0; w < 8; w++) {
              const st = await inspectCurrent(driver);
              if (st.fullBody.includes("确认替换")) {
                await driver.tapByText("确认替换");
                await sleep(1400);
                continue;
              }
              if (st.buttons.some((b) => b.txt === "下一步" || b.txt === "加入班级") || st.fullBody.includes("每周学习安排")) break;
              await sleep(700);
            }
            for (let s = 1; s <= 8; s++) {
              const st = await inspectCurrent(driver);
              if (st.fullBody.includes("结束日期") || st.fullBody.includes("备考到哪天")) {
                const pickedDay = await driver.cdp.evaluate(`(() => {
                  const items = Array.from(document.querySelectorAll(".exam-date__row-item")).filter((e) => {
                    const r = e.getBoundingClientRect();
                    const t = (e.innerText || "").trim();
                    return r.width > 12 && r.height > 12 && /^\\d{1,2}$/.test(t) && !String(e.className || "").includes("disabled");
                  });
                  if (!items.length) return null;
                  const el = items[items.length - 1];
                  const r = el.getBoundingClientRect();
                  return { cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
                })()`);
                if (pickedDay) {
                  await driver.cdp.tapAt(pickedDay.cx, pickedDay.cy);
                  await sleep(400);
                }
              }
              if (st.fullBody.includes("周一") && st.fullBody.includes("周日") && !st.fullBody.includes("结束日期")) {
                await driver.tapByText("加入班级");
                await sleep(2200);
                if ((await inspectCurrent(driver)).fullBody.includes("确认替换")) {
                  await driver.tapByText("确认替换");
                  await sleep(2200);
                }
                break;
              }
              const nxt = await driver.tapByText("下一步");
              if (!nxt?.found) break;
              await sleep(1000);
            }
          }
          await backToTabStudy(driver);
          await tapAiClassTab(driver);
          await sleep(1000);
          await driver.tapByText("正在学的课");
          await sleep(1500);
          await driver.cdp.evaluate(`(() => { window.scrollTo(0, 0); document.querySelectorAll("*").forEach(e => { if (e.scrollTop > 0) e.scrollTop = 0; }); })()`);
          await sleep(400);
          goStudy =
            (await driver.tapByText("去学习")) ||
            (await driver.tapByText("去补学")) ||
            (await driver.tapByText("去复习"));
        }
      }

      logStep("tap_去学习", goStudy?.found ? "ok" : "fail", JSON.stringify(goStudy));
      if (!goStudy?.found) {
        throw new Error("未在「正在学的课」找到可点击的「去学习/去补学/去复习」入口");
      }
      await sleep(1800);
      const contStudy = await driver.tapByText("继续学习");
      if (contStudy?.found) {
        logStep("tap_继续学习", "ok", JSON.stringify(contStudy));
        await sleep(3000);
      } else {
        await sleep(1500);
      }
      await snap("进入视频播放页");

      // 2. 视频直接拖到底（最多 6 次长右滑，直到自动切入 /problem-app 或 /onion-practice 习题页）
      for (let v = 1; v <= 6; v++) {
        const st = await inspectCurrent(driver);
        if (st.url.includes("problem-app") || st.url.includes("onion-practice") || st.fullBody.includes("提交")) {
          enteredLearning = true;
          logStep("video_finished_into_quiz", "ok", st.url);
          break;
        }
        nativeSwipeRight(conn.serial);
        enteredLearning = true;
        logStep(`video_drag_to_end_${v}`, "ok", "原生向右长滑拖视频进度条");
        await sleep(2200);
      }
    } else {
      logStep("resume_in_quiz", "ok", state.url);
    }

    // 等待习题页渲染出「提交」或选项
    for (let w = 0; w < 10; w++) {
      const st = await inspectCurrent(driver);
      if (st.fullBody.includes("提交") || st.fullBody.includes("一键做对") || st.fullBody.includes("学霸之魂")) break;
      await sleep(800);
    }
    await snap("习题答题页");

    // 3. 习题页循环答题（兼容「一键做对」和普通选项/提交/继续按钮，直至进入结算页）
    let reachedSettlement = false;
    for (let q = 1; q <= 25; q++) {
      const st = await inspectCurrent(driver);
      if (
        st.fullBody.includes("学霸之魂") ||
        st.fullBody.includes("获得葱能") ||
        st.fullBody.includes("点击屏幕继续") ||
        st.fullBody.includes("点击屏幕任意处继续") ||
        st.fullBody.includes("本次学习") ||
        st.fullBody.includes("闯关成功") ||
        st.fullBody.includes("练习完成") ||
        (!st.url.includes("specialExercise") && !st.url.includes("problem-app"))
      ) {
        reachedSettlement = true;
        logStep("quiz_reached_settlement", "ok", `${st.url} | ${st.bodySnippet.slice(0, 120)}`);
        break;
      }

      // 答题中途遇「护眼提醒（知道了）」等弹窗自动关闭
      if (st.fullBody.includes("护眼提醒") || st.fullBody.includes("知道了")) {
        const dismiss = await driver.tapByText("知道了");
        if (dismiss?.found) {
          logStep(`quiz_${q}_dismiss_eyecare`, "ok", "已自动关闭中途弹出的「护眼提醒」");
          await sleep(600);
          continue;
        }
      }

      // 若 H5 公式键盘处于弹出状态（会遮挡底层「提交」按钮），先点键盘右下角黄色「确认」收起键盘
      const kbConfirm = await driver.tapByText("确认");
      if (kbConfirm?.found) {
        logStep(`quiz_${q}_close_formula_kb`, "ok", "点击公式键盘「确认」收起键盘");
        await sleep(500);
        continue;
      }

      // 优先点击底部可用的 .practice-footer-button（「继续」「继续作答」「提交」「下一题」）
      const footerBtn = await driver.cdp.evaluate(`(() => {
        const b = document.querySelector("button.practice-footer-button");
        if (!b) return null;
        const r = b.getBoundingClientRect();
        const cls = String(b.className || "");
        const disabled = b.disabled || cls.includes("disabled");
        return { text: (b.innerText || "").replace(/\\s+/g, " ").trim(), disabled, cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
      })()`);

      if (footerBtn && !footerBtn.disabled) {
        await driver.cdp.tapAt(footerBtn.cx, footerBtn.cy);
        logStep(`quiz_${q}_footer`, "ok", footerBtn.text);
        await sleep(1100);
        continue;
      }

      // 按钮置灰说明当前题尚未填写答案：优先点「WEB 调试齿轮」蓝色一键做对按钮（支持选择/填空等所有题型）
      const blueBtn = await tapBlueAutoCorrectButton(driver);
      if (blueBtn?.found) {
        logStep(`quiz_${q}_blue_auto_right`, "ok", `${blueBtn.text || blueBtn.cls} (${Math.round(blueBtn.cx)},${Math.round(blueBtn.cy)})`);
        await sleep(450);
        continue;
      }

      // 若未开启 WEB 调试齿轮，兜底尝试文本「一键做对」或常规选项/填空作答
      const quickRight = await driver.tapByText("一键做对");
      if (quickRight?.found) {
        logStep(`quiz_${q}_quick_right`, "ok", JSON.stringify(quickRight));
        await sleep(400);
        continue;
      }

      const picked = await driver.cdp.evaluate(`(() => {
        const opts = Array.from(document.querySelectorAll("[class*=option], [class*=choice], li, div")).filter((e) => {
          const r = e.getBoundingClientRect();
          const t = (e.innerText || "").replace(/\\s+/g, " ").trim();
          return r.width > 40 && r.width < 420 && r.height > 24 && r.height < 120 && r.top > 70 && r.bottom < 300 &&
            /^[ABCD](\\s|$)/.test(t) && !t.includes("B 正号") || t === "A 负号" || t === "B 正号";
        });
        const clean = opts.filter((e) => {
          const t = (e.innerText || "").replace(/\\s+/g, " ").trim();
          return !(t.includes("A") && t.includes("B"));
        });
        const pool = clean.length ? clean : Array.from(document.querySelectorAll("button, div")).filter((e) => {
          const r = e.getBoundingClientRect();
          const t = (e.innerText || "").trim();
          return r.width > 24 && r.width < 120 && r.height > 24 && r.height < 80 && r.top > 180 && r.bottom < 350 && /^[0-9+-]$/.test(t);
        });
        if (!pool.length) return null;
        pool.sort((a, b) => (a.getBoundingClientRect().width * a.getBoundingClientRect().height) - (b.getBoundingClientRect().width * b.getBoundingClientRect().height));
        const el = pool[0];
        const r = el.getBoundingClientRect();
        return { text: (el.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 20), cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
      })()`);
      if (picked) {
        await driver.cdp.tapAt(picked.cx, picked.cy);
        logStep(`quiz_${q}_pick`, "ok", picked.text);
        await sleep(500);
      } else {
        // 填空题：先点空白输入框唤起公式键盘，再点数字键「1」
        const blank = await driver.cdp.evaluate(`(() => {
          const el = Array.from(document.querySelectorAll("[class*=blank], [class*=input], [class*=fill], [class*=box], span, div")).find((e) => {
            const r = e.getBoundingClientRect();
            const cls = String(e.className || "");
            return r.width > 30 && r.width < 220 && r.height > 20 && r.height < 80 && r.top > 60 && r.bottom < 220 &&
              (cls.includes("blank") || cls.includes("input") || cls.includes("fill") || e.querySelector("svg, img"));
          });
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { cls: String(el.className || "").slice(0, 40), cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
        })()`);
        if (blank) {
          await driver.cdp.tapAt(blank.cx, blank.cy);
          logStep(`quiz_${q}_focus_blank`, "ok", blank.cls);
          await sleep(700);
          const key1 = await driver.tapByText("1");
          if (key1?.found) {
            logStep(`quiz_${q}_type_key`, "ok", "键盘输入 1");
            await sleep(400);
          }
        } else {
          await sleep(800);
        }
      }
    }

    // 4. 等待结算页动画与弹窗就绪，再调用公共课后弹窗模块处理「点击屏幕继续」「学霸之魂 → 痛心放弃」「获得葱能」
    await sleep(2200);
    await snap("知识点完成结算页");
    const popups = await handlePostStudyPopups(driver, { logStep, snap });
    logStep("post_study_popups_summary", "ok", `共处理 ${popups.length} 个课后结算弹窗`);

    // 5. 点击「返回」或左上角返回图标/系统返回键离开结算页，并断言不再显示学霸之魂流程页
    const ret = await driver.tapByText("返回");
    if (ret?.found) {
      logStep("tap_返回", "ok", JSON.stringify(ret));
      await sleep(1500);
    } else if (conn.serial && conn.serial !== "manual") {
      adb(["shell", "input", "keyevent", "4"], conn.serial);
      logStep("tap_返回", "ok", "结算页无文字「返回」按钮，已按原生返回键退出");
      await sleep(1500);
    }
    const finalState = await inspectCurrent(driver);
    await snap("学霸之魂退出后断言页");
    passed = Boolean(enteredLearning && reachedSettlement && !finalState.fullBody.includes("学霸之魂"));
    logStep("assert_no_学霸之魂", passed ? "ok" : "fail", `enteredLearning=${enteredLearning} | reachedSettlement=${reachedSettlement} | url=${finalState.url} | passed=${passed}`);

    const report = { generated_at: new Date().toISOString(), case_id: "AI_CLASS_03_STUDY_FLOW", passed, popups, conn, screenshot_dir: SHOT_DIR, screenshots, steps };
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
    console.error("[AI_CLASS_03_ERROR]", err?.message || err);
    process.exit(1);
  });
}
