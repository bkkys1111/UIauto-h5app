#!/usr/bin/env node
/**
 * 兼容旧入口：转发至 scripts/ai_class/01_customize_and_exit.mjs
 */
import { run } from "./scripts/ai_class/01_customize_and_exit.mjs";

run().catch((err) => {
  console.error("[AI_CLASS_ERROR]", err?.message || err);
  process.exit(1);
});
