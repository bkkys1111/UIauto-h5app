#!/usr/bin/env node
/**
 * AI定制班 用例 02：加入AI定制班后提前退出并恢复可加入状态
 * 对应：自动化测试用例/学习B-核心用例online测试用例_安卓.md 第 2 条
 *
 * 流程：进入「定制班」→「全部班课」→ 滚动到「所有班课」→ 进入第一个班级
 * → 点「加入」（若有「确认替换」则点「确认替换」）→ 连续「下一步」至每周学习安排页
 * → 依次选择周一~周日 → 点右下方确认按钮 → 点「调整班课」→「提前退出班课」→「确认退出」
 * → 断言：班课详情页恢复显示「加入」按钮。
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
} from "../common/device_helpers.mjs";
import { tapAiClassTab } from "./01_customize_and_exit.mjs";

const SHOT_DIR = path.join(OUT_DIR, "ai-class-02-join-exit-screenshots");
const REPORT_PATH = path.join(OUT_DIR, "ai-class-02-join-exit-report.json");

export async function run() {
  const args = parseCommonArgs(process.argv.slice(2));
  const conn = args.cdpUrl
    ? { serial: args.serial || "manual", pid: "manual", cdpUrl: args.cdpUrl }
    : ensureForward(args.serial);
  const driver = createRealDriver(conn, "ai-class-02");
  const { steps, screenshots, logStep, snap } = createStepRecorder(driver, conn.serial, SHOT_DIR, args);

  let passed = false;
  try {
    const startState = await backToTabStudy(driver);
    await snap("start");

    if (!startState.url.includes("/nav-aiClass/class")) {
      const t1 = await tapAiClassTab(driver);
      logStep("tap_定制班", t1?.found ? "ok" : "fail", JSON.stringify(t1));
      await sleep(1400);

      const t2 = await driver.tapByText("全部班课");
      logStep("tap_全部班课", t2?.found ? "ok" : "fail", JSON.stringify(t2));
      await sleep(1400);

      // 关闭可能弹出的引导
      const guide = await driver.tapByText("我知道啦");
      if (guide?.found) await sleep(600);

      // 滚动到「所有班课」标题位于页面上方，并定位其下第一个班级卡片（排除「定制更多班课」入口）
      const firstClass = await driver.cdp.evaluate(`(() => {
        const heading = Array.from(document.querySelectorAll("h2, h3, p, div, header, span")).find((e) => {
          const t = (e.innerText || "").replace(/\\s+/g, " ").trim();
          return t === "所有班课" && e.children.length <= 1;
        });
        if (heading) {
          heading.scrollIntoView({ block: "start" });
        } else {
          window.scrollBy(0, window.innerHeight);
          for (const el of document.querySelectorAll("*")) {
            if (el.scrollHeight > el.clientHeight + 80) el.scrollTop = el.scrollHeight * 0.55;
          }
        }
        const hRect = heading ? heading.getBoundingClientRect() : { bottom: 260 };
        const candidates = Array.from(document.querySelectorAll("[class*=class], [class*=card], [class*=item], section, div")).filter((e) => {
          const r = e.getBoundingClientRect();
          const t = (e.innerText || "").replace(/\\s+/g, " ").trim();
          return r.width > 120 && r.height >= 40 && r.height <= 200 && r.top >= Math.max(hRect.bottom - 5, 220) && r.bottom <= window.innerHeight - 10 &&
            t.includes("班") && !t.includes("定制更多班课") && !t.includes("使用原版班课定制") &&
            t.length >= 6 && t.length <= 60 && e.children.length <= 5;
        });
        if (!candidates.length) return { found: false, hasHeading: Boolean(heading) };
        candidates.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
        const el = candidates[0];
        const r = el.getBoundingClientRect();
        return {
          found: true,
          hasHeading: Boolean(heading),
          text: (el.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 45),
          cx: Math.round(r.left + r.width / 2),
          cy: Math.round(r.top + r.height / 2),
        };
      })()`);
      await snap("所有班课列表");
      if (firstClass?.found) {
        await driver.cdp.tapAt(firstClass.cx, firstClass.cy);
      }
      logStep("open_first_class", firstClass?.found ? "ok" : "fail", JSON.stringify(firstClass));
      await sleep(2200);
    }
    await snap("班课详情页_加入前");

    // 点击黄色「加入」按钮（若已加入则先记录跳过加入直接验证退出）
    const joinBtn = await driver.tapByText("加入");
    logStep("tap_加入", joinBtn?.found ? "ok" : "info", JSON.stringify(joinBtn));
    await sleep(1400);

    if (joinBtn?.found) {
      // 等待弹出「确认替换」或跳转到加入向导页（含「下一步」/「加入班级」/「调整班课」）
      for (let w = 0; w < 8; w++) {
        const st = await inspectCurrent(driver);
        if (st.fullBody.includes("确认替换")) {
          const replaceBtn = await driver.tapByText("确认替换");
          if (replaceBtn?.found) {
            logStep("tap_确认替换", "ok", JSON.stringify(replaceBtn));
            await sleep(1600);
            continue;
          }
        }
        if (
          st.buttons.some((b) => b.txt === "下一步" || b.txt === "加入班级") ||
          st.fullBody.includes("调整班课") ||
          st.fullBody.includes("每周学习安排")
        ) {
          break;
        }
        await sleep(800);
      }

      // 连续点「下一步」直至每周学习安排页（周一~周日）；遇「结束日期」日历自动选一个可点日期
      for (let i = 1; i <= 10; i++) {
        const st = await inspectCurrent(driver);
        if (st.fullBody.includes("结束日期") || st.fullBody.includes("备考到哪天")) {
          const pickedDay = await driver.cdp.evaluate(`(() => {
            const items = Array.from(document.querySelectorAll(".exam-date__row-item")).filter((e) => {
              const r = e.getBoundingClientRect();
              const t = (e.innerText || "").trim();
              return r.width > 12 && r.height > 12 && /^\\d{1,2}$/.test(t) && !String(e.className || "").includes("disabled");
            });
            if (!items.length) return null;
            const el = items[items.length - 1];
            const r = el.getBoundingClientRect();
            return { text: (el.innerText || "").trim(), cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
          })()`);
          if (pickedDay) {
            await driver.cdp.tapAt(pickedDay.cx, pickedDay.cy);
            logStep(`join_step_${i}_pick_date`, "ok", `已选结束日期: ${pickedDay.text}`);
            await sleep(500);
          }
        }
        if (st.fullBody.includes("周一") && st.fullBody.includes("周日") && !st.fullBody.includes("结束日期")) {
          // 勾选每周学习安排中所有非禁用且未激活的星期（例如 12/30-12/31 仅周三/周四可选）
          await driver.cdp.evaluate(`(() => {
            const days = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];
            for (const day of days) {
              const matches = Array.from(document.querySelectorAll("div, span, button, li")).filter((e) => {
                const r = e.getBoundingClientRect();
                return r.width > 20 && r.height > 20 && r.top > 280 && r.bottom < 560 && (e.innerText || "").trim() === day;
              });
              if (!matches.length) continue;
              matches.sort((a, b) => (a.getBoundingClientRect().width * a.getBoundingClientRect().height) - (b.getBoundingClientRect().width * b.getBoundingClientRect().height));
              const el = matches[0];
              const cls = String(el.className || "") + " " + String(el.parentElement?.className || "");
              if (!cls.includes("active") && !cls.includes("selected") && !cls.includes("disabled")) {
                el.click();
              }
            }
          })()`);
          await sleep(600);
          await snap("每周学习安排_周一至周日");
          // 点击右下方黄色确认/加入班级按钮
          let doneBtn = null;
          for (const label of ["加入班级", "确定", "确认", "完成", "下一步", "开始学习"]) {
            doneBtn = await driver.tapByText(label);
            if (doneBtn?.found) break;
          }
          logStep("confirm_weekly_schedule", doneBtn?.found ? "ok" : "fail", JSON.stringify(doneBtn));
          // 等待接口提交并处理可能延迟出现的「确认替换」弹窗，直至「调整班课」出现
          for (let w = 0; w < 8; w++) {
            await sleep(900);
            const after = await inspectCurrent(driver);
            if (after.fullBody.includes("确认替换")) {
              const replaceAfter = await driver.tapByText("确认替换");
              logStep("tap_确认替换_after_join", replaceAfter?.found ? "ok" : "fail", JSON.stringify(replaceAfter));
              await sleep(2200);
              continue;
            }
            if (after.fullBody.includes("调整班课")) break;
          }
          break;
        }
        const nxt = await driver.tapByText("下一步");
        if (!nxt?.found) break;
        logStep(`join_step_${i}_next`, "ok", st.head || st.url);
        await sleep(1100);
      }
      await snap("加入班课后详情页");
    }

    // 打开「调整班课」→「提前退出班课」→「确认退出」
    const adjust = await driver.tapByText("调整班课");
    logStep("tap_调整班课", adjust?.found ? "ok" : "fail", JSON.stringify(adjust));
    await sleep(1200);
    await snap("调整班课菜单");

    let earlyExit = await driver.tapByText("提前退出班课");
    if (!earlyExit?.found) earlyExit = await driver.tapByText("退出班课");
    logStep("tap_提前退出班课", earlyExit?.found ? "ok" : "fail", JSON.stringify(earlyExit));
    await sleep(1200);

    let confirmExit = await driver.tapByText("确认退出");
    if (!confirmExit?.found) confirmExit = await driver.tapByText("确认");
    logStep("tap_确认退出", confirmExit?.found ? "ok" : "fail", JSON.stringify(confirmExit));
    await sleep(2000);
    await snap("退出班课后详情页");

    // 断言：已回到班课详情页且显示「加入」按钮
    const finalState = await inspectCurrent(driver);
    passed = finalState.url.includes("/nav-aiClass/class") && finalState.buttons.some((b) => b.txt === "加入");
    logStep("assert_join_button_visible", passed ? "ok" : "fail", `url=${finalState.url} | buttons=${JSON.stringify(finalState.buttons)}`);

    const report = { generated_at: new Date().toISOString(), case_id: "AI_CLASS_02_JOIN_AND_EXIT", passed, conn, screenshot_dir: SHOT_DIR, screenshots, steps };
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
    console.error("[AI_CLASS_02_ERROR]", err?.message || err);
    process.exit(1);
  });
}
