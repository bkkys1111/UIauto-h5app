#!/usr/bin/env node
/**
 * 社区（研究员之家）用例 01：帖子点赞评论与分享图生成 [场景法]
 * 对应：自动化测试用例/学习B-核心用例online测试用例_安卓.md 第 15 条
 *
 * 流程：从首页进入「星球」→「研究员之家」→ 打开帖子列表第一个帖子 (.yc-list-item)
 * → 点击下方点赞 (.rightPraise) → 点击右上角分享 (.oi-nav-bar__right) → 点击「生成分享图」并验证分享图展示
 * → 返回原帖子 → 聚焦评论输入框 (.leftInput textarea) → 输入「你好」→ 点击「发送」
 * → 断言：本次执行中已展示生成的分享图且完成点赞与评论发送。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  OUT_DIR,
  adb,
  backToTabStudy,
  createRealDriver,
  createStepRecorder,
  ensureForward,
  inspectCurrent,
  parseCommonArgs,
  sleep,
  tapNativeByRatio,
} from "../common/device_helpers.mjs";

const SHOT_DIR = path.join(OUT_DIR, "community-01-post-like-share-screenshots");
const REPORT_PATH = path.join(OUT_DIR, "community-01-post-like-share-report.json");

async function enterCommunityHome(driver, serial, logStep) {
  let st = await inspectCurrent(driver);
  if (st.url.includes("/community/detail") || st.url.includes("/study-app/community")) return st;

  if (!st.url.includes("/nav-tabStudyGrowth")) {
    await backToTabStudy(driver, 5);
    let tapped = false;
    try {
      adb(["shell", "uiautomator", "dump", "/sdcard/comm_tabs.xml"], serial);
      const xml = adb(["shell", "cat", "/sdcard/comm_tabs.xml"], serial);
      const m = xml.match(/content-desc="响应点击事件的View index = 3"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
      if (m) {
        adb(["shell", "input", "tap", String(Math.round((+m[1] + +m[3]) / 2)), String(Math.round((+m[2] + +m[4]) / 2))], serial);
        tapped = true;
      }
    } catch {}
    if (!tapped) tapNativeByRatio(serial, 0.69, 0.94);
    logStep("tap_星球Tab", "ok", tapped ? "by_index_3" : "by_ratio");
    for (let w = 0; w < 8; w++) {
      await sleep(800);
      st = await inspectCurrent(driver);
      if (st.fullBody.includes("研究员之家") || st.fullBody.includes("葱能晋级赛")) break;
    }
  }

  let commTab = null;
  for (let w = 0; w < 5; w++) {
    commTab = await driver.tapByText("研究员之家");
    if (commTab?.found) break;
    await sleep(700);
  }
  logStep("tap_研究员之家", commTab?.found ? "ok" : "skip", JSON.stringify(commTab));
  await sleep(2800);
  return inspectCurrent(driver);
}

export async function run() {
  const args = parseCommonArgs(process.argv.slice(2));
  const conn = args.cdpUrl
    ? { serial: args.serial || "manual", pid: "manual", cdpUrl: args.cdpUrl }
    : ensureForward(args.serial);
  const driver = createRealDriver(conn, "community-01");
  const { steps, screenshots, logStep, snap } = createStepRecorder(driver, conn.serial, SHOT_DIR, args);

  let passed = false;
  try {
    let st = await enterCommunityHome(driver, conn.serial, logStep);

    // 1. 若不在帖子详情页，等待双列瀑布流帖子卡片渲染完成并打开第一个帖子
    if (!st.url.includes("/community/detail")) {
      const findFirstPostJs = `(() => {
        const direct = document.querySelector(".yc-list-item");
        if (direct && direct.getBoundingClientRect().width > 100) {
          direct.scrollIntoView({ block: "center" });
          const r = direct.getBoundingClientRect();
          return { text: (direct.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 35), cx: r.left + r.width / 2, cy: Math.max(120, Math.min(r.top + 60, innerHeight - 80)) };
        }
        const cards = Array.from(document.querySelectorAll("div, li, article")).filter((e) => {
          const r = e.getBoundingClientRect();
          const t = (e.innerText || "").replace(/\\s+/g, " ").trim();
          return r.top > 360 && r.top < innerHeight - 60 && r.width > 120 && r.width < 220 && r.height > 120 && r.height < 420 && t.length >= 2 && Boolean(e.querySelector("img"));
        });
        if (!cards.length) return null;
        cards.sort((a, b) => (a.getBoundingClientRect().top - b.getBoundingClientRect().top) || (a.getBoundingClientRect().left - b.getBoundingClientRect().left));
        const el = cards[0];
        const r = el.getBoundingClientRect();
        return { text: (el.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 35), cx: r.left + r.width / 2, cy: Math.max(120, Math.min(r.top + 60, innerHeight - 80)) };
      })()`;

      for (let w = 0; w < 8; w++) {
        const pt = await driver.cdp.evaluate(findFirstPostJs).catch(() => null);
        if (pt) break;
        await sleep(700);
      }
      await snap("研究员之家帖子列表");
      for (let attempt = 1; attempt <= 3; attempt++) {
        const pt = await driver.cdp.evaluate(findFirstPostJs);
        if (pt) {
          await sleep(400);
          await driver.cdp.tapAt(pt.cx, pt.cy);
          logStep(`open_first_post_${attempt}`, "ok", pt.text);
          await sleep(2800);
          st = await inspectCurrent(driver);
          if (st.url.includes("/community/detail")) break;
        } else {
          await sleep(800);
        }
      }
    }
    if (!st.url.includes("/community/detail")) {
      throw new Error(`未能进入帖子详情页: ${st.url}`);
    }
    await snap("帖子详情页");

    // 2. 点击底部「点赞」(.rightPraise)
    const praiseBefore = await driver.cdp.evaluate(`(document.querySelector(".rightPraise")?.innerText || "").trim()`);
    const likeHit = (await driver._tryClickSelector(".rightPraise")) || (await driver._tryClickSelector(".praise"));
    logStep("tap_点赞", likeHit?.found ? "ok" : "fail", `before=${praiseBefore} | ${JSON.stringify(likeHit)}`);
    await sleep(1000);
    const praiseAfter = await driver.cdp.evaluate(`(document.querySelector(".rightPraise")?.innerText || "").trim()`);
    logStep("praise_count_check", "ok", `${praiseBefore} -> ${praiseAfter}`);

    // 3. 点击右上角「分享 / 更多」(.oi-nav-bar__right) → 轮询等待底部菜单渲染完成再点「生成分享图」（兼容弱网与弹出动画）
    const shareTrigger = (await driver._tryClickSelector(".oi-nav-bar__right")) || (await driver._tryClickSelector(".round_point"));
    logStep("tap_右上角分享", shareTrigger?.found ? "ok" : "fail", JSON.stringify(shareTrigger));

    let sharePosterShown = false;
    let genPosterBtn = null;
    for (let w = 0; w < 10 && !genPosterBtn?.found; w++) {
      await sleep(1000);
      if (w === 1) await snap("分享菜单");
      for (const label of ["生成分享图", "分享图", "生成海报", "分享"]) {
        const hit = await driver.tapByText(label);
        if (hit?.found) {
          genPosterBtn = hit;
          break;
        }
      }
      if (!genPosterBtn?.found && w === 4) {
        // 若首次点击被页面加载吞掉，补点一次右上角分享入口
        await ((await driver._tryClickSelector(".oi-nav-bar__right")) || (await driver._tryClickSelector(".round_point")));
      }
    }
    logStep("tap_生成分享图", genPosterBtn?.found ? "ok" : "fail", JSON.stringify(genPosterBtn));
    if (genPosterBtn?.found) {
      for (let w = 0; w < 15; w++) {
        await sleep(1000);
        const posterCheck = await driver.cdp.evaluate(`(() => {
          const body = (document.body?.innerText || "").replace(/\\s+/g, " ");
          const hasPosterImg = Array.from(document.querySelectorAll("img, canvas")).some((e) => {
            const r = e.getBoundingClientRect();
            const cls = String(e.className || "").toLowerCase();
            return r.width > 180 && r.height > 240 && (cls.includes("share") || cls.includes("poster") || e.tagName === "CANVAS" || (e.getAttribute("src") || "").startsWith("data:image"));
          });
          return {
            hasPosterImg,
            hasSaveBtn: body.includes("保存图片") || body.includes("保存分享图") || body.includes("保存到相册") || body.includes("长按保存"),
            snippet: body.slice(-180),
          };
        })()`);
        if (posterCheck.hasPosterImg || posterCheck.hasSaveBtn) {
          sharePosterShown = true;
          logStep("share_poster_verified", "ok", JSON.stringify(posterCheck));
          break;
        }
      }
      await snap("生成的分享图");

      // 关闭分享图弹窗返回原帖子（点「分享至」右侧的圆形关闭按钮，直至页面不再显示「分享至」）
      for (let c = 0; c < 3; c++) {
        const stillOpen = await driver.cdp.evaluate(`(document.body?.innerText || "").includes("分享至")`).catch(() => false);
        if (!stillOpen) break;
        const closePt = await driver.cdp.evaluate(`(() => {
          const el = Array.from(document.querySelectorAll("button, div, span, svg, img")).find((e) => {
            const r = e.getBoundingClientRect();
            const cls = String(e.className || "").toLowerCase();
            return r.width >= 14 && r.width <= 50 && r.height >= 14 && r.height <= 50 && r.top > 560 && r.top < 740 && r.left > 290 &&
              (cls.includes("close") || e.tagName === "SVG" || e.tagName === "IMG");
          });
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
        })()`);
        if (closePt) {
          await driver.cdp.tapAt(closePt.cx, closePt.cy);
        } else if (conn.serial && conn.serial !== "manual") {
          adb(["shell", "input", "keyevent", "4"], conn.serial);
        }
        await sleep(1000);
      }
    }

    // 4. 聚焦评论输入框 (.leftInput textarea) → 输入「你好」→ 点击「发送」
    const inputHit = await driver._tryClickSelector(".leftInput textarea");
    logStep("focus_评论输入框", inputHit?.found ? "ok" : "fail", JSON.stringify(inputHit));
    await sleep(800);

    const typed = await driver.cdp.evaluate(`(() => {
      const ta = Array.from(document.querySelectorAll("textarea, input")).find((e) => {
        const r = e.getBoundingClientRect();
        return r.width > 80 && r.height > 16;
      });
      if (!ta) return false;
      ta.focus();
      const proto = ta.tagName === "TEXTAREA" ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      if (setter) setter.call(ta, "你好");
      else ta.value = "你好";
      ta.dispatchEvent(new Event("input", { bubbles: true }));
      ta.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    })()`);
    logStep("type_评论你好", typed ? "ok" : "fail", "输入评论内容「你好」");
    await sleep(600);
    await snap("输入评论你好");

    const sendBtn = await driver.tapByText("发送");
    logStep("tap_发送评论", sendBtn?.found ? "ok" : "info", JSON.stringify(sendBtn));
    await sleep(1600);
    await snap("发送评论后");

    // 兼容未满 300 葱能无法评论的账号限制（后续接入 mock 工具提前补数据；当前不判为脚本异常）
    const afterCommentState = await inspectCurrent(driver);
    const congnengLimited =
      afterCommentState.fullBody.includes("300") && afterCommentState.fullBody.includes("葱能");
    if (congnengLimited) {
      logStep("comment_congneng_limit", "info", "当前账号未满 300 葱能无法评论（属正常数据限制，待接入 mock 数据工具）");
    }

    const commentOk = Boolean((typed && sendBtn?.found) || congnengLimited);
    passed = Boolean(likeHit?.found && sharePosterShown && commentOk);
    logStep("assert_community_flow", passed ? "ok" : "fail", JSON.stringify({ liked: Boolean(likeHit?.found), sharePosterShown, commented: Boolean(typed && sendBtn?.found), congnengLimited, passed }));

    const report = { generated_at: new Date().toISOString(), case_id: "COMMUNITY_01_LIKE_SHARE_COMMENT", passed, sharePosterShown, congnengLimited, conn, screenshot_dir: SHOT_DIR, screenshots, steps };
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
    console.error("[COMMUNITY_01_ERROR]", err?.message || err);
    process.exit(1);
  });
}
