#!/usr/bin/env node
/**
 * AI定制班 用例 01：完成AI定制班定制后退出定制 [场景法]
 * 对应：自动化测试用例/学习B-核心用例online测试用例_安卓.md 第 1 条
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

const SHOT_DIR = path.join(OUT_DIR, "ai-class-01-customize-screenshots");
const REPORT_PATH = path.join(OUT_DIR, "ai-class-01-customize-report.json");

export async function tapAiClassTab(driver) {
  await driver.syncActiveTarget();
  const tab = await driver.cdp.evaluate(`(() => {
    const el = Array.from(document.querySelectorAll(".secondary-tab__label, .oi-tab-item")).find((e) => {
      const r = e.getBoundingClientRect();
      return r.width > 20 && r.height > 12 && r.top < 120 && (e.innerText || "").includes("定制班");
    });
    if (!el) return { found: false };
    const r = el.getBoundingClientRect();
    return { found: true, text: (el.innerText || "").replace(/\\s+/g, " ").trim(), cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
  })()`);
  if (tab?.found) await driver.cdp.tapAt(tab.cx, tab.cy);
  return tab;
}

export async function run() {
  const args = parseCommonArgs(process.argv.slice(2));
  const conn = args.cdpUrl
    ? { serial: args.serial || "manual", pid: "manual", cdpUrl: args.cdpUrl }
    : ensureForward(args.serial);
  const driver = createRealDriver(conn, "ai-class-01");
  const { steps, screenshots, logStep, snap } = createStepRecorder(driver, conn.serial, SHOT_DIR, args);

  let passed = false;
  try {
    let state = await backToTabStudy(driver);
    logStep("start", "ok", state.url);
    await snap("start");

    if (state.url.includes("/nav-tabStudy")) {
      const t1 = await tapAiClassTab(driver);
      logStep("tap_定制班", t1?.found ? "ok" : "skip", JSON.stringify(t1));
      let t2 = null;
      for (let w = 0; w < 6; w++) {
        await sleep(700);
        t2 = await driver.tapByText("全部班课");
        if (t2?.found) break;
      }
      await snap("tab_定制班");
      logStep("tap_全部班课", t2?.found ? "ok" : "skip", JSON.stringify(t2));
      await sleep(1000);
      await driver.cdp.evaluate(`(() => {
        window.scrollTo(0, 0);
        for (const el of document.querySelectorAll("*")) {
          if (el.scrollTop > 0) el.scrollTop = 0;
        }
      })()`);
      await sleep(400);
      await snap("全部班课");

      const guide = (await driver.tapByText("我知道啦")) || (await driver.tapByText("张无限老师"));
      if (guide?.found) {
        logStep("dismiss_guide", "ok", `已处理引导弹窗: ${guide.text}`);
        await sleep(800);
      }
      const cust = await driver._tryClickSelector(".recommend-entry_title");
      logStep("tap_定制更多班课", cust?.found ? "ok" : "fail", JSON.stringify(cust));
      await sleep(2500);
      await snap("进入定制向导");
    }

    // 新版定制班向导：按「初中 → 数学 → 系统学习 → 成绩不稳定 → 通用版 → 一直下一步到日期 → 周一~周五 → 完成定制」推进
    const PREFERRED_CHOICES = [
      { headKey: "学段", picks: ["初中"] },
      { headKey: "学科", picks: ["数学"] },
      { headKey: "学习目标", picks: ["系统学习"] },
      { headKey: "成绩", picks: ["成绩不稳定", "考试不稳定"] },
      { headKey: "教材版本", picks: ["通用版"] },
    ];

    for (let i = 1; i <= 18; i++) {
      state = await inspectCurrent(driver);
      if (
        state.url.includes("/nav-aiClass/result") ||
        state.url.includes("/nav-aiClass/aiResult") ||
        (state.fullBody.includes("定制结果") && state.fullBody.includes("计划信息")) ||
        (state.fullBody.includes("定制结果") && state.fullBody.includes("开始学习"))
      ) {
        await snap("定制结果页");
        await driver.cdp.evaluate(`(() => {
          window.scrollBy(0, window.innerHeight * 2);
          for (const el of document.querySelectorAll("*")) {
            if (el.scrollHeight > el.clientHeight + 50) el.scrollTop = el.scrollHeight;
          }
        })()`);
        await sleep(2000);
        await snap("定制结果页_底部");
        const startBtn = await driver.tapByText("开始学习");
        logStep("result_开始学习", startBtn?.found ? "ok" : "fail", `${state.url} -> ${JSON.stringify(startBtn)}`);
        await sleep(2200);
        let back = await inspectCurrent(driver);
        if (back.fullBody.includes("继续创建新计划")) {
          await snap("重合计划弹窗_继续创建新计划");
          const contCreate = await driver.tapByText("继续创建新计划");
          logStep("tap_继续创建新计划", contCreate?.found ? "ok" : "fail", JSON.stringify(contCreate));
          await sleep(2500);
          back = await inspectCurrent(driver);
        }
        if (back.fullBody.includes("退出定制")) {
          await snap("已加入弹窗_退出定制");
          const exitBtn = await driver.tapByText("退出定制");
          logStep("tap_退出定制", exitBtn?.found ? "ok" : "fail", JSON.stringify(exitBtn));
          await sleep(1800);
          back = await inspectCurrent(driver);
          passed = !back.fullBody.includes("退出定制");
          logStep("assert_no_退出定制", passed ? "ok" : "fail", `${back.url} | passed=${passed}`);
          await snap(passed ? "退出定制后断言通过" : "退出定制后断言失败");
        } else {
          // 新版：开始学习后直接回到「全部班课」并生成进行中的计划，点击该计划 → 调整计划 → 提前退出计划 → 确认退出
          await snap("回到班课首页_准备退出计划");
          const planCard = await driver.cdp.evaluate(`(() => {
            const el = Array.from(document.querySelectorAll("div, p, h3, h4, span")).find((e) => {
              const t = (e.innerText || "").trim();
              const r = e.getBoundingClientRect();
              return r.top > 450 && r.bottom < 820 && r.width > 120 && t.includes("整体完成度");
            });
            if (!el) return null;
            const r = el.getBoundingClientRect();
            return { text: (el.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 40), cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
          })()`);
          if (planCard) {
            await driver.cdp.tapAt(planCard.cx, planCard.cy);
            logStep("open_created_plan", "ok", planCard.text);
            for (let w = 0; w < 8; w++) {
              await sleep(700);
              const detail = await inspectCurrent(driver);
              if (detail.fullBody.includes("调整计划") || detail.fullBody.includes("调整班课")) break;
            }
            await snap("计划详情页");

            let adj = await driver.tapByText("调整计划");
            if (!adj?.found) adj = await driver.tapByText("调整班课");
            logStep("tap_调整计划", adj?.found ? "ok" : "fail", JSON.stringify(adj));
            await sleep(1000);
            await snap("调整计划菜单");

            let earlyExit = await driver.tapByText("提前退出计划");
            if (!earlyExit?.found) earlyExit = await driver.tapByText("提前退出班课");
            if (!earlyExit?.found) earlyExit = await driver.tapByText("退出定制");
            logStep("tap_提前退出计划", earlyExit?.found ? "ok" : "fail", JSON.stringify(earlyExit));
            await sleep(1000);

            let confirmExit = await driver.tapByText("确认退出");
            if (!confirmExit?.found) confirmExit = await driver.tapByText("确认");
            logStep("tap_确认退出", confirmExit?.found ? "ok" : "fail", JSON.stringify(confirmExit));
            await sleep(2000);

            back = await inspectCurrent(driver);
            passed =
              (back.url.includes("/nav-tabStudy") && !back.fullBody.includes("退出定制") && !back.fullBody.includes("提前退出计划")) ||
              (back.url.includes("/nav-aiClass/class") && back.buttons.some((b) => b.txt === "加入"));
            logStep("assert_plan_exited", passed ? "ok" : "fail", `${back.url} | passed=${passed}`);
            await snap(passed ? "退出计划后断言通过" : "退出计划后断言失败");
          } else {
            passed = false;
            logStep("open_created_plan", "fail", "未在全部班课找到刚创建的进行中计划卡片");
          }
        }
        break;
      }

      if (state.fullBody.includes("查看结果")) {
        await snap("定制完成_查看结果");
        const r = await driver.tapByText("查看结果");
        logStep(`wizard_${i}_查看结果`, r?.found ? "ok" : "fail", JSON.stringify(r));
        // 轮询等待结果页 (/aiResult) 彻底渲染出「开始学习」按钮（最多 12 秒）
        for (let w = 0; w < 12; w++) {
          await sleep(1000);
          const ready = await inspectCurrent(driver);
          if (
            (ready.url.includes("aiResult") || ready.url.includes("/nav-aiClass/result")) &&
            (ready.fullBody.includes("开始学习") || ready.fullBody.includes("定制结果"))
          ) {
            break;
          }
        }
        continue;
      }
      if (state.fullBody.includes("正在为你制定")) {
        await sleep(1500);
        continue;
      }
      if (state.fullBody.includes("周一") && state.fullBody.includes("周五")) {
        // 新版页面默认已勾选部分星期（如周一/周三/周五），只点击周一~周五中未选中的项，避免反选
        await driver.cdp.evaluate(`(() => {
          const days = ["周一", "周二", "周三", "周四", "周五"];
          for (const day of days) {
            const matches = Array.from(document.querySelectorAll("div, span, button, li")).filter((e) => {
              const r = e.getBoundingClientRect();
              return r.width > 24 && r.height > 20 && r.top > 260 && r.bottom < 720 && (e.innerText || "").trim() === day;
            });
            if (!matches.length) continue;
            matches.sort((a, b) => (a.getBoundingClientRect().width * a.getBoundingClientRect().height) - (b.getBoundingClientRect().width * b.getBoundingClientRect().height));
            const el = matches[0];
            const cls = String(el.className || "") + " " + String(el.parentElement?.className || "");
            const border = getComputedStyle(el).borderColor || "";
            const bg = getComputedStyle(el).backgroundColor || "";
            const isSelected = cls.includes("active") || cls.includes("selected") || cls.includes("checked") ||
              border.includes("59, 130") || border.includes("22, 119") || border.includes("47, 128") || bg.includes("235, 244") || bg.includes("232, 243");
            if (!isSelected && !cls.includes("disabled")) {
              el.click();
            }
          }
        })()`);
        // 等待「完成定制」或「下一步」按钮结束 loading 变为可点
        for (let w = 0; w < 10; w++) {
          await sleep(600);
          const ready = await inspectCurrent(driver);
          const finish = ready.buttons.find((b) => b.txt.includes("完成定制") || b.txt === "下一步");
          if (finish && !finish.disabled) break;
        }
        await snap("每周学习安排_周一至周五");
        const finishBtn = (await driver.tapByText("完成定制")) || (await driver.tapByText("下一步"));
        logStep(`wizard_${i}_days_finish`, finishBtn?.found ? "ok" : "fail", JSON.stringify(finishBtn));
        await sleep(2200);
        continue;
      }

      // 优先按新版指定选项勾选（初中 / 数学 / 系统学习 / 成绩不稳定 / 通用版）
      let pickedExplicit = false;
      const rule = PREFERRED_CHOICES.find((r) => state.head.includes(r.headKey) || state.fullBody.includes(r.headKey));
      if (rule) {
        const hit = await driver.cdp.evaluate(`(() => {
          const wants = ${JSON.stringify(rule.picks)};
          const wrap = document.querySelector(".step-wrap") || document.body;
          const matches = Array.from(wrap.querySelectorAll("div, li, span, button")).filter((e) => {
            const r = e.getBoundingClientRect();
            const t = (e.innerText || "").replace(/\\s+/g, " ").trim();
            return r.width > 36 && r.height >= 24 && r.top > 180 && r.bottom < 740 &&
              t.length <= 60 && wants.some((w) => t.includes(w));
          });
          if (!matches.length) return null;
          matches.sort((a, b) => (a.getBoundingClientRect().width * a.getBoundingClientRect().height) - (b.getBoundingClientRect().width * b.getBoundingClientRect().height));
          const el = matches[0];
          const r = el.getBoundingClientRect();
          return { text: (el.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 40), cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
        })()`);
        if (hit) {
          await driver.cdp.tapAt(hit.cx, hit.cy);
          logStep(`wizard_${i}_pick`, "ok", hit.text);
          pickedExplicit = true;
          await sleep(600);
        }
      }

      const fwd = state.buttons.find((b) => b.txt === "下一步");
      if (!pickedExplicit && fwd && fwd.disabled) {
        const picked = await driver.cdp.evaluate(`(() => {
          const wrap = document.querySelector(".step-wrap") || document.body;
          const opt = Array.from(wrap.querySelectorAll("div, li")).find((e) => {
            const r = e.getBoundingClientRect();
            const t = (e.innerText || "").replace(/\\s+/g, " ").trim();
            return r.width > 80 && r.height >= 28 && r.height <= 120 && r.top > 250 && r.top < 680 &&
              t.length >= 2 && t.length <= 45 && !t.includes("定制进度") && !t.includes("下一步") && !t.includes("上一步") && e.children.length <= 3;
          });
          if (!opt) return null;
          const r = opt.getBoundingClientRect();
          return { text: (opt.innerText || "").replace(/\\s+/g, " ").trim(), cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
        })()`);
        if (picked) {
          await driver.cdp.tapAt(picked.cx, picked.cy);
          logStep(`wizard_${i}_pick`, "ok", picked.text);
          await sleep(500);
        }
      }
      await snap(`向导_${i}`);
      const nxt = (await driver.tapByText("下一步")) || (await driver.tapByText("完成定制"));
      logStep(`wizard_${i}_next`, nxt?.found ? "ok" : "info", state.head.slice(0, 40));
      if (!nxt?.found) break;
      await sleep(1100);
    }

    const report = { generated_at: new Date().toISOString(), case_id: "AI_CLASS_01_CUSTOMIZE", passed, conn, screenshot_dir: SHOT_DIR, screenshots, steps };
    fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
    console.log(`\n执行报告: ${REPORT_PATH}`);
    console.log(`截图目录 (${screenshots.length} 张): ${SHOT_DIR}`);
    if (!passed) process.exitCode = 1;
    return report;
  } finally {
    if (!passed) {
      await backToTabStudy(driver, 5).catch(() => {});
    }
    if (driver.cdp) driver.cdp.close();
  }
}

if (path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1] || "")) {
  run().catch((err) => {
    console.error("[AI_CLASS_01_ERROR]", err?.message || err);
    process.exit(1);
  });
}
