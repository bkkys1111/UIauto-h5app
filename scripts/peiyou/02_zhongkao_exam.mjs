#!/usr/bin/env node
/**
 * 用例脚本 03：新中考培优 — 二轮复习试卷（进入答题 → 答题卡交卷 → 公共课后弹窗处理 → 返回列表核对本卷「完成」状态）
 *
 * 完整覆盖：
 * - 新账号不在「初中」学段时自动切换「初中」
 * - 兼容「2026中考真题」等带年份文案
 * - 优先选择未完成（「开封」）试卷并记住试卷名；若当前学科试卷全部完成（均带 `.reported` 印章），自动点击左上角 `.aside-head` 切换其他学科兜底
 * - 提交试卷 + 未作答确认弹窗 + 调用公共模块 `_post_study_popups.mjs` 处理学霸之魂（痛心放弃）/ 晋级赛 / 点击屏幕继续等弹窗
 * - 交卷后返回「2026中考真题」列表页，精准核对刚才那份试卷卡片已变为「完成」（含 `.reported` 红色完成印章 + `得分` 文案，不再显示「开封」）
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

const SHOT_DIR = path.join(OUT_DIR, "real-zhongkao-exam-screenshots");
const REPORT_PATH = path.join(OUT_DIR, "real-zhongkao-exam-report.json");

async function tapContaining(driver, keyword, { minTop = 0, maxBottom = 9999, minLeft = 0, maxTextLen = 40 } = {}) {
  await driver.syncActiveTarget();
  const hit = await driver.cdp.evaluate(`(() => {
    const want = ${JSON.stringify(keyword)};
    const matches = Array.from(document.querySelectorAll("button, div, p, span, a, li")).filter((e) => {
      const r = e.getBoundingClientRect();
      if (r.width <= 12 || r.height <= 10) return false;
      const st = window.getComputedStyle(e);
      if (st.display === "none" || st.visibility === "hidden" || parseFloat(st.opacity || "1") === 0) return false;
      if (r.top < ${minTop} || r.bottom > ${maxBottom} || r.left < ${minLeft}) return false;
      const t = (e.innerText || "").replace(/\\s+/g, " ").trim();
      return t.includes(want) && t.length <= ${maxTextLen};
    });
    if (!matches.length) return { found: false };
    matches.sort((a, b) => (a.getBoundingClientRect().width * a.getBoundingClientRect().height) - (b.getBoundingClientRect().width * b.getBoundingClientRect().height));
    const el = matches[0];
    const r = el.getBoundingClientRect();
    return { found: true, tag: el.tagName.toLowerCase(), text: (el.innerText || "").replace(/\\s+/g, " ").trim(), cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
  })()`);
  if (hit?.found) {
    await driver.cdp.tapAt(hit.cx, hit.cy);
  }
  return hit;
}

async function ensureRound2(driver, logStep, snap) {
  const curRound = await driver.cdp.evaluate(`(document.querySelector(".p-review-icon-bg")?.innerText || "").trim()`);
  if (!curRound.includes("二轮")) {
    await driver._tryClickSelector(".p-review-icon-bg");
    await sleep(900);
    await snap("轮次选择弹窗");
    const pick2 = await tapContaining(driver, "二轮复习", { minTop: 90, maxBottom: 320, minLeft: 200, maxTextLen: 28 });
    logStep("select_二轮复习", pick2?.found ? "ok" : "fail", JSON.stringify(pick2));
    await sleep(500);
    const confirm = await driver.tapByText("确认");
    logStep("confirm_二轮复习", confirm?.found ? "ok" : "fail", JSON.stringify(confirm));
    await sleep(1500);
  } else {
    logStep("already_二轮复习", "ok", curRound);
  }
}

/**
 * 读取「2026中考真题」列表中全部可见试卷卡片（含名称、是否已 reported 完成、是否含开封/得分）。
 */
