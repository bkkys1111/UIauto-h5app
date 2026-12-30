/**
 * AI拍题精学（拍搜）公共辅助模块：
 * 封装「进入 AI拍题精学 → 打开相机 → 关闭引导 → 切换模式(拍单题/拍整页) → 打开相册选图 → 提交识题 → 等待 AI 结果页」。
 */
import { adb, backToTabStudy, inspectCurrent, sleep, tapNativeByRatio, tapViewportByRatio } from "../common/device_helpers.mjs";

export function dumpNativeNodes(serial) {
  try {
    adb(["shell", "uiautomator", "dump", "/sdcard/paisou_ui.xml"], serial);
    const xml = adb(["shell", "cat", "/sdcard/paisou_ui.xml"], serial);
    return [...xml.matchAll(/<node\s+([^>]+)\/?>/g)].map((m) => {
      const g = (k) => (m[1].match(new RegExp(`${k}="([^"]*)"`)) || [])[1] || "";
      const b = g("bounds").match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/);
      return {
        text: g("text"),
        id: g("resource-id").replace("com.yangcong345.android.phone:id/", ""),
        desc: g("content-desc"),
        clickable: g("clickable") === "true",
        bounds: b ? [+b[1], +b[2], +b[3], +b[4]] : null,
        cx: b ? Math.round((+b[1] + +b[3]) / 2) : 0,
        cy: b ? Math.round((+b[2] + +b[4]) / 2) : 0,
      };
    });
  } catch {
    return [];
  }
}

export async function enterPaisouHome(driver, logStep) {
  let st = await inspectCurrent(driver);
  if (st.url.includes("/onion-learning/souti/home")) return st;

  // 若当前在单题/多题解析页 (/souti/camera 或 /souti/multi)，点击左上角 `<` 图标可直接退回 /souti/home
  if (st.url.includes("/onion-learning/souti/")) {
    for (let i = 0; i < 3; i++) {
      await tapViewportByRatio(driver, 0.075, 0.08).catch(() => {});
      await sleep(1400);
      st = await inspectCurrent(driver);
      if (st.url.includes("/onion-learning/souti/home")) return st;
    }
  }

  await backToTabStudy(driver, 6);
  // 优先直接点击底部正中间的「拍题精学」Tab (index=2)，不受顶部学段/Tab 滚动位置影响
  const serial = driver.serial || "";
  if (serial && serial !== "manual") {
    const nodes = dumpNativeNodes(serial);
    const soutiTab = nodes.find((n) => n.desc.includes("index = 2") && n.id === "clickView");
    if (soutiTab) {
      adb(["shell", "input", "tap", String(soutiTab.cx), String(soutiTab.cy)], serial);
      logStep("tap_底部拍题精学Tab", "ok", `index=2 (${soutiTab.cx},${soutiTab.cy})`);
      await sleep(2500);
      for (let w = 0; w < 8; w++) {
        st = await inspectCurrent(driver);
        const hasCam = await driver.cdp.evaluate(`Boolean(document.querySelector(".ai-souti__camera")?.getBoundingClientRect().width)`).catch(() => false);
        if (st.url.includes("/souti/home") && hasCam) return st;
        await sleep(700);
      }
    }
  }

  const aiTab = await driver.tapByText("AI私教");
  logStep("tap_AI私教", aiTab?.found ? "ok" : "skip", JSON.stringify(aiTab));
  let shootEntry = null;
  for (let w = 0; w < 6; w++) {
    await sleep(700);
    for (const label of ["现在拍", "去学习", "AI拍题精学", "拍题发现你的薄弱点"]) {
      const hit = await driver.tapByText(label);
      if (hit?.found) {
        shootEntry = hit;
        break;
      }
    }
    if (shootEntry?.found) break;
  }
  logStep("tap_AI拍题精学", shootEntry?.found ? "ok" : "fail", JSON.stringify(shootEntry));
  if (!shootEntry?.found) throw new Error("未在「AI私教」找到「现在拍 / AI拍题精学」入口");
  await sleep(2500);

  for (let w = 0; w < 8; w++) {
    st = await inspectCurrent(driver);
    const hasCam = await driver.cdp.evaluate(`Boolean(document.querySelector(".ai-souti__camera")?.getBoundingClientRect().width)`).catch(() => false);
    if (st.url.includes("/souti/home") && hasCam) break;
    await sleep(700);
  }
  return inspectCurrent(driver);
}

