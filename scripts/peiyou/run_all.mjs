#!/usr/bin/env node
/**
 * 培优课 全部 6 条用例一键串联执行入口（新中考培优 01-05 + 小学总复习培优 06）。
 */
import fs from "node:fs";
import path from "node:path";

import { OUT_DIR, coldRestartApp } from "../common/device_helpers.mjs";
import { run as run01 } from "./01_zhongkao_round_and_note.mjs";
import { run as run02 } from "./02_zhongkao_exam.mjs";
import { run as run03 } from "./03_zhongkao_course_video_quiz.mjs";
import { run as run04 } from "./04_zhongkao_ai_diagnosis.mjs";
import { run as run05 } from "./05_zhongkao_new_type_practice.mjs";
import { run as run06 } from "./06_primary_total_review.mjs";

async function main() {
  await coldRestartApp();
  const results = [];
  for (const [name, fn] of [
    ["01_zhongkao_round_and_note", run01],
    ["02_zhongkao_exam", run02],
    ["03_zhongkao_course_video_quiz", run03],
    ["04_zhongkao_ai_diagnosis", run04],
    ["05_zhongkao_new_type_practice", run05],
    ["06_primary_total_review", run06],
  ]) {
    console.log(`\n========== 开始执行 ${name} ==========`);
    try {
      const r = await fn();
      results.push({ name, passed: Boolean(r?.passed), report: r?.case_id, screenshot_dir: r?.screenshot_dir });
    } catch (err) {
      results.push({ name, passed: false, error: err?.message || String(err) });
    }
  }
  const summaryPath = path.join(OUT_DIR, "peiyou-suite-report.json");
  fs.writeFileSync(summaryPath, JSON.stringify({ generated_at: new Date().toISOString(), results }, null, 2));
  console.log("\n========== 培优课套件汇总 ==========");
  console.log(JSON.stringify(results, null, 2));
  console.log(`汇总报告: ${summaryPath}`);
  if (results.some((r) => !r.passed)) process.exitCode = 1;
}

main();