async function readExamCards(driver) {
  await driver.syncActiveTarget();
  return await driver.cdp.evaluate(`(() => {
    const wrappers = Array.from(document.querySelectorAll(".exam-wrapper"));
    return wrappers.map((w, idx) => {
      const paper = w.querySelector(".exam-papers");
      const rawName = (paper?.innerText || w.innerText || "").replace(/\\s+/g, " ").trim();
      const name = rawName.replace(/\\s*开封\\s*$/, "").trim();
      const full = (w.innerText || "").replace(/\\s+/g, " ").trim();
      const reported = Boolean(paper && paper.classList.contains("reported"));
      const r = (paper || w).getBoundingClientRect();
      return {
        idx,
        name,
        full,
        reported,
        hasScore: full.includes("得分"),
        hasKaifeng: full.includes("开封"),
        inViewport: r.width > 40 && r.height > 40 && r.top >= 40 && r.bottom <= window.innerHeight - 10,
        cx: Math.round(r.left + r.width / 2),
        cy: Math.round(r.top + r.height / 2),
      };
    }).filter((c) => c.name.length > 2);
  })()`);
}

/**
 * 异常兜底：当当前学科所有试卷都已完成（或无未完成试卷）时，点击左上角 .aside-head 切换其他学科。
 */
async function trySwitchSubjectFallback(driver, logStep, snap) {
  const headHit = await driver._tryClickSelector(".aside-head");
  if (!headHit?.found) {
    logStep("fallback_switch_subject", "skip", "未找到左上角 .aside-head 学科切换入口");
    return false;
  }
  logStep("open_subject_switcher", "ok", headHit.text);
  await sleep(1000);
  await snap("异常兜底_左上角切换学科弹窗");

  const picked = await driver.cdp.evaluate(`(() => {
    const curTitle = (document.querySelector(".aside-head")?.innerText || "");
    const subjects = ["物理", "化学", "英语", "语文", "数学"].filter((s) => !curTitle.includes(s));
    for (const s of subjects) {
      const el = Array.from(document.querySelectorAll("div, button, span, li")).find((e) => {
        const r = e.getBoundingClientRect();
        const t = (e.innerText || "").replace(/\\s+/g, " ").trim();
        return r.width > 30 && r.height > 16 && r.top > 50 && t.includes(s) && t.length <= 24;
      });
      if (el) {
        const r = el.getBoundingClientRect();
        return { subject: s, text: (el.innerText || "").trim(), cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
      }
    }
    return null;
  })()`);
  if (!picked) {
    logStep("fallback_switch_subject", "warn", "弹窗中未找到其他可切换学科");
    return false;
  }
  await driver.cdp.tapAt(picked.cx, picked.cy);
  logStep("fallback_switch_subject", "ok", `已切换学科 -> ${picked.subject} (${picked.text})`);
  await sleep(2200);
  return true;
}

async function selectPaperAndOpen(driver) {
  const cards = await readExamCards(driver);
  // 1. 优先选当前视口内未完成（非 reported）的试卷，方便完整验证「开封 -> 完成」状态跃迁
  let target = cards.find((c) => !c.reported && c.inViewport) || cards.find((c) => !c.reported);
  let mode = "unstarted_exam";
  if (!target) {
    return { allCompleted: true, mode: "all_completed", card: null, totalCards: cards.length };
  }
  if (!target.inViewport) {
    await driver.cdp.evaluate(`(() => {
      const w = document.querySelectorAll(".exam-wrapper")[${target.idx}];
      if (w) w.scrollIntoView({ block: "center", inline: "nearest" });
    })()`);
    await sleep(400);
    const refreshed = await readExamCards(driver);
    target = refreshed[target.idx] || target;
  }
  await driver.cdp.tapAt(target.cx, target.cy);
  return { allCompleted: false, mode, card: target, totalCards: cards.length };
}