/**
 * 打开相机并从相册选择第 `photoIndex` 张（0-based）图片提交识题，等待 AI 结果页渲染完成。
 * 注意：选图过程使用系统相册，不中途调用 ensureForward() 以免把 App 强拉前台打断相册。
 */
export async function pickPhotoAndRecognize(
  driver,
  serial,
  { mode = "拍单题", photoIndex = 0, useFavorites = true, selectAllPlus = false, logStep = () => {}, snap = async () => {} } = {}
) {
  await enterPaisouHome(driver, logStep);
  const cam = await driver._tryClickSelector(".ai-souti__camera");
  logStep("tap_相机圆形入口", cam?.found ? "ok" : "fail", JSON.stringify(cam));
  if (!cam?.found) throw new Error("未找到拍题相机入口 (.ai-souti__camera)");
  await sleep(2000);

  // 1. 若弹出权限或「手边有题」引导，自动处理
  let nodes = dumpNativeNodes(serial);
  for (const allowTxt of ["同意", "全部允许", "始终允许", "允许", "仅在使用中允许"]) {
    const perm = nodes.find((n) => n.text.includes(allowTxt) && n.clickable);
    if (perm) {
      adb(["shell", "input", "tap", String(perm.cx), String(perm.cy)], serial);
      logStep(`grant_cam_perm_${allowTxt}`, "ok", `${perm.cx},${perm.cy}`);
      await sleep(1200);
      nodes = dumpNativeNodes(serial);
    }
  }
  const hasQ = nodes.find((n) => n.id === "cardHasQuestion" || n.text === "手边有题");
  if (hasQ) {
    adb(["shell", "input", "tap", String(hasQ.cx), String(hasQ.cy)], serial);
    logStep("dismiss_手边有题引导", "ok", `${hasQ.cx},${hasQ.cy}`);
    await sleep(1500);
    nodes = dumpNativeNodes(serial);
  }

  // 2. 切换模式（拍单题 / 拍整页）
  const modeBtn = nodes.find((n) => n.text === mode && n.clickable);
  if (modeBtn) {
    adb(["shell", "input", "tap", String(modeBtn.cx), String(modeBtn.cy)], serial);
    logStep(`select_mode_${mode}`, "ok", `${modeBtn.cx},${modeBtn.cy}`);
    await sleep(800);
    nodes = dumpNativeNodes(serial);
  }

  // 3. 点击左下角相册入口 (ivAlbum)；若切换「拍整页」弹出引导气泡，先点关闭再重试
  let albumBtn = nodes.find((n) => n.id === "ivAlbum");
  if (!albumBtn) {
    const closeGuide = nodes.find((n) => (n.text.includes("知道") || n.text.includes("关闭") || n.id.toLowerCase().includes("close")) && n.clickable);
    if (closeGuide) {
      adb(["shell", "input", "tap", String(closeGuide.cx), String(closeGuide.cy)], serial);
      logStep("dismiss_mode_guide", "ok", closeGuide.text || closeGuide.id);
    } else {
      tapNativeByRatio(serial, 0.5, 0.45);
    }
    await sleep(1000);
    nodes = dumpNativeNodes(serial);
    albumBtn = nodes.find((n) => n.id === "ivAlbum");
  }
  if (albumBtn) {
    adb(["shell", "input", "tap", String(albumBtn.cx), String(albumBtn.cy)], serial);
    logStep("tap_相册入口", "ok", `${albumBtn.cx},${albumBtn.cy}`);
  } else {
    const sizeStr = adb(["shell", "wm", "size"], serial);
    const m = sizeStr.match(/(\d+)x(\d+)/);
    const w = m ? Number(m[1]) : 1200;
    const h = m ? Number(m[2]) : 2670;
    const ax = Math.round(w * 0.152);
    const ay = Math.round(h * 0.888);
    adb(["shell", "input", "tap", String(ax), String(ay)], serial);
    logStep("tap_相册入口_fallback", "ok", `${ax},${ay}`);
  }
  await sleep(1600);

  // 4. 若弹出存储权限，自动点同意/允许
  nodes = dumpNativeNodes(serial);
  for (const allowTxt of ["同意", "全部允许", "始终允许", "允许"]) {
    const perm = nodes.find((n) => n.text.includes(allowTxt) && n.clickable);
    if (perm) {
      adb(["shell", "input", "tap", String(perm.cx), String(perm.cy)], serial);
      logStep(`grant_album_perm_${allowTxt}`, "ok", `${perm.cx},${perm.cy}`);
      await sleep(1400);
      nodes = dumpNativeNodes(serial);
    }
  }

  // 5. 优先进入相册「影集 → 收藏」选图（避免选中「一姐有解」保存的最新图片），若无收藏夹则降级回默认「照片」网格
  if (useFavorites) {
    const albumsTab = nodes.find((n) => (n.desc === "影集" || n.text === "影集" || n.id.includes("segment_1")) && n.clickable);
    if (albumsTab) {
      adb(["shell", "input", "tap", String(albumsTab.cx), String(albumsTab.cy)], serial);
      logStep("tap_相册_影集", "ok", `${albumsTab.cx},${albumsTab.cy}`);
      await sleep(1400);
      nodes = dumpNativeNodes(serial);
      const favAlbum = nodes.find((n) => (n.desc === "收藏" || n.text === "收藏" || n.desc.includes("收藏夹") || n.text.includes("收藏夹")) && n.cy > 450 && n.clickable);
      if (favAlbum) {
        adb(["shell", "input", "tap", String(favAlbum.cx), String(favAlbum.cy)], serial);
        logStep("tap_影集_收藏", "ok", `${favAlbum.desc || favAlbum.text} (${favAlbum.cx},${favAlbum.cy})`);
        await sleep(1400);
        nodes = dumpNativeNodes(serial);
      } else {
        // 无「收藏」影集时切回「照片」Tab
        const photosTab = nodes.find((n) => (n.desc === "照片" || n.text === "照片" || n.id.includes("segment_0")) && n.clickable);
        if (photosTab) {
          adb(["shell", "input", "tap", String(photosTab.cx), String(photosTab.cy)], serial);
          await sleep(1200);
          nodes = dumpNativeNodes(serial);
        }
      }
    }
  }

  // 在当前相册网格中选择第 photoIndex 张照片
  const photos = nodes.filter((n) => n.desc.startsWith("照片，") && n.clickable);
  const picked = photos[photoIndex] || photos[0];
  if (!picked) throw new Error("系统相册中未找到可点击的照片项");
  adb(["shell", "input", "tap", String(picked.cx), String(picked.cy)], serial);
  logStep(`pick_photo_${photoIndex + 1}`, "ok", `${picked.desc} (${picked.cx},${picked.cy})`);
  await sleep(2000);

  // 6. 拍整页模式下：选图后整页切题需要网络与 OCR 时间，先轮询等待 fullPageTopicListOverlay / tvPhotoTip 出现（最多 15 秒），
  // 再按 overlay 边界纵向扫描点击题目框，并实时读取 tvPhotoTip（如「点击要精学的题目（已选2/8）」）确认已选中 >= 2 道题后再点「点我确定」
  nodes = dumpNativeNodes(serial);
  if (selectAllPlus) {
    const parseSelected = (ns) => {
      const tip = ns.find((n) => n.id === "tvPhotoTip" || n.text.includes("已选"));
      const m = tip?.text?.match(/已选\s*(\d+)\s*\/\s*(\d+)/);
      return m ? { selected: Number(m[1]), total: Number(m[2]), raw: tip.text } : null;
    };
    let overlay = nodes.find((n) => n.id === "fullPageTopicListOverlay" && n.bounds);
    let status = parseSelected(nodes);
    for (let w = 0; w < 15 && !overlay; w++) {
      await sleep(1000);
      nodes = dumpNativeNodes(serial);
      overlay = nodes.find((n) => n.id === "fullPageTopicListOverlay" && n.bounds);
      status = parseSelected(nodes);
    }
    if (overlay && (!status || status.selected < 2)) {
      const [x1, y1, x2, y2] = overlay.bounds;
      const cx = Math.round((x1 + x2) / 2);
      const h = y2 - y1;
      const targetCount = Math.min(3, status?.total || 3);
      // 沿 overlay 纵向均匀采样点击，实时检查 tvPhotoTip 已选数量，选够 >= 2 题即停
      for (const ratio of [0.16, 0.28, 0.40, 0.52, 0.64, 0.76, 0.86]) {
        const cy = Math.round(y1 + h * ratio);
        adb(["shell", "input", "tap", String(cx), String(cy)], serial);
        await sleep(600);
        nodes = dumpNativeNodes(serial);
        status = parseSelected(nodes);
        if (status) {
          logStep("tap_multi_plus_scan", "ok", `ratio=${ratio} (${cx},${cy}) -> ${status.raw}`);
          if (status.selected >= Math.min(2, targetCount)) break;
        }
      }
    }
  }
  const confirmBtn =
    nodes.find((n) => n.id === "imageCaptureButton" && n.clickable) ||
    nodes.find((n) => n.clickable && n.cy > 2100 && n.cx > 400 && n.cx < 800 && n.id !== "tvRetryPhoto");
  if (confirmBtn) {
    adb(["shell", "input", "tap", String(confirmBtn.cx), String(confirmBtn.cy)], serial);
    logStep("tap_提交识题按钮", "ok", `${confirmBtn.id} (${confirmBtn.cx},${confirmBtn.cy})`);
  } else {
    // 裁剪页 SurfaceView 活跃时 uiautomator dump 可能超时，按屏幕比例兜底点击底部正中黄色确认圆钮
    const sizeStr = adb(["shell", "wm", "size"], serial);
    const m = sizeStr.match(/(\d+)x(\d+)/);
    const w = m ? Number(m[1]) : 1200;
    const h = m ? Number(m[2]) : 2670;
    const cx = Math.round(w * 0.5);
    const cy = Math.round(h * 0.888);
    adb(["shell", "input", "tap", String(cx), String(cy)], serial);
    logStep("tap_提交识题按钮_fallback", "ok", `屏幕比例兜底 (${cx},${cy})`);
  }

  // 7. 等待 AI 拍题结果流式生成完毕（底部出现「接下来这样学」「练相似题」「举一反三」或「个性化总结推荐」，弱网兼容最多 54 秒）
  let resState = null;
  for (let w = 0; w < 45; w++) {
    await sleep(1200);
    try {
      resState = await inspectCurrent(driver);
      if (
        resState.fullBody.includes("接下来这样学") ||
        resState.fullBody.includes("练相似题") ||
        resState.fullBody.includes("举一反三") ||
        resState.fullBody.includes("个性化总结推荐")
      ) {
        logStep("ai_result_ready", "ok", `${resState.url} | ${resState.bodySnippet.slice(0, 80)}`);
        break;
      }
    } catch {}
  }
  await snap("拍题结果页");
  return resState || (await inspectCurrent(driver));
}

