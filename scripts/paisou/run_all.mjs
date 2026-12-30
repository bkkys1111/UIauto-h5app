#!/usr/bin/env node
/**
 * AI拍题精学（拍搜）全部 6 条独立原子用例串联执行入口。
 *
 * 规则：除 05（举一反三，按题目条件触发，未触发自动跳过）外，
 * 其余 01/02/03/04/06 入口缺失或功能异常均判为失败。
 */
import fs from "node:fs";
import path from "node:path";

import { OUT_DIR, coldRestartApp } from "../common/device_helpers.mjs";
import { run as run01 } from "./01_personalized_recommendation.mjs";
import { run as run02 } from "./02_similar_question_practice.mjs";
import { run as run03 } from "./03_add_to_wrong_book.mjs";
import { run as run04 } from "./04_yijie_save_card.mjs";
import { run as run05 } from "./05_analogous_practice.mjs";
import { run as run06 } from "./06_multi_photo_search.mjs";

async function main() {
  await coldRestartApp();
  const results = [];
  for (const [name, fn] of [
    ["01_personalized_recommendation", run01],
    ["02_similar_question_practice", run02],
    ["03_add_to_wrong_book", run03],
    ["04_yijie_save_card", run04],
    ["05_analogous_practice", run05],
    ["06_multi_photo_search", run06],
  ]) {
    console.log(`\n========== 开始执行 ${name} ==========`);
    try {
      const r = await fn();
      results.push({
        name,
        passed: Boolean(r?.passed),
        skipped: Boolean(r?.skipped),
        report: r?.case_id,
        screenshot_dir: r?.screenshot_dir,
      });
    } catch (err) {
      results.push({ name, passed: false, error: err?.message || String(err) });
    }
  }
  const summaryPath = path.join(OUT_DIR, "paisou-suite-report.json");
  fs.writeFileSync(summaryPath, JSON.stringify({ generated_at: new Date().toISOString(), results }, null, 2));
  console.log("\n========== 拍搜套件汇总 ==========");
  console.log(JSON.stringify(results, null, 2));
  console.log(`汇总报告: ${summaryPath}`);
  if (results.some((r) => !r.passed)) process.exitCode = 1;
}

main();
