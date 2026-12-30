#!/usr/bin/env node
/**
 * 全量 5 大业务模块（17 条用例）一键总回归入口：
 * - 每个业务模块启动前自动调用 `coldRestartApp()` 杀进程冷启动一次 App
 * - 依次执行：定制班 (3) → 培优课 (6) → 拍搜 (6) → 社区 (1) → 任务中心 (1)
 * - 按「批次 → 用例 → 截图」三层结构留档所有截图：
 *   `h5-hybrid-demo/output/full-run-<YYYYMMDD-HHMMSS>/<模块>__<用例名>/*.png`
 * - 输出机器可读 JSON (`full-suite-report.json`) 与可视化清单 (`SUMMARY.md`)。
 */
import fs from "node:fs";
import path from "node:path";

import { OUT_DIR, coldRestartApp, sleep } from "./common/device_helpers.mjs";

import { run as ai01 } from "./ai_class/01_customize_and_exit.mjs";
import { run as ai02 } from "./ai_class/02_join_and_early_exit.mjs";
import { run as ai03 } from "./ai_class/03_study_video_and_quiz.mjs";

import { run as py01 } from "./peiyou/01_zhongkao_round_and_note.mjs";
import { run as py02 } from "./peiyou/02_zhongkao_exam.mjs";
import { run as py03 } from "./peiyou/03_zhongkao_course_video_quiz.mjs";
import { run as py04 } from "./peiyou/04_zhongkao_ai_diagnosis.mjs";
import { run as py05 } from "./peiyou/05_zhongkao_new_type_practice.mjs";
import { run as py06 } from "./peiyou/06_primary_total_review.mjs";

import { run as ps01 } from "./paisou/01_personalized_recommendation.mjs";
import { run as ps02 } from "./paisou/02_similar_question_practice.mjs";
import { run as ps03 } from "./paisou/03_add_to_wrong_book.mjs";
import { run as ps04 } from "./paisou/04_yijie_save_card.mjs";
import { run as ps05 } from "./paisou/05_analogous_practice.mjs";
import { run as ps06 } from "./paisou/06_multi_photo_search.mjs";

import { run as cm01 } from "./community/01_post_like_comment_share.mjs";
import { run as tc01 } from "./task_center/01_daily_task_reward.mjs";

function formatStamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/**
 * 按「批次 → 用例 → 截图」结构，将单条用例目录中的全部截图完整归档到本批次对应的用例文件夹下。
 */
function archiveCaseScreenshots(moduleKey, caseName, shotDir, runDir) {
  if (!shotDir || !fs.existsSync(shotDir)) return { caseDir: "", files: [] };
  const files = fs
    .readdirSync(shotDir)
    .filter((f) => f.endsWith(".png"))
    .sort();
  if (!files.length) return { caseDir: "", files: [] };

  const caseDir = path.join(runDir, `${moduleKey}__${caseName}`);
  fs.mkdirSync(caseDir, { recursive: true });
  const copied = [];
  for (const f of files) {
    const destPath = path.join(caseDir, f);
    fs.copyFileSync(path.join(shotDir, f), destPath);
    copied.push(destPath);
  }
  return { caseDir, files: copied };
}

const DEFAULT_SHOT_DIRS = {
  "01_customize_and_exit": path.join(OUT_DIR, "ai-class-01-customize-screenshots"),
  "02_join_and_early_exit": path.join(OUT_DIR, "ai-class-02-join-exit-screenshots"),
  "03_study_video_and_quiz": path.join(OUT_DIR, "ai-class-03-study-flow-screenshots"),
  "01_zhongkao_round_and_note": path.join(OUT_DIR, "real-zhongkao-screenshots"),
  "02_zhongkao_exam": path.join(OUT_DIR, "real-zhongkao-exam-screenshots"),
  "03_zhongkao_course_video_quiz": path.join(OUT_DIR, "peiyou-03-zhongkao-course-screenshots"),
  "04_zhongkao_ai_diagnosis": path.join(OUT_DIR, "peiyou-04-zhongkao-ai-diagnosis-screenshots"),
  "05_zhongkao_new_type_practice": path.join(OUT_DIR, "peiyou-05-zhongkao-practice-screenshots"),
  "06_primary_total_review": path.join(OUT_DIR, "peiyou-06-primary-total-review-screenshots"),
  "01_personalized_recommendation": path.join(OUT_DIR, "paisou-01-personalized-rec-screenshots"),
  "02_similar_question_practice": path.join(OUT_DIR, "paisou-02-similar-practice-screenshots"),
  "03_add_to_wrong_book": path.join(OUT_DIR, "paisou-03-wrong-book-screenshots"),
  "04_yijie_save_card": path.join(OUT_DIR, "paisou-04-yijie-save-card-screenshots"),
  "05_analogous_practice": path.join(OUT_DIR, "paisou-05-analogous-screenshots"),
  "06_multi_photo_search": path.join(OUT_DIR, "paisou-06-multi-photo-search-screenshots"),
  "01_post_like_comment_share": path.join(OUT_DIR, "community-01-post-like-share-screenshots"),
  "01_daily_task_reward": path.join(OUT_DIR, "task-center-01-daily-reward-screenshots"),
};