/**
 * 清理单题拍题结果页上的浮层/引导（如「1/3」新手引导蒙层、一姐有解卡弹窗），并滚到底部「接下来这样学」。
 */
export async function prepareSingleResultBottom(driver, logStep = () => {}) {
  let st = await inspectCurrent(driver);
  if (st.fullBody.includes("保存有解卡") || st.fullBody.includes("让题说人话")) {
    await driver.cdp.evaluate(`document.querySelector(".yijie-generation-success-close")?.click()`);
    logStep("dismiss_yijie_modal", "ok", "关闭残留一姐有解卡弹窗");
    await sleep(700);
  }
  for (let g = 0; g < 4; g++) {
    st = await inspectCurrent(driver);
    if (st.fullBody.includes("1/3") || st.fullBody.includes("2/3") || st.fullBody.includes("3/3") || st.fullBody.includes("最容易卡住")) {
      await tapViewportByRatio(driver, 0.5, 0.6);
      logStep(`dismiss_guide_overlay_${g + 1}`, "ok", "消掉拍题结果新手引导蒙层");
      await sleep(700);
    } else {
      break;
    }
  }
  await driver.cdp.evaluate(`(() => {
    window.scrollBy(0, window.innerHeight * 4);
    for (const el of document.querySelectorAll("*")) {
      if (el.scrollHeight > el.clientHeight + 50) el.scrollTop = el.scrollHeight;
    }
  })()`);
  await sleep(600);
  return inspectCurrent(driver);
}

