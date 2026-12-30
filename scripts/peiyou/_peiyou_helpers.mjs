/**
 * 培优课公共辅助模块（新中考培优 + 小学总复习培优共用）。
 */
import { adb, backToTabStudy, inspectCurrent, sleep, tapViewportByRatio } from "../common/device_helpers.mjs";
import { tapBlueAutoCorrectButton } from "../common/quiz_helpers.mjs";

export async function switchStage(driver, targetStage, logStep) {
  const t1 = await driver.tapByText("自主学");
  logStep("tap_自主学", t1?.found ? "ok" : "skip", JSON.stringify(t1));
  await sleep(1200);

  const curStage = await driver.cdp.evaluate(`(() => {
    const el = Array.from(document.querySelectorAll("div, button, span")).find((e) => {
      const r = e.getBoundingClientRect();
      const t = (e.innerText || "").replace(/\\s+/g, " ").trim();
      return r.width > 24 && r.height > 14 && r.top > 70 && r.top < 170 && ["小学", "初中", "高中", "启蒙"].includes(t);
    });
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { text: (el.innerText || "").trim(), cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
  })()`);

  if (curStage && curStage.text !== targetStage) {
    await driver.cdp.tapAt(curStage.cx, curStage.cy);
    logStep("open_stage_picker", "ok", `当前学段=${curStage.text}，切换为 ${targetStage}`);
    await sleep(900);
    const pick = await driver.tapByText(targetStage);
    logStep(`select_${targetStage}`, pick?.found ? "ok" : "fail", JSON.stringify(pick));
    await sleep(1600);
  }
}

export async function dismissLandscapeOverlays(driver, logStep) {
  const jsClose = await driver._tryClickSelector(".js-error-block__close");
  if (jsClose?.found) {
    logStep("dismiss_js_error_toast", "ok", "已关闭测试环境 JS 监控浮条");
    await sleep(300);
  }
  for (let i = 0; i < 5; i++) {
    const hasGuide = await driver.cdp.evaluate(`(() => {
      const txt = document.body?.innerText || "";
      return txt.includes("欢迎来到重磅升级") || txt.includes("切换复习轮次") || txt.includes("点击屏幕继续") || txt.includes("我知道");
    })()`).catch(() => false);
    if (!hasGuide) break;
    await tapViewportByRatio(driver, 0.5, 0.85);
    logStep(`dismiss_guide_${i + 1}`, "ok", "关闭新中考培优引导气泡");
    await sleep(700);
  }
}

export async function selectRound(driver, roundLabel, logStep, snap) {
  for (let w = 0; w < 8; w++) {
    const ready = await driver.cdp.evaluate(`Boolean(document.querySelector(".p-review-icon-bg")?.getBoundingClientRect().width)`).catch(() => false);
    if (ready) break;
    await sleep(500);
  }
  const curRound = await driver.cdp.evaluate(`(document.querySelector(".p-review-icon-bg")?.innerText || "").replace(/\\s+/g, " ").trim()`).catch(() => "");
  if (curRound.includes(roundLabel)) {
    logStep(`round_already_${roundLabel}`, "ok", `当前已是 ${curRound}`);
    return;
  }

  const trigger = await driver._tryClickSelector(".p-review-icon-bg");
  logStep(`open_round_picker_for_${roundLabel}`, trigger?.found ? "ok" : "fail", JSON.stringify(trigger));
  await sleep(1000);
  if (snap) await snap(`轮次弹窗_${roundLabel}`);

  const picked = await driver.cdp.evaluate(`(() => {
    const want = ${JSON.stringify(roundLabel)};
    const matches = Array.from(document.querySelectorAll("div, p, span, button")).filter((e) => {
      const r = e.getBoundingClientRect();
      const t = (e.innerText || "").replace(/\\s+/g, " ").trim();
      return r.width > 40 && r.height > 14 && r.top > 90 && r.bottom < 320 && r.left > 200 && t.includes(want) && t.length <= 28;
    });
    if (!matches.length) return { found: false };
    matches.sort((a, b) => (a.getBoundingClientRect().width * a.getBoundingClientRect().height) - (b.getBoundingClientRect().width * b.getBoundingClientRect().height));
    const el = matches[0];
    const r = el.getBoundingClientRect();
    return { found: true, text: (el.innerText || "").replace(/\\s+/g, " ").trim(), cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
  })()`);
  if (picked?.found) await driver.cdp.tapAt(picked.cx, picked.cy);
  logStep(`select_${roundLabel}`, picked?.found ? "ok" : "fail", JSON.stringify(picked));
  await sleep(600);

  const confirm = await driver.tapByText("确认");
  logStep(`confirm_${roundLabel}`, confirm?.found ? "ok" : "fail", JSON.stringify(confirm));
  await sleep(1500);
  await dismissLandscapeOverlays(driver, logStep);
}

