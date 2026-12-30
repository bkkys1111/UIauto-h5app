#!/usr/bin/env node
/**
 * 社区（研究员之家）套件串联执行入口（启动前自动冷启动一次 App）。
 */
import fs from "node:fs";
import path from "node:path";

import { OUT_DIR, coldRestartApp } from "../common/device_helpers.mjs";
import { run as run01 } from "./01_post_like_comment_share.mjs";

async function main() {
  await coldRestartApp();
  const results = [];
  for (const [name, fn] of [["01_post_like_comment_share", run01]]) {
    console.log(`\n========== 开始执行 ${name} ==========`);
    try {
      const r = await fn();
      results.push({ name, passed: Boolean(r?.passed), report: r?.case_id, screenshot_dir: r?.screenshot_dir });
    } catch (err) {
      results.push({ name, passed: false, error: err?.message || String(err) });
    }
  }
  const summaryPath = path.join(OUT_DIR, "community-suite-report.json");
  fs.writeFileSync(summaryPath, JSON.stringify({ generated_at: new Date().toISOString(), results }, null, 2));
  console.log("\n========== 社区套件汇总 ==========");
  console.log(JSON.stringify(results, null, 2));
  console.log(`汇总报告: ${summaryPath}`);
  if (results.some((r) => !r.passed)) process.exitCode = 1;
}

main();