const MODULES = [
  {
    key: "01_ai_class",
    label: "AI定制班",
    cases: [
      ["01_customize_and_exit", ai01],
      ["02_join_and_early_exit", ai02],
      ["03_study_video_and_quiz", ai03],
    ],
  },
  {
    key: "02_peiyou",
    label: "培优课",
    cases: [
      ["01_zhongkao_round_and_note", py01],
      ["02_zhongkao_exam", py02],
      ["03_zhongkao_course_video_quiz", py03],
      ["04_zhongkao_ai_diagnosis", py04],
      ["05_zhongkao_new_type_practice", py05],
      ["06_primary_total_review", py06],
    ],
  },
  {
    key: "03_paisou",
    label: "拍搜（AI拍题精学）",
    cases: [
      ["01_personalized_recommendation", ps01],
      ["02_similar_question_practice", ps02],
      ["03_add_to_wrong_book", ps03],
      ["04_yijie_save_card", ps04],
      ["05_analogous_practice", ps05],
      ["06_multi_photo_search", ps06],
    ],
  },
  {
    key: "04_community",
    label: "社区（研究员之家）",
    cases: [["01_post_like_comment_share", cm01]],
  },
  {
    key: "05_task_center",
    label: "任务中心",
    cases: [["01_daily_task_reward", tc01]],
  },
];

async function main() {
  const stamp = formatStamp();
  const runDir = path.join(OUT_DIR, `full-run-${stamp}`);
  fs.mkdirSync(runDir, { recursive: true });

  const startedAt = new Date().toISOString();
  const allResults = [];

  for (const mod of MODULES) {
    console.log(`\n############################################################`);
    console.log(`# 模块开始: ${mod.label} (${mod.key}) — 等待收尾后冷启动 App`);
    console.log(`############################################################`);
    await sleep(2000);
    try {
      await coldRestartApp();
      await sleep(1500);
    } catch (err) {
      console.error(`[MODULE_COLD_START_ERROR] ${mod.key}:`, err?.message || err);
    }

    for (const [caseName, fn] of mod.cases) {
      const t0 = Date.now();
      console.log(`\n========== [${mod.label}] 开始执行 ${caseName} ==========`);
      // 清零上条用例可能遗留的 process.exitCode，由总调度统一汇总决定
      process.exitCode = 0;
      try {
        const r = await fn();
        const durSec = Math.round((Date.now() - t0) / 1000);
        const archived = archiveCaseScreenshots(mod.key, caseName, r?.screenshot_dir || DEFAULT_SHOT_DIRS[caseName], runDir);
        allResults.push({
          module: mod.label,
          moduleKey: mod.key,
          name: caseName,
          passed: Boolean(r?.passed),
          skipped: Boolean(r?.skipped),
          durationSec: durSec,
          caseId: r?.case_id || caseName,
          screenshotDir: archived.caseDir,
          screenshotCount: archived.files.length,
        });
      } catch (err) {
        const durSec = Math.round((Date.now() - t0) / 1000);
        const archived = archiveCaseScreenshots(mod.key, caseName, DEFAULT_SHOT_DIRS[caseName], runDir);
        allResults.push({
          module: mod.label,
          moduleKey: mod.key,
          name: caseName,
          passed: false,
          skipped: false,
          durationSec: durSec,
          error: err?.message || String(err),
          screenshotDir: archived.caseDir,
          screenshotCount: archived.files.length,
        });
      }
      // 每条用例之间留 2.5 秒缓冲，确保动画、网络请求和 WebView 生命周期完全结束
      await sleep(2500);
    }
  }

  const passedCount = allResults.filter((r) => r.passed).length;
  const skippedCount = allResults.filter((r) => r.skipped).length;
  const failedCount = allResults.filter((r) => !r.passed).length;

  const summaryJson = {
    started_at: startedAt,
    finished_at: new Date().toISOString(),
    run_dir: runDir,
    totals: { total: allResults.length, passed: passedCount, skipped: skippedCount, failed: failedCount },
    results: allResults,
  };
  const reportPath = path.join(runDir, "full-suite-report.json");
  fs.writeFileSync(reportPath, JSON.stringify(summaryJson, null, 2));

  const mdLines = [
    `# 全量自动化回归报告 (${stamp})`,
    "",
    `- **总计**：${allResults.length} 条 | **通过**：${passedCount} 条（含条件跳过 ${skippedCount} 条） | **失败**：${failedCount} 条`,
    `- **批次留档目录**：\`${runDir}\`（结构：\`批次 → 模块__用例 → 截图\`）`,
    "",
    "| 模块 | 用例 | 结果 | 耗时 | 截图数 | 截图目录 | 备注 |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...allResults.map((r) => {
      const badge = r.passed ? (r.skipped ? "⏭️ SKIPPED(PASS)" : "✅ PASSED") : "❌ FAILED";
      const dirName = r.screenshotDir ? `\`${path.basename(r.screenshotDir)}/\`` : "-";
      const note = r.error ? r.error.slice(0, 80) : r.skipped ? "条件未触发跳过" : r.passed ? "正常通过" : "断言未通过";
      return `| ${r.module} | \`${r.name}\` | ${badge} | ${r.durationSec}s | ${r.screenshotCount} | ${dirName} | ${note} |`;
    }),
    "",
  ];
  const mdPath = path.join(runDir, "SUMMARY.md");
  fs.writeFileSync(mdPath, mdLines.join("\n"));

  console.log("\n==================== 全量回归汇总 ====================");
  console.log(`总计: ${allResults.length} | 通过: ${passedCount} (跳过: ${skippedCount}) | 失败: ${failedCount}`);
  console.log(`批次目录 (批次->用例->截图): ${runDir}`);
  console.log(`Markdown: ${mdPath}`);
  process.exitCode = failedCount > 0 ? 1 : 0;
}

main().catch((err) => {
  console.error("[FULL_RUN_ERROR]", err?.message || err);
  process.exit(1);
});
