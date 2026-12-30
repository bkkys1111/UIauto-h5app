/**
 * CDP DOM 驱动：用于 PC 移动仿真与预发 Android WebView（adb forward）。
 * 定位策略：主 selector_hint（快路径） → 缓存自愈 selector（0 AI 调用） → 运行时 DOM 语义 AI 兜底并回写缓存。
 */
import { DeviceDriver } from "./base.mjs";
import { CdpClient, discoverTarget } from "../engine/cdp_client.mjs";
import { inspectRuntimeDom } from "../engine/dom_inspector.mjs";
import { runPopupGuard } from "../engine/popup_guard.mjs";
import { resolveWithAiFallback } from "../engine/ai_fallback.mjs";

export class CdpDomDriver extends DeviceDriver {
  constructor(cdp, { cache, cacheScope = "default", cdpUrl = "", useRealTouch = false } = {}) {
    super("cdp-dom-driver", { dom: true, cdp: true, visual: true });
    this.cdp = cdp;
    this.cache = cache;
    this.cacheScope = cacheScope;
    this.cdpUrl = cdpUrl;
    this.useRealTouch = useRealTouch;
  }

  /** 多 WebView 场景（如 Android WebAutoActivity 切换）自动切到当前 visible=true 的目标页。 */
  async syncActiveTarget() {
    if (!this.cdpUrl) return null;
    const target = await discoverTarget(this.cdpUrl);
    if (!this.cdp || this.cdp.wsUrl !== target.webSocketDebuggerUrl) {
      if (this.cdp) this.cdp.close();
      this.cdp = new CdpClient(target.webSocketDebuggerUrl);
      await this.cdp.connect();
    }
    return target;
  }

  async open(url) {
    await this.cdp.setViewport(390, 844, true);
    await this.cdp.navigate(url);
  }

  async checkPopup() {
    return await runPopupGuard(this.cdp);
  }

  async getOrientation() {
    return await this.cdp.evaluate(
      `(window.__APP_BRIDGE__ && window.__APP_BRIDGE__.orientation) || (window.innerWidth > window.innerHeight ? "landscape" : "portrait")`
    );
  }