/**
 * 从任意页返回首页并进入「新中考培优 → 二轮复习」横屏主页面。
 */
export async function enterZhongkaoRound2(driver, logStep, snap) {
  let state = await inspectCurrent(driver);
  if (!state.url.includes("totalReviewLandscape")) {
    await backToTabStudy(driver);
    await switchStage(driver, "初中", logStep);
    const allBtn = (await driver._tryClickSelector("#moduleEntryGroup__footerButton")) || (await driver.tapByText("全部功能"));
    logStep("tap_全部功能", allBtn?.found ? "ok" : "fail", JSON.stringify(allBtn));
    await sleep(1400);
    const zk = await driver._tryClickSelector('.entrySheet-wrapCell[scene="newZKTotalReview"]');
    logStep("tap_新中考培优", zk?.found ? "ok" : "fail", JSON.stringify(zk));
    await sleep(3200);
    for (let w = 0; w < 10; w++) {
      state = await inspectCurrent(driver);
      const hasRound = await driver.cdp.evaluate(`Boolean(document.querySelector(".p-review-icon-bg")?.getBoundingClientRect().width)`).catch(() => false);
      if (state.url.includes("totalReviewLandscape") && hasRound) break;
      await sleep(800);
    }
  }
  await dismissLandscapeOverlays(driver, logStep);
  await selectRound(driver, "二轮复习", logStep, snap);
  return inspectCurrent(driver);
}

/**
 * 横屏视频页原生向右拖动进度条快进到底。
 */
export function nativeSwipeVideoRight(serial) {
  if (!serial || serial === "manual") return false;
  try {
    const sizeStr = adb(["shell", "wm", "size"], serial);
    const m = sizeStr.match(/(\d+)x(\d+)/);
    const w = m ? Number(m[1]) : 1200;
    const h = m ? Number(m[2]) : 2670;
    const x1 = Math.round(Math.max(w, h) * 0.2);
    const x2 = Math.round(Math.max(w, h) * 0.88);
    const y = Math.round(Math.min(w, h) * 0.5);
    adb(["shell", "input", "swipe", String(x1), String(y), String(x2), String(y), "380"], serial);
    return true;
  } catch {
    return false;
  }
}

/**
 * 通用蓝色一键做对答题循环（适配 AI复习诊断、二轮复习课程、新中考新题型、小学总复习培优）。
 */
