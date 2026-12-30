#!/usr/bin/env node
/**
 * 拍搜 用例 06：拍摄多题并查看拍图互动记录中的第 2 题（严格实时拍多题，不从历史记录兜底）
 * 对应：自动化测试用例/学习B-核心用例online测试用例_安卓.md 第 11 条
 *
 * 流程：进入 AI拍题精学 → 相机切换「拍整页」→ 从相册「影集 → 收藏」选择多题图片（默认第 2 张，可用 --photo-index=N 指定）
 * → 框选所有加号题目 → 提交识题 → 等待本次实时识题结果页渲染完毕
 * → 在本次多题结果页的 `.tab-bar-scroll .tab-item` 点击数字「2」切换到第 2 题
 * → 断言：本次实时拍多题成功切换到第 2 题并展示第 2 题内容（若未识出多题直接失败，绝不去历史记录找）。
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
import { pickPhotoAndRecognize } from "./_paisou_helpers.mjs";

const SHOT_DIR = path.join(OUT_DIR, "paisou-06-multi-photo-search-screenshots");
const REPORT_PATH = path.join(OUT_DIR, "paisou-06-multi-photo-search-report.json");

function parsePhotoIndex(argv, defaultIndex = 1) {
  const arg = argv.find((a) => a.startsWith("--photo-index="));
  if (!arg) return defaultIndex;
  const n = Number(arg.slice("--photo-index=".length));
  return Number.isFinite(n) && n >= 0 ? n : defaultIndex;
}

async function trySwitchToQuestion2(driver, logStep) {
  let q2 = null;
  for (let w = 0; w < 8 && !q2; w++) {
    q2 = await driver.cdp.evaluate(`(() => {
      const tabItem = Array.from(document.querySelectorAll(".tab-bar-scroll .tab-item, .tab-item")).find((e) => {
        const r = e.getBoundingClientRect();
        return r.width >= 16 && r.height >= 16 && (e.innerText || "").trim() === "2";
      });
      if (tabItem) {
        const r = tabItem.getBoundingClientRect();
        return { text: "2", cls: String(tabItem.className || ""), cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
      }
      const candidates = Array.from(document.querySelectorAll("button, div, span, li")).filter((e) => {
        const r = e.getBoundingClientRect();
        const t = (e.innerText || "").replace(/\\s+/g, " ").trim();
        return r.width >= 20 && r.width <= 65 && r.height >= 20 && r.height <= 65 &&
          Math.abs(r.width - r.height) <= 12 &&
          r.top > 180 && r.top < 560 && (t === "2" || t === "第2题");
      });
      if (!candidates.length) return null;
      candidates.sort((a, b) => Math.abs(a.getBoundingClientRect().top - 350) - Math.abs(b.getBoundingClientRect().top - 350));
      const el = candidates[0];
      const r = el.getBoundingClientRect();
      return { text: (el.innerText || "").trim(), cls: String(el.className || "").slice(0, 40), cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
    })()`);
    if (!q2) await sleep(900);
  }
  if (!q2) return null;
  await driver.cdp.tapAt(q2.cx, q2.cy);
  logStep("switch_to_question_2", "ok", JSON.stringify(q2));
  await sleep(1800);
  return q2;
}

export async function run() {
  const args = parseCommonArgs(process.argv.slice(2));
  const photoIndex = parsePhotoIndex(process.argv.slice(2), 0);
  const conn = args.cdpUrl
    ? { serial: args.serial || "manual", pid: "manual", cdpUrl: args.cdpUrl }
    : ensureForward(args.serial);
  const driver = createRealDriver(conn, "paisou-06");
  const { steps, screenshots, logStep, snap } = createStepRecorder(driver, conn.serial, SHOT_DIR, args);

  let passed = false;
  try {
    // 1. 严格走真实「拍整页」选图（收藏夹第 photoIndex+1 张多题样图）+ 框选加号 + 提交识题
    await pickPhotoAndRecognize(driver, conn.serial, {
      mode: "拍整页",
      photoIndex,
      useFavorites: true,
      selectAllPlus: true,
      logStep,
      snap,
    });

    // 2. 必须在本次实时拍出的多题结果页上直接切换到第 2 题（不回退历史记录）
    const switched = await trySwitchToQuestion2(driver, logStep);
    // 切换第 2 题后 AI 需要实时生成解析（「正在准备答案...」），轮询等待内容渲染出来
    let finalState = await inspectCurrent(driver);
    if (switched) {
      for (let w = 0; w < 35; w++) {
        const hasContent =
          finalState.fullBody.includes("解题步骤") ||
          finalState.fullBody.includes("题目信息") ||
          finalState.fullBody.includes("参考答案") ||
          finalState.fullBody.includes("解析");
        const isLoading =
          finalState.fullBody.includes("正在准备答案") ||
          finalState.fullBody.includes("思考中");
        if (hasContent && !isLoading) break;
        await sleep(1000);
        finalState = await inspectCurrent(driver);
      }
    }
    await snap("切换到第2题后");

    passed = Boolean(
      switched &&
      (finalState.fullBody.includes("解题步骤") ||
        finalState.fullBody.includes("题目信息") ||
        finalState.fullBody.includes("参考答案") ||
        finalState.fullBody.includes("解析")),
    );
    logStep(
      "assert_question_2_shown",
      passed ? "ok" : "fail",
      `photoIndex=${photoIndex} | url=${finalState.url} | switched=${Boolean(switched)} | passed=${passed}`,
    );

    const report = {
      generated_at: new Date().toISOString(),
      case_id: "PAISOU_06_MULTI_PHOTO_SEARCH",
      photoIndex,
      passed,
      conn,
      screenshot_dir: SHOT_DIR,
      screenshots,
      steps,
    };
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
    console.error("[PAISOU_06_ERROR]", err?.message || err);
    process.exit(1);
  });
}