  async waitOrientation(expected, timeoutMs = 3000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const current = await this.getOrientation();
      if (current === expected) {
        if (expected === "landscape") {
          await this.cdp.setViewport(844, 390, true);
        } else {
          await this.cdp.setViewport(390, 844, true);
        }
        // 等两帧渲染稳定，避免旋转动画半途中误点
        await this.cdp.evaluate(
          `new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))`
        );
        const vp = await this.cdp.evaluate(
          `({ width: window.innerWidth, height: window.innerHeight })`
        );
        return { mode: "dom_orientation_sync", orientation: current, viewport: vp };
      }
      await new Promise((r) => setTimeout(r, 80));
    }
    throw new Error(`等待方向切换超时: expected=${expected}`);
  }

  async _tryClickSelector(selector) {
    await this.syncActiveTarget();
    const expr = `(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return { found: false };
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return { found: false, reason: "invisible" };
      if (rect.top < 0 || rect.bottom > window.innerHeight || rect.left < 0 || rect.right > window.innerWidth) {
        el.scrollIntoView({ block: "center", inline: "nearest" });
      }
      const r2 = el.getBoundingClientRect();
      const textBefore = (el.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 40);
      const useTouch = ${JSON.stringify(Boolean(this.useRealTouch))};
      if (!useTouch) {
        el.click();
      }
      return {
        found: true,
        tag: el.tagName.toLowerCase(),
        text: textBefore,
        selector: ${JSON.stringify(selector)},
        cx: r2.left + r2.width / 2,
        cy: r2.top + r2.height / 2,
        useTouch,
      };
    })()`;
    const hit = await this.cdp.evaluate(expr);
    if (hit?.found && hit.useTouch) {
      await this.cdp.tapAt(hit.cx, hit.cy);
    }
    return hit;
  }

  async tapByText(label, { preferTags = ["button", "[role=button]", "a", "li", "p", "div", "span"] } = {}) {
    await this.syncActiveTarget();
    const expr = `(() => {
      const tags = ${JSON.stringify(preferTags)};
      const want = ${JSON.stringify(label)};
      let picked = null;
      for (const sel of tags) {
        const matches = Array.from(document.querySelectorAll(sel)).filter((e) => {
          const r = e.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0) return false;
          const st = window.getComputedStyle(e);
          if (st.display === "none" || st.visibility === "hidden" || parseFloat(st.opacity || "1") === 0) return false;
          if (String(e.className || "").includes("hidden")) return false;
          if (e.disabled || String(e.className || "").includes("disabled")) return false;
          return (e.innerText || "").replace(/\\s+/g, " ").trim() === want;
        });
        if (matches.length) {
          matches.sort((a, b) => {
            const ra = a.getBoundingClientRect();
            const rb = b.getBoundingClientRect();
            return (ra.width * ra.height) - (rb.width * rb.height);
          });
          picked = matches[0];
          break;
        }
      }
      if (!picked) return { found: false };
      const r0 = picked.getBoundingClientRect();
      if (r0.top < 0 || r0.bottom > window.innerHeight || r0.left < 0 || r0.right > window.innerWidth) {
        picked.scrollIntoView({ block: "center", inline: "nearest" });
      }
      const r2 = picked.getBoundingClientRect();
      return {
        found: true,
        tag: picked.tagName.toLowerCase(),
        text: want,
        cx: r2.left + r2.width / 2,
        cy: r2.top + r2.height / 2,
      };
    })()`;
    const hit = await this.cdp.evaluate(expr);
    if (!hit?.found) return hit;
    await this.cdp.tapAt(hit.cx, hit.cy);
    return hit;
  }

  async clickSemantic(step) {
    const cacheKey = `${this.cacheScope}:${step.target_id}`;

    // 1. 快路径：用例自带主 selector_hint
    if (step.selector_hint) {
      const hit = await this._tryClickSelector(step.selector_hint);
      if (hit?.found) {
        return {
          mode: "dom_fast_path",
          used_ai: false,
          cache_hit: false,
          selector: hit.selector,
          detail: `主定位命中 <${hit.tag}> "${hit.text}"`,
        };
      }
    }

    // 2. 缓存快路径：上一次 AI 自愈后回写的选择器（0 次 AI 调用）
    const cached = this.cache?.get(cacheKey);
    if (cached?.selector) {
      const hit = await this._tryClickSelector(cached.selector);
      if (hit?.found) {
        return {
          mode: "dom_healed_cache_hit",
          used_ai: false,
          cache_hit: true,
          selector: hit.selector,
          detail: `命中自愈缓存 ${hit.selector}（0 次 AI 调用）`,
        };
      }
    }

    // 3. AI 兜底：抓取实时 DOM 语义摘要 → 选出最佳元素 → 回写缓存并点击
    const domSnapshot = await inspectRuntimeDom(this.cdp);
    const healed = await resolveWithAiFallback(step, domSnapshot, this.cache, cacheKey);
    if (!healed) {
      throw new Error(`主定位与 AI 语义兜底均未找到目标: ${step.target_id} (${step.semantic_description || ""})`);
    }
    const hit = await this._tryClickSelector(healed.selector);
    if (!hit?.found) {
      throw new Error(`AI 兜底返回的选择器无法点击: ${healed.selector}`);
    }
    return {
      mode: "ai_fallback_healed",
      used_ai: true,
      cache_hit: false,
      selector: healed.selector,
      provider: healed.provider,
      confidence: healed.confidence,
      detail: `${healed.reason}，已回写缓存`,
    };
  }

  async assertText(expectedText, timeoutMs = 3000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const found = await this.cdp.evaluate(
        `Boolean(document.body && document.body.innerText.includes(${JSON.stringify(expectedText)}))`
      );
      if (found) {
        return { mode: "dom_text_assert", expected_text: expectedText, detail: `文本断言通过: "${expectedText}"` };
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`等待文本超时: "${expectedText}"`);
  }

  async screenshot(outPath) {
    return await this.cdp.captureScreenshot(outPath);
  }

  async inspectDom() {
    return await inspectRuntimeDom(this.cdp);
  }
}
