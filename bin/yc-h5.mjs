#!/usr/bin/env node
/**
 * yc-h5 — 洋葱学园 Android H5 混合自动化 CLI（零第三方依赖）
 *
 * 子命令：
 *   yc-h5 list [--module <name>] [--json]             列出全部模块与 17 条核心用例
 *   yc-h5 doctor [--serial <id>] [--json]             诊断 ADB 设备、App 进程与 WebView CDP 状态
 *   yc-h5 restart [--serial <id>] [--json]            冷启动目标 App 并建立 CDP 端口转发
 *   yc-h5 debug-gear [--serial <id>] [--json]         自动开启「WEB 调试齿轮」后门并重启 App
 *   yc-h5 run [targets...] [options]                  执行全套 / 指定模块 / 指定单条或多条用例并归档截图
 *   yc-h5 runs [--limit <n>] [--json]                 查看历史执行批次与通过率汇总
 *
 * 退出码约定：
 *   0 = 成功（所有执行用例均通过）
 *   1 = 有测试用例执行失败
 *   2 = 参数错误 / 未知目标 / 环境或设备检测异常
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { OUT_DIR, PKG, adb, coldRestartApp, ensureForward, getNativeScreenSize, sleep } from "../scripts/common/device_helpers.mjs";
import { ensureWebDebugGear } from "../scripts/common/quiz_helpers.mjs";
import { MODULES, findModule, resolveTargets } from "../scripts/registry.mjs";

const CLI_VERSION = "1.0.0";

function formatStamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function parseArgs(argv) {
  const flags = {
    json: false,
    help: false,
    version: false,
    serial: "",
    cdpUrl: "",
    module: "",
    outDir: "",
    noColdStart: false,
    noShots: false,
    limit: 10,
  };
  const positional = [];

  for (let i = 0; i < argv.length; i++) {
    const raw = argv[i];
    if (raw === "--json") flags.json = true;
    else if (raw === "--help" || raw === "-h") flags.help = true;
    else if (raw === "--version" || raw === "-v") flags.version = true;
    else if (raw === "--no-cold-start") flags.noColdStart = true;
    else if (raw === "--no-shots" || raw === "--no-screenshots") flags.noShots = true;
    else if (raw === "--serial" && argv[i + 1]) flags.serial = argv[++i];
    else if (raw.startsWith("--serial=")) flags.serial = raw.slice("--serial=".length);
    else if (raw === "--cdp-url" && argv[i + 1]) flags.cdpUrl = argv[++i];
    else if (raw.startsWith("--cdp-url=")) flags.cdpUrl = raw.slice("--cdp-url=".length);
    else if ((raw === "--module" || raw === "-m") && argv[i + 1]) flags.module = argv[++i];
    else if (raw.startsWith("--module=")) flags.module = raw.slice("--module=".length);
    else if ((raw === "--out-dir" || raw === "-o") && argv[i + 1]) flags.outDir = argv[++i];
    else if (raw.startsWith("--out-dir=")) flags.outDir = raw.slice("--out-dir=".length);
    else if (raw === "--limit" && argv[i + 1]) flags.limit = Math.max(1, Number(argv[++i]) || 10);
    else if (raw.startsWith("--limit=")) flags.limit = Math.max(1, Number(raw.slice("--limit=".length)) || 10);
    else if (raw.startsWith("-")) {
      throw new Error(`未知参数 "${raw}"，请运行 \`yc-h5 --help\` 查看帮助`);
    } else {
      positional.push(raw);
    }
  }
  return { command: positional[0] || "help", targets: positional.slice(1), flags };
}

function printHelp() {
  console.log(`yc-h5 v${CLI_VERSION} — 洋葱学园 Android H5 混合自动化测试 CLI

用法:
  yc-h5 <command> [targets...] [options]

子命令:
  list                          列出所有业务模块与 17 条核心用例
  doctor                        检查 ADB 设备、App 进程与 WebView CDP 连通性
  restart                       冷启动目标 App 并建立 CDP 端口转发
  debug-gear                    自动开启 App 内「WEB 调试齿轮」并重启 App
  run [targets...]              执行用例并按「批次 → 模块__用例 → 截图」归档报告
                                targets 可省略（默认 all），支持模块名、模块/序号或用例名
  runs                          查看最近的历史批次执行记录与报告路径

常用选项:
  --serial <id>                 指定 Android 设备序列号（默认取第一台在线设备）
  --cdp-url <url>               手动指定 CDP 地址（默认自动 adb forward 到 127.0.0.1:9222）
  --module, -m <name>           仅用于 list：按模块过滤
  --no-cold-start               仅用于 run：跳过每个模块启动前的冷启动 App
  --no-shots                    仅用于 run：不保存步骤截图
  --out-dir, -o <path>          仅用于 run：指定本批次归档目录
  --limit <n>                   仅用于 runs：最多展示条数（默认 10）
  --json                        输出机器可读 JSON 到 stdout（过程日志自动转 stderr）
  -h, --help                    显示此帮助信息
  -v, --version                 显示版本号

示例:
  yc-h5 doctor
  yc-h5 list --module peiyou
  yc-h5 run                                    # 跑全套 5 模块 17 条
  yc-h5 run peiyou paisou                      # 只跑培优课 + 拍搜两个模块
  yc-h5 run peiyou/02 paisou/06 community/01   # 只跑指定的 3 条用例
  yc-h5 run peiyou/05 --no-cold-start --json   # 跳过冷启动并以 JSON 输出汇总
  yc-h5 debug-gear                             # 自动开启 WEB 调试齿轮
  yc-h5 runs --limit 5                         # 查看最近 5 次回归批次`);
}

function cmdList(flags) {
  let mods = MODULES;
  if (flags.module) {
    const hit = findModule(flags.module);
    if (!hit) {
      throw new Error(`未找到模块 "${flags.module}"，可用模块: ${MODULES.map((m) => m.key).join(", ")}`);
    }
    mods = [hit];
  }

  const payload = {
    version: CLI_VERSION,
    module_count: mods.length,
    case_count: mods.reduce((sum, m) => sum + m.cases.length, 0),
    modules: mods.map((m) => ({
      key: m.key,
      order_key: m.orderKey,
      label: m.label,
      aliases: m.aliases,
      cases: m.cases.map((c) => ({
        id: `${m.key}/${c.num}`,
        name: c.name,
        title: c.title,
        script: c.script,
      })),
    })),
  };

  if (flags.json) {
    console.log(JSON.stringify(payload, null, 2));
    return 0;
  }

  console.log(`共 ${payload.module_count} 个模块，${payload.case_count} 条用例：\n`);
  for (const m of payload.modules) {
    console.log(`[${m.key}] ${m.label} (${m.cases.length} 条)`);
    for (const c of m.cases) {
      console.log(`  - ${c.id.padEnd(16)} ${c.name.padEnd(32)} ${c.title}`);
    }
    console.log("");
  }
  return 0;
}

async function cmdDoctor(flags) {
  const result = {
    ok: false,
    package: PKG,
    adb_available: false,
    devices: [],
    selected_serial: "",
    screen_size: null,
    app_pid: "",
    cdp_url: "",
    cdp_pages: [],
    errors: [],
  };

  try {
    const raw = adb(["devices", "-l"]);
    result.adb_available = true;
    const lines = raw.split("\n").slice(1).filter((l) => l.trim());
    for (const line of lines) {
      const parts = line.trim().split(/\s+/);
      result.devices.push({ serial: parts[0], state: parts[1] || "unknown", detail: parts.slice(2).join(" ") });
    }
  } catch (err) {
    result.errors.push(`ADB 不可用: ${err?.message || err}`);
  }

  const online = result.devices.filter((d) => d.state === "device");
  const serial = flags.serial || online[0]?.serial || "";
  result.selected_serial = serial;

  if (!serial) {
    result.errors.push("未检测到在线 Android 设备（状态为 device），请检查数据线与 USB 调试授权");
  } else {
    try {
      result.screen_size = getNativeScreenSize(serial);
    } catch {}
    try {
      result.app_pid = adb(["shell", "pidof", PKG], serial).split(/\s+/)[0] || "";
    } catch {
      result.app_pid = "";
    }

    if (!result.app_pid) {
      result.errors.push(`目标 App (${PKG}) 当前未运行，可先执行 \`yc-h5 restart\``);
    } else {
      try {
        adb(["forward", "tcp:9222", `localabstract:webview_devtools_remote_${result.app_pid}`], serial);
        result.cdp_url = "http://127.0.0.1:9222";
        const resp = await fetch(`${result.cdp_url}/json`, { signal: AbortSignal.timeout(4000) });
        if (resp.ok) {
          const pages = await resp.json();
          result.cdp_pages = (Array.isArray(pages) ? pages : [])
            .filter((p) => p.type === "page")
            .map((p) => ({ title: p.title || "", url: p.url || "" }));
        } else {
          result.errors.push(`CDP HTTP 返回异常状态: ${resp.status}`);
        }
      } catch (err) {
        result.errors.push(`WebView CDP 连接失败: ${err?.message || err}`);
      }
    }
  }

  result.ok = result.errors.length === 0 && result.cdp_pages.length > 0;

  if (flags.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`ADB 可用: ${result.adb_available ? "是" : "否"}`);
    console.log(`在线设备: ${online.length ? online.map((d) => `${d.serial} (${d.detail})`).join("; ") : "无"}`);
    if (result.selected_serial) {
      console.log(`当前设备: ${result.selected_serial}${result.screen_size ? ` (${result.screen_size.w}x${result.screen_size.h})` : ""}`);
      console.log(`App PID: ${result.app_pid || "未运行"} (${PKG})`);
      console.log(`CDP 页面: ${result.cdp_pages.length} 个${result.cdp_pages[0]?.url ? ` | 当前: ${result.cdp_pages[0].url}` : ""}`);
    }
    if (result.errors.length) {
      console.log("\n诊断告警:");
      for (const e of result.errors) console.log(`  - ${e}`);
    } else {
      console.log("\n✅ 环境与 WebView CDP 就绪，可直接运行 `yc-h5 run`。");
    }
  }
  return result.ok ? 0 : 2;
}

async function cmdRestart(flags) {
  const origLog = console.log;
  if (flags.json) console.log = (...a) => console.error(...a);
  try {
    const conn = await coldRestartApp(flags.serial);
    if (flags.json) {
      origLog(JSON.stringify({ ok: true, ...conn }, null, 2));
    } else {
      origLog(`✅ 冷启动完成: serial=${conn.serial} | pid=${conn.pid} | cdp=${conn.cdpUrl}`);
    }
    return 0;
  } finally {
    console.log = origLog;
  }
}

async function cmdDebugGear(flags) {
  const origLog = console.log;
  if (flags.json) console.log = (...a) => console.error(...a);
  try {
    const serial = flags.serial || ensureForward().serial;
    const res = await ensureWebDebugGear(serial);
    if (flags.json) {
      origLog(JSON.stringify({ ok: true, serial, ...res }, null, 2));
    } else {
      origLog(`✅ WEB 调试齿轮已就绪: ${JSON.stringify(res)}`);
    }
    return 0;
  } finally {
    console.log = origLog;
  }
}

function archiveCaseScreenshots(orderKey, caseName, shotDir, runDir) {
  if (!shotDir || !fs.existsSync(shotDir)) return { caseDir: "", files: [] };
  const files = fs
    .readdirSync(shotDir)
    .filter((f) => f.endsWith(".png"))
    .sort();
  if (!files.length) return { caseDir: "", files: [] };

  const caseDir = path.join(runDir, `${orderKey}__${caseName}`);
  fs.mkdirSync(caseDir, { recursive: true });
  const copied = [];
  for (const f of files) {
    const destPath = path.join(caseDir, f);
    fs.copyFileSync(path.join(shotDir, f), destPath);
    copied.push(destPath);
  }
  return { caseDir, files: copied };
}

async function cmdRun(targets, flags) {
  const plan = resolveTargets(targets);
  if (!plan.length) {
    throw new Error("未选中任何用例，请运行 `yc-h5 list` 查看可用目标");
  }

  // 当 --json 开启时，将过程日志导向 stderr，保持 stdout 纯净 JSON
  const origLog = console.log;
  if (flags.json) {
    console.log = (...a) => console.error(...a);
  }

  // 透传通用运行参数给现有用例脚本的 parseCommonArgs(process.argv.slice(2))
  const origArgv = process.argv;
  const forwardedArgs = [];
  if (flags.serial) forwardedArgs.push(`--serial=${flags.serial}`);
  if (flags.cdpUrl) forwardedArgs.push(`--cdp-url=${flags.cdpUrl}`);
  if (flags.noShots) forwardedArgs.push("--no-shots");
  process.argv = [origArgv[0], origArgv[1], ...forwardedArgs];

  const stamp = formatStamp();
  const isFull = targets.length === 0 || targets.some((t) => t.toLowerCase() === "all");
  const runDir = flags.outDir
    ? path.resolve(flags.outDir)
    : path.join(OUT_DIR, `${isFull ? "full-run" : "run"}-${stamp}`);
  fs.mkdirSync(runDir, { recursive: true });

  const startedAt = new Date().toISOString();
  const allResults = [];

  try {
    for (const group of plan) {
      const mod = group.module;
      console.log(`\n############################################################`);
      console.log(`# 模块开始: ${mod.label} (${mod.key}) — 共 ${group.cases.length} 条`);
      console.log(`############################################################`);

      if (!flags.noColdStart && !flags.cdpUrl) {
        await sleep(1500);
        try {
          await coldRestartApp(flags.serial);
          await sleep(1500);
        } catch (err) {
          console.error(`[MODULE_COLD_START_ERROR] ${mod.key}:`, err?.message || err);
        }
      }

      for (const c of group.cases) {
        const t0 = Date.now();
        console.log(`\n========== [${mod.label}] 开始执行 ${c.name} ==========`);
        process.exitCode = 0;
        try {
          const modExports = await import(pathToFileURL(c.script).href);
          const r = await modExports.run();
          const durSec = Math.round((Date.now() - t0) / 1000);
          const archived = archiveCaseScreenshots(mod.orderKey, c.name, r?.screenshot_dir || c.shotDir, runDir);
          allResults.push({
            module: mod.label,
            moduleKey: mod.key,
            orderKey: mod.orderKey,
            id: `${mod.key}/${c.num}`,
            name: c.name,
            title: c.title,
            passed: Boolean(r?.passed),
            skipped: Boolean(r?.skipped),
            durationSec: durSec,
            caseId: r?.case_id || c.name,
            screenshotDir: archived.caseDir,
            screenshotCount: archived.files.length,
          });
        } catch (err) {
          const durSec = Math.round((Date.now() - t0) / 1000);
          const archived = archiveCaseScreenshots(mod.orderKey, c.name, c.shotDir, runDir);
          allResults.push({
            module: mod.label,
            moduleKey: mod.key,
            orderKey: mod.orderKey,
            id: `${mod.key}/${c.num}`,
            name: c.name,
            title: c.title,
            passed: false,
            skipped: false,
            durationSec: durSec,
            error: err?.message || String(err),
            screenshotDir: archived.caseDir,
            screenshotCount: archived.files.length,
          });
        }
        await sleep(2500);
      }
    }

    const passedCount = allResults.filter((r) => r.passed).length;
    const skippedCount = allResults.filter((r) => r.skipped).length;
    const failedCount = allResults.filter((r) => !r.passed).length;

    const summaryJson = {
      cli_version: CLI_VERSION,
      targets: targets.length ? targets : ["all"],
      started_at: startedAt,
      finished_at: new Date().toISOString(),
      run_dir: runDir,
      totals: { total: allResults.length, passed: passedCount, skipped: skippedCount, failed: failedCount },
      results: allResults,
    };

    const reportPath = path.join(runDir, "full-suite-report.json");
    fs.writeFileSync(reportPath, JSON.stringify(summaryJson, null, 2));

    const mdLines = [
      `# 自动化回归报告 (${stamp})`,
      "",
      `- **执行目标**：\`${(targets.length ? targets : ["all"]).join(" ")}\``,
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

    if (flags.json) {
      origLog(JSON.stringify({ ...summaryJson, report_path: reportPath, summary_md: mdPath }, null, 2));
    } else {
      origLog("\n==================== 回归汇总 ====================");
      origLog(`总计: ${allResults.length} | 通过: ${passedCount} (跳过: ${skippedCount}) | 失败: ${failedCount}`);
      origLog(`批次目录 (批次->用例->截图): ${runDir}`);
      origLog(`Markdown: ${mdPath}`);
    }
    return failedCount > 0 ? 1 : 0;
  } finally {
    process.argv = origArgv;
    console.log = origLog;
  }
}

function cmdRuns(flags) {
  if (!fs.existsSync(OUT_DIR)) {
    if (flags.json) console.log(JSON.stringify({ runs: [] }, null, 2));
    else console.log("暂无历史执行批次。");
    return 0;
  }

  const dirs = fs
    .readdirSync(OUT_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory() && (d.name.startsWith("full-run-") || d.name.startsWith("run-")))
    .map((d) => d.name)
    .sort()
    .reverse()
    .slice(0, flags.limit);

  const runs = dirs.map((name) => {
    const dir = path.join(OUT_DIR, name);
    const jsonPath = path.join(dir, "full-suite-report.json");
    const mdPath = path.join(dir, "SUMMARY.md");
    let totals = null;
    let startedAt = "";
    let finishedAt = "";
    if (fs.existsSync(jsonPath)) {
      try {
        const data = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
        totals = data.totals || null;
        startedAt = data.started_at || "";
        finishedAt = data.finished_at || "";
      } catch {}
    }
    return {
      batch: name,
      dir,
      started_at: startedAt,
      finished_at: finishedAt,
      totals,
      summary_md: fs.existsSync(mdPath) ? mdPath : "",
    };
  });

  if (flags.json) {
    console.log(JSON.stringify({ runs }, null, 2));
    return 0;
  }

  if (!runs.length) {
    console.log("暂无历史执行批次。");
    return 0;
  }

  console.log(`最近 ${runs.length} 次回归批次：\n`);
  for (const r of runs) {
    const stat = r.totals
      ? `${r.totals.passed}/${r.totals.total} 通过 (跳过:${r.totals.skipped}, 失败:${r.totals.failed})`
      : "无汇总 JSON";
    console.log(`- ${r.batch.padEnd(28)} ${stat}`);
    if (r.summary_md) console.log(`    报告: ${r.summary_md}`);
  }
  return 0;
}

async function main() {
  let parsed;
  try {
    parsed = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`[CLI_ARG_ERROR] ${err?.message || err}`);
    process.exit(2);
  }

  const { command, targets, flags } = parsed;
  if (flags.version) {
    console.log(CLI_VERSION);
    process.exit(0);
  }
  if (flags.help || command === "help") {
    printHelp();
    process.exit(0);
  }

  try {
    let code = 0;
    if (command === "list" || command === "ls") {
      code = cmdList(flags);
    } else if (command === "doctor" || command === "check") {
      code = await cmdDoctor(flags);
    } else if (command === "restart") {
      code = await cmdRestart(flags);
    } else if (command === "debug-gear") {
      code = await cmdDebugGear(flags);
    } else if (command === "run") {
      code = await cmdRun(targets, flags);
    } else if (command === "runs" || command === "history") {
      code = cmdRuns(flags);
    } else {
      throw new Error(`未知子命令 "${command}"，请运行 \`yc-h5 --help\` 查看用法`);
    }
    process.exit(code);
  } catch (err) {
    if (flags.json) {
      console.log(JSON.stringify({ ok: false, error: err?.message || String(err) }, null, 2));
    } else {
      console.error(`[YC_H5_ERROR] ${err?.message || err}`);
    }
    process.exit(2);
  }
}

main();