/**
 * 确保当前停在单题拍题结果页（含「接下来这样学」）；若不在则自动执行拍单题识题流程。
 */
export async function ensureOnSinglePhotoResult(driver, serial, { photoIndex = 0, logStep = () => {}, snap = async () => {} } = {}) {
  let st = await inspectCurrent(driver);
  const already =
    st.url.includes("/souti/camera") &&
    (st.fullBody.includes("接下来这样学") || st.fullBody.includes("练相似题") || st.fullBody.includes("加入错题本"));
  if (already) {
    logStep("resume_on_paisou_result", "ok", st.url);
    return prepareSingleResultBottom(driver, logStep);
  }
  await pickPhotoAndRecognize(driver, serial, { mode: "拍单题", photoIndex, logStep, snap });
  return prepareSingleResultBottom(driver, logStep);
}

/**
 * 在拍题结果页「接下来这样学」某一行内触发右侧按钮的 DOM click（绕开右下角「三个小秘密」浮层遮挡）。
 */
export async function clickNextStepRowButton(driver, rowKeyword, btnLabels) {
  return driver.cdp.evaluate(`(() => {
    const rowKw = ${JSON.stringify(rowKeyword)};
    const wants = ${JSON.stringify(btnLabels)};
    const rows = Array.from(document.querySelectorAll(".next-steps-row, div, li")).filter((e) => {
      const r = e.getBoundingClientRect();
      const t = (e.innerText || "").replace(/\\s+/g, " ").trim();
      return r.width > 180 && r.height >= 20 && r.height <= 90 && t.includes(rowKw);
    });
    rows.sort((a, b) => (a.getBoundingClientRect().width * a.getBoundingClientRect().height) - (b.getBoundingClientRect().width * b.getBoundingClientRect().height));
    const row = rows[0];
    if (!row) return { found: false, reason: "row_not_found" };
    const btn =
      Array.from(row.querySelectorAll("button")).find((e) => wants.includes((e.innerText || "").replace(/\\s+/g, " ").trim())) ||
      Array.from(row.querySelectorAll("div, span")).find((e) => wants.includes((e.innerText || "").replace(/\\s+/g, " ").trim()));
    if (!btn) return { found: false, reason: "btn_not_found", rowText: (row.innerText || "").replace(/\\s+/g, " ").trim() };
    const label = (btn.innerText || "").replace(/\\s+/g, " ").trim();
    btn.click();
    const r = btn.getBoundingClientRect();
    return { found: true, rowText: (row.innerText || "").replace(/\\s+/g, " ").trim(), text: label, cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
  })()`);
}

