#!/usr/bin/env node
/**
 * 用例脚本 02：新中考培优 — 切换二轮复习并检查课程学案（真机横屏 WebView CDP + 真触摸 + 逐屏截图）
 * 对应：自动化测试用例/学习B-核心用例online测试用例_安卓.md 第 4 条
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  OUT_DIR,
  backToTabStudy,
  createRealDriver,
  createStepRecorder,
  ensureForward,
  inspectCurrent,
  parseCommonArgs,
  sleep,
  tapViewportByRatio,
} from "../common/device_helpers.mjs";

const SHOT_DIR = path.join(OUT_DIR, "real-zhongkao-screenshots");
const REPORT_PATH = path.join(OUT_DIR, "real-zhongkao-report.json");

async function dismissLandscapeOverlays(driver, logStep) {
  // 关闭测试环境 JS 错误监控浮条（如有）
  const jsClose = await driver._tryClickSelector(".js-error-block__close");
  if (jsClose?.found) {
    logStep("dismiss_js_error_toast", "ok", "已关闭测试环境 JS 监控浮条");
    await sleep(300);
  }
  // 关闭首次进入的多步引导气泡（如有「重磅升级」/「切换复习轮次」/「中考加油」提示）
  for (let i = 0; i < 5; i++) {
    const hasGuide = await driver.cdp.evaluate(`(() => {
      const txt = document.body?.innerText || "";
      return txt.includes("欢迎来到重磅升级") || txt.includes("切换复习轮次") || txt.includes("点击屏幕继续") || txt.includes("我知道");
    })()`);
    if (!hasGuide) break;
    await tapViewportByRatio(driver, 0.5, 0.85);
    logStep(`dismiss_guide_${i + 1}`, "ok", "真触摸关闭新中考培优引导气泡");
    await sleep(700);
  }
}

async function selectRound(driver, roundLabel, logStep, snap) {
  // 等待轮次入口渲染完成
  for (let w = 0; w < 8; w++) {
    const ready = await driver.cdp.evaluate(`Boolean(document.querySelector(".p-review-icon-bg")?.getBoundingClientRect().width)`);
    if (ready) break;
    await sleep(500);
  }
  const trigger = await driver._tryClickSelector(".p-review-icon-bg");
  logStep(`open_round_picker_for_${roundLabel}`, trigger?.found ? "ok" : "fail", JSON.stringify(trigger));
  await sleep(1000);
  await snap(`轮次弹窗_${roundLabel}`);

  // 弹窗选项包含副标题（如「二轮复习 高频考点,新题型精讲」），按中心区域包含匹配点选
  const picked = await driver.cdp.evaluate(`(() => {
    const want = ${JSON.stringify(roundLabel)};
    const matches = Array.from(document.querySelectorAll("div, p, span, button")).filter((e) => {
      const r = e.getBoundingClientRect();
      const t = (e.innerText || "").replace(/\\s+/g, " ").trim();
      return r.width > 40 && r.height > 14 && r.top > 90 && r.bottom < 320 && r.left > 200 && t.includes(want) && t.length <= 28;
    });
    if (!matches.length) return { found: false };
    matches.sort((a, b) => (a.getBoundingClientRect().width * a.getBoundingClientRect().height) - (b.getBoundingClientRect().width * b.getBoundingClientRect().height));
    const el = matches[0];
    const r = el.getBoundingClientRect();
    return { found: true, text: (el.innerText || "").replace(/\\s+/g, " ").trim(), cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
  })()`);
  if (picked?.found) {
    await driver.cdp.tapAt(picked.cx, picked.cy);
  }
  logStep(`select_${roundLabel}`, picked?.found ? "ok" : "fail", JSON.stringify(picked));
  await sleep(600);

  const confirm = await driver.tapByText("确认");
  logStep(`confirm_${roundLabel}`, confirm?.found ? "ok" : "fail", JSON.stringify(confirm));
  await sleep(1500);
  await dismissLandscapeOverlays(driver, logStep);
  await snap(`已切换_${roundLabel}`);
}

export async function run() {
  const args = parseCommonArgs(process.argv.slice(2));
  const conn = args.cdpUrl
    ? { serial: args.serial || "manual", pid: "manual", cdpUrl: args.cdpUrl }
    : ensureForward(args.serial);
  const driver = createRealDriver(conn, "real-zhongkao");
  const { steps, screenshots, logStep, snap } = createStepRecorder(driver, conn.serial, SHOT_DIR, args);

  try {
    let state = await backToTabStudy(driver);
    logStep("start", "ok", state.url);
    await snap("start");

    // 1. 进入「自主学」
    const t1 = await driver.tapByText("自主学");
    logStep("tap_自主学", t1?.found ? "ok" : "skip", JSON.stringify(t1));
    await sleep(1200);
    // 若当前学段不是「初中」（如切换账号后落在「小学」「高中」「启蒙」），先切到「初中」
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
      logStep("open_stage_picker", "ok", `当前学段=${curStage.text}，打开学段切换`);
      await sleep(800);
      const pickMid = await driver.tapByText("初中");
      logStep("select_初中", pickMid?.found ? "ok" : "fail", JSON.stringify(pickMid));
      await sleep(1500);
    }
    await snap("自主学首页");

    // 2. 打开「全部功能」抽屉
    const allBtn = (await driver._tryClickSelector("#moduleEntryGroup__footerButton")) || (await driver.tapByText("全部功能"));
    logStep("tap_全部功能", allBtn?.found ? "ok" : "fail", JSON.stringify(allBtn));
    await sleep(1500);
    await snap("全部功能抽屉");

    // 3. 进入「新中考培优」（按稳定业务属性 scene="newZKTotalReview"）
    const zk = await driver._tryClickSelector('.entrySheet-wrapCell[scene="newZKTotalReview"]');
    logStep("tap_新中考培优", zk?.found ? "ok" : "fail", JSON.stringify(zk));
    await sleep(3500);

    // 等待横屏页面及轮次入口渲染完成
    for (let w = 0; w < 10; w++) {
      state = await inspectCurrent(driver);
      const hasRound = await driver.cdp.evaluate(`Boolean(document.querySelector(".p-review-icon-bg")?.getBoundingClientRect().width)`).catch(() => false);
      if (state.url.includes("totalReviewLandscape") && hasRound) break;
      await sleep(800);
    }
    const vp = await driver.cdp.evaluate(`({ w: window.innerWidth, h: window.innerHeight })`);
    logStep("enter_zhongkao_landscape", state.url.includes("totalReviewLandscape") ? "ok" : "fail", `${state.url} | vp=${vp.w}x${vp.h}`);
    await snap("进入新中考培优_横屏");

    await dismissLandscapeOverlays(driver, logStep);

    // 4. 切换一轮复习 -> 确认
    await selectRound(driver, "一轮复习", logStep, snap);

    // 5. 切换二轮复习 -> 确认
    await selectRound(driver, "二轮复习", logStep, snap);

    // 6. 打开顶部「学案」入口（.new-review__note 图标按钮）
    const xuean = (await driver._tryClickSelector(".new-review__note")) || (await driver.tapByText("学案"));
    logStep("tap_学案", xuean?.found ? "ok" : "fail", JSON.stringify(xuean));
    await sleep(1800);
    await snap("课程学案弹窗");

    // 7. 断言：页面显示「课程学案」标题且存在可操作的下载入口
    const assertResult = await driver.cdp.evaluate(`(() => {
      const body = (document.body?.innerText || "").replace(/\\s+/g, " ");
      const hasTitle = body.includes("课程学案");
      const downloadEl = Array.from(document.querySelectorAll("button, div, span, a")).find((e) => {
        const r = e.getBoundingClientRect();
        const t = (e.innerText || "").replace(/\\s+/g, " ").trim();
        return r.width > 0 && r.height > 0 && (t.includes("下载") || t.includes("保存"));
      });
      return {
        hasTitle,
        hasDownload: Boolean(downloadEl),
        downloadText: downloadEl ? (downloadEl.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 30) : "",
        snippet: body.slice(0, 260),
      };
    })()`);
    const passed = Boolean(assertResult.hasTitle && assertResult.hasDownload);
    logStep("assert_课程学案弹窗", passed ? "ok" : "fail", JSON.stringify(assertResult));

    fs.writeFileSync(
      REPORT_PATH,
      JSON.stringify({
        generated_at: new Date().toISOString(),
        case_id: "ZHONGKAO_PEIYU_ROUND2_HANDOUT",
        passed,
        conn,
        screenshot_dir: SHOT_DIR,
        screenshots,
        assertResult,
        steps,
      }, null, 2)
    );
    console.log(`\n执行报告: ${REPORT_PATH}`);
    console.log(`截图目录 (${screenshots.length} 张): ${SHOT_DIR}`);
    if (!passed) process.exitCode = 1;
    return { case_id: "ZHONGKAO_PEIYU_ROUND2_HANDOUT", passed, screenshot_dir: SHOT_DIR };
  } finally {
    if (driver.cdp) driver.cdp.close();
  }
}

if (path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1] || "")) {
  run().catch((err) => {
    console.error("[ZHONGKAO_ERROR]", err?.message || err);
    process.exit(1);
  });
}
