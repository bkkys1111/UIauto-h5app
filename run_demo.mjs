#!/usr/bin/env node
/**
 * 三端混合 H5 自动化 Demo 入口（零外部依赖，直接使用 Node 24 原生 WebSocket/fetch + 本地 Chrome CDP）。
 *
 * 用法：
 *   node h5-hybrid-demo/run_demo.mjs                  # 启动本地模拟 H5 + Chrome，完整跑通 4 组场景
 *   node h5-hybrid-demo/run_demo.mjs --inspect-only   # 只抓实时 DOM 语义摘要（演示无需前端源码）
 *   node h5-hybrid-demo/run_demo.mjs --cdp-url=http://127.0.0.1:9222 --inspect-only
 *                                                     # 直连已有 Chrome 或 adb forward 过来的安卓 WebView
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

import { CdpClient, discoverTarget } from "./engine/cdp_client.mjs";
import { formatDomSummary, inspectRuntimeDom } from "./engine/dom_inspector.mjs";
import { LocatorCache } from "./engine/ai_fallback.mjs";
import { runCase } from "./engine/runner.mjs";
import { CdpDomDriver } from "./drivers/cdp_dom_driver.mjs";
import { VisualStubDriver } from "./drivers/visual_stub_driver.mjs";

const DEMO_DIR = path.dirname(fileURLToPath(import.meta.url));
const MOCK_HTML = path.join(DEMO_DIR, "mock_h5_app", "index.html");
const CASE_PATH = path.join(DEMO_DIR, "cases", "practice_p0.json");
const OUT_DIR = path.join(DEMO_DIR, "output");
const CACHE_PATH = path.join(OUT_DIR, "locator-cache.json");
const REPORT_PATH = path.join(OUT_DIR, "demo-report.json");
const CHROME_BIN = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

function parseArgs(argv) {
  const args = { inspectOnly: false, cdpUrl: "" };
  for (const raw of argv) {
    if (raw === "--inspect-only") args.inspectOnly = true;
    else if (raw.startsWith("--cdp-url=")) args.cdpUrl = raw.slice("--cdp-url=".length);
  }
  return args;
}

function startStaticServer() {
  const html = fs.readFileSync(MOCK_HTML, "utf8");
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(html);
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function launchChrome() {
  if (!fs.existsSync(CHROME_BIN)) {
    throw new Error(`未找到本地 Chrome: ${CHROME_BIN}`);
  }
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "h5-hybrid-demo-chrome-"));
  const proc = spawn(
    CHROME_BIN,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-networking",
      "--remote-debugging-port=0",
      `--user-data-dir=${userDataDir}`,
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "pipe"] }
  );

  const cdpUrl = await new Promise((resolve, reject) => {
    let stderrBuf = "";
    const timer = setTimeout(() => reject(new Error(`Chrome 启动超时\n${stderrBuf}`)), 12_000);
    proc.stderr.on("data", (chunk) => {
      stderrBuf += chunk.toString("utf8");
      const m = stderrBuf.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:(\d+)\/[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        resolve(`http://127.0.0.1:${m[2]}`);
      }
    });
    proc.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Chrome 提前退出 (code=${code})\n${stderrBuf}`));
    });
  });

  const cleanup = async () => {
    if (!proc.killed && proc.exitCode === null) {
      proc.kill("SIGTERM");
      await new Promise((r) => {
        const t = setTimeout(() => {
          try { proc.kill("SIGKILL"); } catch {}
          r();
        }, 2000);
        proc.once("exit", () => {
          clearTimeout(t);
          r();
        });
      });
    }
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  };

  return { cdpUrl, cleanup };
}

function printScenario(r) {
  const icon = r.status === "passed" ? "PASS" : r.status === "environment_blocked" ? "BLOCKED" : "FAIL";
  console.log(`\n[${icon}] ${r.scenario} | driver=${r.driver} | ${r.duration_ms}ms | ai_calls=${r.ai_calls} | cache_hits=${r.cache_hits}`);
  if (r.popup_interventions.length) {
    for (const p of r.popup_interventions) {
      console.log(`  [PopupGuard] before ${p.before_step}: ${p.action} - ${p.reason}`);
    }
  }
  for (const s of r.steps) {
    console.log(`  - ${s.id} (${s.action}) [${s.mode || s.status}] ${s.duration_ms}ms ${s.detail}`);
  }
  if (r.error) console.log(`  ! error: ${r.error}`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const testCase = JSON.parse(fs.readFileSync(CASE_PATH, "utf8"));
  fs.mkdirSync(OUT_DIR, { recursive: true });

  let serverInfo = null;
  let chrome = null;
  let cdp = null;

  try {
    let targetCdpUrl = args.cdpUrl;
    if (!targetCdpUrl) {
      serverInfo = await startStaticServer();
      chrome = await launchChrome();
      targetCdpUrl = chrome.cdpUrl;
    }

    const target = await discoverTarget(targetCdpUrl);
    cdp = new CdpClient(target.webSocketDebuggerUrl);
    await cdp.connect();

    if (args.inspectOnly) {
      if (serverInfo) {
        await cdp.setViewport(390, 844, true);
        await cdp.navigate(`${serverInfo.url}/?variant=mutated&popup=none`);
      }
      const snapshot = await inspectRuntimeDom(cdp);
      console.log("=== 运行时 DOM 语义摘要（无需前端源代码）===");
      console.log(formatDomSummary(snapshot));
      return;
    }

    const cache = new LocatorCache(CACHE_PATH);
    cache.clear();

    const reports = [];

    // 场景 1：标准 H5 页面（含护眼弹窗 + 横屏切换 + 公式键盘），纯 DOM 快路径（0 次 AI 调用）
    reports.push(
      await runCase(
        new CdpDomDriver(cdp, { cache, cacheScope: "standard" }),
        testCase,
        {
          scenarioName: "1_fast_path_dom",
          url: `${serverInfo.url}/?variant=standard&popup=eye-care`,
          screenshotDir: OUT_DIR,
        }
      )
    );

    // 场景 2a：前端改版（移除 data-testid，文案改为「确认交卷」）→ 首跑触发 AI 兜底并回写自愈缓存
    reports.push(
      await runCase(
        new CdpDomDriver(cdp, { cache, cacheScope: "mutated" }),
        testCase,
        {
          scenarioName: "2a_dom_mutated_ai_heal",
          url: `${serverInfo.url}/?variant=mutated&popup=eye-care`,
          screenshotDir: OUT_DIR,
        }
      )
    );

    // 场景 2b：同一改版页面复跑 → 直接命中自愈缓存（0 次 AI 调用）
    reports.push(
      await runCase(
        new CdpDomDriver(cdp, { cache, cacheScope: "mutated" }),
        testCase,
        {
          scenarioName: "2b_dom_mutated_cache_hit",
          url: `${serverInfo.url}/?variant=mutated&popup=eye-care`,
          screenshotDir: OUT_DIR,
        }
      )
    );

    // 场景 3：无 DOM 端（iOS App Store 正式包 / 鸿蒙 HarmonyOS Next）复用完全同一份用例
    reports.push(
      await runCase(
        new VisualStubDriver("ios-release / harmony-next"),
        testCase,
        {
          scenarioName: "3_visual_fallback_ios_harmony",
          url: `${serverInfo.url}/?variant=standard&popup=eye-care`,
        }
      )
    );

    const summary = {
      generated_at: new Date().toISOString(),
      chrome_cdp: targetCdpUrl,
      case_id: testCase.case_id,
      all_passed: reports.every((r) => r.status === "passed"),
      scenarios: reports,
    };
    fs.writeFileSync(REPORT_PATH, JSON.stringify(summary, null, 2));

    console.log("=== 三端混合 H5 自动化 Demo 运行报告 ===");
    for (const r of reports) printScenario(r);
    console.log(`\n报告已写入: ${REPORT_PATH}`);
    console.log(`自愈缓存: ${CACHE_PATH}`);

    if (!summary.all_passed) {
      process.exitCode = 1;
    }
  } finally {
    if (cdp) cdp.close();
    if (chrome) await chrome.cleanup();
    if (serverInfo) serverInfo.server.close();
  }
}

main().catch((err) => {
  console.error("[DEMO_ERROR]", err?.message || err);
  process.exit(1);
});