export async function runBlueButtonQuizLoop(driver, { logStep, maxRounds = 35, stopCheck }) {
  let consecutiveBlue = 0;
  for (let q = 1; q <= maxRounds; q++) {
    const st = await inspectCurrent(driver);
    if (stopCheck && stopCheck(st)) {
      return { stopped: true, rounds: q, state: st };
    }

    if (st.fullBody.includes("护眼提醒") || st.fullBody.includes("知道了")) {
      const dismiss = await driver.tapByText("知道了");
      if (dismiss?.found) {
        logStep(`quiz_${q}_dismiss_eyecare`, "ok", "关闭中途弹窗「知道了」");
        await sleep(600);
        continue;
      }
    }

    // 优先点击底部可用推进按钮（排除「不太会」，确保未作答时先走蓝色一键做对按钮）
    const footerBtn = await driver.cdp.evaluate(`(() => {
      const okTexts = ["提交", "继续", "继续作答", "下一题", "查看结果", "查看解析", "提交答案", "查看报告", "完成"];
      const candidates = [
        ...Array.from(document.querySelectorAll("button.practice-footer-button")),
        ...Array.from(document.querySelectorAll("button")),
      ].filter(Boolean);
      const b = candidates.find((x) => {
        const r = x.getBoundingClientRect();
        const t = (x.innerText || "").replace(/\\s+/g, " ").trim();
        return r.width > 40 && r.height > 20 && r.top > innerHeight * 0.65 &&
          r.right > 0 && r.left < innerWidth &&
          okTexts.some((k) => t === k || t.includes(k));
      });
      if (!b) return null;
      const r = b.getBoundingClientRect();
      const cls = String(b.className || "");
      const disabled = b.disabled || cls.includes("disabled");
      return { text: (b.innerText || "").replace(/\\s+/g, " ").trim(), disabled, cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
    })()`);

    if (footerBtn && !footerBtn.disabled) {
      consecutiveBlue = 0;
      await driver.cdp.tapAt(footerBtn.cx, footerBtn.cy);
      logStep(`quiz_${q}_footer`, "ok", footerBtn.text);
      await sleep(1100);
      continue;
    }

    // 按钮置灰说明尚未作答：优先点蓝色一键做对按钮（连续点 2 次仍未亮起说明是多小问解答题，转入小问切换）
    if (consecutiveBlue < 2) {
      const blueBtn = await tapBlueAutoCorrectButton(driver);
      if (blueBtn?.found) {
        consecutiveBlue += 1;
        logStep(`quiz_${q}_blue_auto_right`, "ok", `${blueBtn.text || blueBtn.cls} (${Math.round(blueBtn.cx)},${Math.round(blueBtn.cy)})`);
        await sleep(450);
        continue;
      }
    }

    const quickRight = await driver.tapByText("一键做对");
    if (quickRight?.found) {
      logStep(`quiz_${q}_quick_right`, "ok", JSON.stringify(quickRight));
      await sleep(450);
      continue;
    }

    // 兼容综合多小问解答题（如「第1题 / 第2题 / 第3题」+ textarea「点击输入你的答案」+ 自评「我答对了」）：
    const subStep = await driver.cdp.evaluate(`(() => {
      // 0. 若存在可见且为空的 textarea，直接填充答案并触发 React/Vue input 事件
      const ta = Array.from(document.querySelectorAll("textarea")).find((e) => {
        const r = e.getBoundingClientRect();
        return r.width > 80 && r.height > 24 && r.right > 0 && r.left < innerWidth && !(e.value || "").trim();
      });
      if (ta) {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set;
        if (setter) setter.call(ta, "1");
        else ta.value = "1";
        ta.dispatchEvent(new Event("input", { bubbles: true }));
        ta.dispatchEvent(new Event("change", { bubbles: true }));
        return { action: "fill_textarea", text: "textarea=1", cx: 0, cy: 0, alreadyDone: true };
      }

      const selfOk = Array.from(document.querySelectorAll("div, button")).find((e) => {
        const r = e.getBoundingClientRect();
        const t = (e.innerText || "").trim();
        const cls = String(e.className || "");
        return r.width > 100 && r.height > 28 && r.right > 0 && r.left < innerWidth && t === "我答对了" && !cls.includes("active") && !cls.includes("selected") && !cls.includes("right");
      });
      if (selfOk) {
        const r = selfOk.getBoundingClientRect();
        return { action: "self_eval_ok", text: "我答对了", cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
      }

      const tabs = Array.from(document.querySelectorAll("div, button, span, li")).filter((e) => {
        const r = e.getBoundingClientRect();
        const t = (e.innerText || "").trim();
        return r.width > 30 && r.width < 120 && r.height > 18 && r.height < 60 && r.top > 60 && r.top < 620 && r.right > 0 && r.left < innerWidth && /^第\\d+题$/.test(t);
      });
      if (tabs.length >= 2) {
        tabs.sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
        // 优先跳到「尚未答完（白底/透明底）」的小问胶囊，确保每个小问都被完成
        const undoneTab = tabs.find((t) => {
          const bg = getComputedStyle(t).backgroundColor || "";
          return bg === "rgb(255, 255, 255)" || bg === "rgba(0, 0, 0, 0)" || bg === "transparent";
        });
        if (undoneTab) {
          const r = undoneTab.getBoundingClientRect();
          return { action: "next_sub_tab", text: (undoneTab.innerText || "").trim(), cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
        }
      }
      return null;
    })()`);
    if (subStep) {
      consecutiveBlue = 0;
      if (!subStep.alreadyDone) await driver.cdp.tapAt(subStep.cx, subStep.cy);
      logStep(`quiz_${q}_${subStep.action}`, "ok", subStep.text);
      await sleep(700);
      continue;
    }

    await sleep(800);
  }
  return { stopped: false, rounds: maxRounds, state: await inspectCurrent(driver) };
}
