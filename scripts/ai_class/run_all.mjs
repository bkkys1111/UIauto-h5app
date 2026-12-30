#!/usr/bin/env node
/**
 * AI定制班 全部 3 条用例一键串联执行入口。
 */
import fs from "node:fs";
import path from "node:path";

import { OUT_DIR, coldRestartApp } from "../common/device_helpers.mjs";
import { run as run01 } from "./01_customize_and_exit.mjs";
import { run as run02 } from "./02_join_and_early_exit.mjs";
import { run as run03 } from "./03_study_video_and_quiz.mjs";

async function main() {
  await coldRestartApp();
  const results = [];
  for (const [name, fn] of [
    ["01_customize_and_exit", run01],
    ["02_join_and_early_exit", run02],
    ["03_study_video_and_quiz", run03],
  ]) {
    console.log(`\n========== 开始执行 ${name} ==========`);
    try {
      const r = await fn();
      results.push({ name, passed: Boolean(r?.passed), report: r?.case_id, screenshot_dir: r?.screenshot_dir });
    } catch (err) {
      results.push({ name, passed: false, error: err?.message || String(err) });
    }
  }
  const summaryPath = path.join(OUT_DIR, "ai-class-suite-report.json");
  fs.writeFileSync(summaryPath, JSON.stringify({ generated_at: new Date().toISOString(), results }, null, 2));
  console.log("\n========== AI定制班套件汇总 ==========");
  console.log(JSON.stringify(results, null, 2));
  console.log(`汇总报告: ${summaryPath}`);
  if (results.some((r) => !r.passed)) process.exitCode = 1;
}

main();