/**
 * 执行完 01-05 任一子用例后，统一回退到拍搜单题解析界面（/onion-learning/souti/camera 且底部「接下来这样学」可见），
 * 方便后续用例无缝复用当前拍搜解析页，无需重复拍照识题。
 */
export async function returnToPaisouResult(driver, serial, logStep = () => {}) {
  for (let i = 0; i < 6; i++) {
    let st;
    try {
      st = await inspectCurrent(driver);
    } catch {
      await sleep(800);
      continue;
    }

    // 1. 若盖着一姐有解卡弹窗，直接关闭弹窗
    if (st.fullBody.includes("保存有解卡") || st.fullBody.includes("让题说人话")) {
      await driver.cdp.evaluate(`document.querySelector(".yijie-generation-success-close")?.click()`).catch(() => {});
      logStep("return_close_yijie", "ok", "关闭一姐有解卡弹窗回到拍搜解析页");
      await sleep(700);
      continue;
    }

    // 2. 已回到单题拍搜解析页（含「接下来这样学」或「解题步骤」且不是主页 /souti/home）
    const onResult =
      st.url.includes("/onion-learning/souti/") &&
      !st.url.includes("/souti/home") &&
      (st.fullBody.includes("接下来这样学") || st.fullBody.includes("解题步骤"));
    if (onResult) {
      await prepareSingleResultBottom(driver, () => {});
      logStep("returned_to_paisou_result", "ok", st.url);
      return true;
    }

    // 3. 若在练习页弹出了「确定退出」弹窗，优先点击「退出 / 确定 / 离开」
    let handledModal = false;
    for (const label of ["退出", "确定退出", "离开"]) {
      const hit = await driver.tapByText(label);
      if (hit?.found) {
        logStep(`return_confirm_${label}`, "ok", JSON.stringify(hit));
        handledModal = true;
        await sleep(1200);
        break;
      }
    }
    if (handledModal) continue;

    // 4. 否则按原生返回键退回上一层
    if (serial && serial !== "manual") {
      adb(["shell", "input", "keyevent", "4"], serial);
      logStep(`return_back_${i + 1}`, "ok", `from ${st.url}`);
      await sleep(1300);
    } else {
      break;
    }
  }
  return false;
}