export async function run() {
  const args = parseCommonArgs(process.argv.slice(2));
  const conn = args.cdpUrl
    ? { serial: args.serial || "manual", pid: "manual", cdpUrl: args.cdpUrl }
    : ensureForward(args.serial);
  const driver = createRealDriver(conn, "real-zhongkao-exam");
  const { steps, screenshots, logStep, snap } = createStepRecorder(driver, conn.serial, SHOT_DIR, args);

  try {
    let state = await backToTabStudy(driver);
    logStep("start", "ok", state.url);
    await snap("start");

    let chosenPaperName = "";
    let modeUsed = "unknown";
    let subjectSwitched = false;

    if (!state.url.includes("/examH")) {
      // 1. 进入「自主学」并确保处于「初中」
      const t1 = await driver.tapByText("自主学");
      logStep("tap_自主学", t1?.found ? "ok" : "skip", JSON.stringify(t1));
      await sleep(1000);
      const curStage = await driver.cdp.evaluate(`(() => {
        const el = Array.from(document.querySelectorAll("div, button, span")).find((e) => {
          const r = e.getBoundingClientRect();
          const t = (e.innerText || "").replace(/\\s+/g, " ").trim();
          return r.width > 30 && r.height > 16 && r.top > 80 && r.top < 160 && ["小学", "初中", "高中", "启蒙"].includes(t);
        });
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { text: (el.innerText || "").trim(), cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
      })()`);
      if (curStage && curStage.text !== "初中") {
        await driver.cdp.tapAt(curStage.cx, curStage.cy);
        await sleep(800);
        await driver.tapByText("初中");
        logStep("switch_to_初中", "ok", `${curStage.text} -> 初中`);
        await sleep(1500);
      }
      await snap("自主学_初中");

      // 2. 打开「全部功能」抽屉并点击视口内抽屉卡片「新中考培优」
      await driver._tryClickSelector("#moduleEntryGroup__footerButton");
      await sleep(1400);
      await snap("全部功能抽屉");

      const zkPos = await driver.cdp.evaluate(`(() => {
        const sheetCell = Array.from(document.querySelectorAll('.entrySheet-wrapCell[scene="newZKTotalReview"]')).find((e) => {
          const r = e.getBoundingClientRect();
          return r.width > 30 && r.left >= 0 && r.right <= window.innerWidth;
        });
        const fallback = Array.from(document.querySelectorAll('[scene="newZKTotalReview"], img[alt="newZKTotalReview"]')).find((e) => {
          const r = e.getBoundingClientRect();
          return r.width > 30 && r.left >= 0 && r.right <= window.innerWidth;
        });
        const vis = sheetCell || fallback;
        if (!vis) return null;
        const r = vis.getBoundingClientRect();
        return { cls: vis.className, cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
      })()`);
      if (zkPos) await driver.cdp.tapAt(zkPos.cx, zkPos.cy);
      logStep("tap_新中考培优", zkPos ? "ok" : "fail", JSON.stringify(zkPos));
      await sleep(3500);

      for (let w = 0; w < 10; w++) {
        await driver.syncActiveTarget();
        const ok = await driver.cdp.evaluate(`Boolean(document.querySelector(".p-review-icon-bg")?.getBoundingClientRect().width)`).catch(() => false);
        if (ok) break;
        await sleep(700);
      }
      const vp = await driver.cdp.evaluate(`({ w: window.innerWidth, h: window.innerHeight })`);
      logStep("enter_landscape", "ok", `vp=${vp.w}x${vp.h}`);
      await snap("新中考培优_横屏");

      // 3. 切「二轮复习」→「试卷」→「中考真题」
      await ensureRound2(driver, logStep, snap);
      const tapExam = await driver.tapByText("试卷");
      logStep("tap_试卷", tapExam?.found ? "ok" : "fail", JSON.stringify(tapExam));
      await sleep(1400);
      await snap("二轮复习_试卷");

      const tapReal = await tapContaining(driver, "中考真题", { minTop: 50, maxBottom: 360, maxTextLen: 20 });
      logStep("tap_中考真题", tapReal?.found ? "ok" : "fail", JSON.stringify(tapReal));
      await sleep(1600);
      await snap("中考真题列表_执行前");

      // 4. 选一份未完成试卷并记录其精确名称；若本学科全部完成，走左上角切换学科兜底
      let sel = await selectPaperAndOpen(driver);
      if (sel.allCompleted) {
        logStep("all_completed_detected", "info", `当前学科 ${sel.totalCards} 份试卷均已完成，触发左上角切换学科兜底`);
        subjectSwitched = await trySwitchSubjectFallback(driver, logStep, snap);
        if (subjectSwitched) {
          await ensureRound2(driver, logStep, snap);
          await driver.tapByText("试卷");
          await sleep(1200);
          await tapContaining(driver, "中考真题", { minTop: 50, maxBottom: 360, maxTextLen: 20 });
          await sleep(1400);
          await snap("切换学科后_中考真题列表");
          sel = await selectPaperAndOpen(driver);
        }
        // 若切换后仍全部完成，则退回点第一份已完成卷走「再做一次」
        if (sel.allCompleted) {
          const cards = await readExamCards(driver);
          if (cards.length) {
            await driver.cdp.tapAt(cards[0].cx, cards[0].cy);
            sel = { allCompleted: false, mode: "redo_completed_exam", card: cards[0], totalCards: cards.length };
          }
        }
      }
      modeUsed = sel.mode;
      chosenPaperName = sel.card?.name || "";
      logStep("open_exam_paper", sel.card ? "ok" : "fail", `mode=${modeUsed} | paper=${chosenPaperName} | subjectSwitched=${subjectSwitched}`);
      await sleep(2200);
      await snap("试卷封面或报告页");

      // 5. 若落在报告页先点「再做一次」，再点「开始答题」进入答题页
      const redo = await driver.tapByText("再做一次");
      if (redo?.found) {
        logStep("tap_再做一次", "ok", JSON.stringify(redo));
        await sleep(1800);
        await snap("试卷封面_开始答题");
      }
      const startAns =
        (await driver.tapByText("开始答题")) ||
        (await driver.tapByText("继续答题")) ||
        (await driver.tapByText("开始考试")) ||
        (await driver.tapByText("继续考试"));
      if (startAns?.found) {
        logStep("tap_开始答题", "ok", JSON.stringify(startAns));
        await sleep(2500);
      }
    }

    // 6. 等待试卷答题页加载完成（等待右上角题号按钮如 1/28 或答题卡图标渲染就绪）
    let loaded = false;
    for (let w = 0; w < 20; w++) {
      await driver.syncActiveTarget();
      const check = await driver.cdp.evaluate(`(() => {
        const fold = document.querySelector(".navigation-problem__foldBtn");
        const sheet = document.querySelector('img.exercise-header__tool__icon[alt="答题卡"]');
        const body = document.body?.innerText || "";
        const foldRect = fold ? fold.getBoundingClientRect() : null;
        const sheetRect = sheet ? sheet.getBoundingClientRect() : null;
        const foldReady = Boolean(foldRect && foldRect.width > 0 && /\\d+\\s*\\/\\s*\\d+/.test((fold.innerText || "").trim()));
        const sheetReady = Boolean(sheetRect && sheetRect.width > 0 && sheetRect.height > 0);
        return {
          ready: foldReady || sheetReady,
          loading: body.includes("试卷正在加载中"),
        };
      })()`).catch(() => ({ ready: false, loading: true }));
      if (check.ready && !check.loading) {
        loaded = true;
        break;
      }
      await sleep(800);
    }
    logStep("exam_page_loaded", loaded ? "ok" : "fail", `loaded=${loaded}`);
    await snap("试卷答题页面");

    // 7. 展开顶部工具栏（若未展开）→ 点击「答题卡」图标（最多重试 4 次，使用真实触控点击）
    let sheetIcon = await driver._tryClickSelector('img.exercise-header__tool__icon[alt="答题卡"]');
    if (!sheetIcon?.found) {
      for (let attempt = 1; attempt <= 4 && !sheetIcon?.found; attempt++) {
        const unfold = await driver.cdp.evaluate(`(() => {
          const btn = document.querySelector(".navigation-problem__foldBtn");
          if (!btn) return { found: false };
          const r = btn.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0) return { found: false };
          return { found: true, text: (btn.innerText || "").replace(/\\s+/g, " ").trim(), cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
        })()`);
        if (unfold?.found) {
          await driver.cdp.tapAt(unfold.cx, unfold.cy);
          logStep("unfold_exam_toolbar", "ok", `attempt=${attempt} ${JSON.stringify(unfold)}`);
          await sleep(1000);
          if (attempt === 1) await snap("展开顶部工具栏");
        } else {
          logStep("unfold_exam_toolbar", "fail", `attempt=${attempt} ${JSON.stringify(unfold)}`);
          await sleep(800);
        }
        sheetIcon =
          (await driver._tryClickSelector('img.exercise-header__tool__icon[alt="答题卡"]')) ||
          (await driver.tapByText("答题卡"));
      }
    } else {
      logStep("unfold_exam_toolbar", "ok", "顶部工具栏默认已展开");
    }
    logStep("open_答题卡", sheetIcon?.found ? "ok" : "fail", JSON.stringify(sheetIcon));
    await sleep(1200);
    await snap("答题卡页面");

    // 8. 点击「提交试卷」+ 处理未作答二次确认弹窗
    const submit1 = await driver.tapByText("提交试卷");
    logStep("tap_提交试卷", submit1?.found ? "ok" : "fail", JSON.stringify(submit1));
    await sleep(1200);

    const dialogState = await inspectCurrent(driver);
    if (dialogState.fullBody.includes("确定提交吗") || dialogState.fullBody.includes("未作答")) {
      await snap("未作答确认提交弹窗");
      const confirmBtn = await driver.cdp.evaluate(`(() => {
        const btns = Array.from(document.querySelectorAll("button, div")).filter((e) => {
          const r = e.getBoundingClientRect();
          return r.width > 40 && r.height > 20 && e.children.length <= 1 && (e.innerText || "").trim() === "提交试卷";
        });
        if (!btns.length) return { found: false };
        const el = btns[btns.length - 1];
        const r = el.getBoundingClientRect();
        return { found: true, cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
      })()`);
      if (confirmBtn?.found) {
        await driver.cdp.tapAt(confirmBtn.cx, confirmBtn.cy);
      }
      logStep("confirm_提交试卷", confirmBtn?.found ? "ok" : "fail", JSON.stringify(confirmBtn));
      await sleep(3000);
    }

    // 9. 调用公共课后弹窗处理模块（自动处理学霸之魂唤醒/痛心放弃、晋级赛、点击屏幕任意处继续等）
    const popupsHandled = await handlePostStudyPopups(driver, { logStep, snap });
    logStep("post_study_popups_summary", "ok", `共处理 ${popupsHandled.length} 个课后结算弹窗`);

    // 10. 核对结果页已加载
    let reportState = await inspectCurrent(driver);
    for (let w = 0; w < 8; w++) {
      reportState = await inspectCurrent(driver);
      if (reportState.fullBody.includes("完成时间") || reportState.fullBody.includes("得分")) break;
      await sleep(800);
    }
    await snap("交卷结果页");

    // 11. 返回「2026中考真题」列表页，精准核对刚才那份试卷卡片状态为「完成」（.reported + 得分）
    for (let b = 0; b < 5; b++) {
      const cur = await inspectCurrent(driver);
      if (cur.url.includes("totalReviewLandscape")) break;
      const skipAd = await driver.tapByText("跳过");
      if (skipAd?.found) {
        logStep(`exam_skip_ad_${b + 1}`, "ok", JSON.stringify(skipAd));
        await sleep(1200);
        continue;
      }
      if (driver.serial && driver.serial !== "manual") {
        if (b === 0) {
          const ret = await driver.tapByText("返回");
          if (ret?.found) {
            logStep("exam_tap_返回", "ok", JSON.stringify(ret));
            await sleep(1600);
            continue;
          }
        }
        if (b <= 2) {
          const pt = tapNativeByRatio(driver.serial, 0.045, 0.062, { landscape: true });
          logStep(`exam_tap_topleft_back_${b + 1}`, "ok", `点击横屏左上角返回 (${pt.x},${pt.y})`);
        } else {
          adb(["shell", "input", "keyevent", "4"], driver.serial);
          logStep(`exam_native_back_${b + 1}`, "ok", "按原生返回键回到试卷列表");
        }
        await sleep(1800);
      } else {
        break;
      }
    }
    // 返回列表后若还有延迟弹出的结算弹窗，再扫一次，并等待试卷卡片列表渲染完成
    await handlePostStudyPopups(driver, { logStep, snap, maxRounds: 3 });
    for (let w = 0; w < 8; w++) {
      const hasCards = await driver.cdp.evaluate(`document.querySelectorAll(".exam-wrapper").length > 0`).catch(() => false);
      if (hasCards) break;
      await sleep(700);
    }
    await sleep(600);

    const cardsAfter = await readExamCards(driver);
    const verifiedCard = chosenPaperName
      ? cardsAfter.find((c) => c.name === chosenPaperName || c.name.includes(chosenPaperName) || chosenPaperName.includes(c.name))
      : cardsAfter[0];

    // 将目标试卷滚到视口内再截图，清晰展示红色「完成」印章
    if (verifiedCard && !verifiedCard.inViewport) {
      await driver.cdp.evaluate(`(() => {
        const w = document.querySelectorAll(".exam-wrapper")[${verifiedCard.idx}];
        if (w) w.scrollIntoView({ block: "center", inline: "nearest" });
      })()`);
      await sleep(500);
    }
    await snap("返回列表_核对试卷完成状态");

    const passed = Boolean(verifiedCard && verifiedCard.reported && verifiedCard.hasScore && !verifiedCard.hasKaifeng);
    logStep(
      "assert_paper_completed_on_list",
      passed ? "ok" : "fail",
      JSON.stringify({
        chosenPaperName,
        foundOnList: Boolean(verifiedCard),
        reportedStamp: verifiedCard?.reported ?? false,
        hasScore: verifiedCard?.hasScore ?? false,
        hasKaifeng: verifiedCard?.hasKaifeng ?? false,
        cardText: verifiedCard?.full || "",
      })
    );

    fs.writeFileSync(
      REPORT_PATH,
      JSON.stringify({
        generated_at: new Date().toISOString(),
        case_id: "ZHONGKAO_ROUND2_EXAM_SUBMIT_AND_VERIFY_LIST",
        chosenPaperName,
        modeUsed,
        subjectSwitched,
        popupsHandled,
        verifiedCard,
        passed,
        conn,
        screenshot_dir: SHOT_DIR,
        screenshots,
        steps,
      }, null, 2)
    );
    console.log(`\n执行报告: ${REPORT_PATH}`);
    console.log(`截图目录 (${screenshots.length} 张): ${SHOT_DIR}`);
    if (!passed) process.exitCode = 1;
    return { case_id: "ZHONGKAO_ROUND2_EXAM_SUBMIT_AND_VERIFY_LIST", passed, screenshot_dir: SHOT_DIR };
  } finally {
    if (driver.cdp) driver.cdp.close();
  }
}

if (path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1] || "")) {
  run().catch((err) => {
    console.error("[ZHONGKAO_EXAM_ERROR]", err?.message || err);
    process.exit(1);
  });
}
