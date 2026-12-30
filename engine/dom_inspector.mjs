/**
 * 运行时 DOM 探针（无需前端源代码）。
 * 通过 CDP Runtime.evaluate 注入只读脚本，抓取当前页面真实可交互元素的语义摘要与坐标，
 * 既可用于 `--inspect-only` 现场排查，也可直接作为 LLM/VLM 兜底定位的上下文。
 */

const INSPECTOR_EXPR = `(() => {
  function sanitizeUrl(raw) {
    try {
      const u = new URL(raw);
      for (const key of ["token", "session", "userId", "user", "sojumpparm", "oaid", "sn_code"]) {
        if (u.searchParams.has(key)) u.searchParams.set(key, "***");
      }
      return u.toString();
    } catch {
      return String(raw || "").split("?")[0];
    }
  }

  function isVisible(el) {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || parseFloat(style.opacity || "1") === 0) {
      return false;
    }
    return true;
  }

  function hasReactClick(el) {
    for (const k of Object.keys(el)) {
      if (k.startsWith("__reactProps$") || k.startsWith("__reactEventHandlers$")) {
        const props = el[k];
        if (props && (typeof props.onClick === "function" || typeof props.onTouchEnd === "function")) {
          return true;
        }
      }
    }
    return false;
  }

  function isInteractive(el) {
    const tag = el.tagName.toLowerCase();
    if (["button", "a", "input", "textarea", "select"].includes(tag)) return true;
    if (el.getAttribute("role") === "button" || el.getAttribute("data-testid")) return true;
    if (typeof el.onclick === "function" || el.hasAttribute("onclick")) return true;
    if (hasReactClick(el)) return true;
    const style = window.getComputedStyle(el);
    if (style.cursor === "pointer" && el.children.length <= 4) return true;
    // 移动端 H5 常用 div/span + addEventListener，无 cursor:pointer，按视口内紧凑文本节点兜底采集
    // 但跳过直接包裹 button/a/input 的容器 div，避免抢占真实控件的去重槽位
    if (el.querySelector && el.querySelector(":scope > button, :scope > a, :scope > input")) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    const inVp = rect.bottom > 0 && rect.right > 0 && rect.top < window.innerHeight && rect.left < window.innerWidth;
    if (inVp && el.children.length <= 2 && rect.height <= 120 && rect.width <= window.innerWidth * 0.92) {
      const txt = (el.innerText || "").replace(/\\s+/g, " ").trim();
      if (txt && txt.length <= 24) return true;
    }
    return false;
  }

  function buildCssPath(el) {
    if (el.getAttribute("data-testid")) {
      return '[data-testid="' + el.getAttribute("data-testid").replace(/"/g, '\\\\"') + '"]';
    }
    if (el.id) {
      return "#" + CSS.escape(el.id);
    }
    if (typeof el.className === "string" && el.className.trim()) {
      const stableCls = el.className.trim().split(/\\s+/).find((c) => /^[a-zA-Z][\w-]{2,}$/.test(c));
      if (stableCls && document.querySelectorAll("." + CSS.escape(stableCls)).length === 1) {
        return "." + CSS.escape(stableCls);
      }
    }
    const parts = [];
    let cur = el;
    while (cur && cur.nodeType === 1 && cur.tagName.toLowerCase() !== "body" && parts.length < 4) {
      let seg = cur.tagName.toLowerCase();
      const parent = cur.parentElement;
      if (parent) {
        const siblings = Array.from(parent.children).filter((c) => c.tagName === cur.tagName);
        if (siblings.length > 1) {
          seg += ":nth-of-type(" + (siblings.indexOf(cur) + 1) + ")";
        }
      }
      parts.unshift(seg);
      cur = parent;
    }
    return parts.join(" > ");
  }

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const all = Array.from(document.querySelectorAll("*"));
  const seenKeys = new Set();
  const elements = [];
  for (const el of all) {
    if (!isVisible(el) || !isInteractive(el)) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width >= vw * 0.98 && rect.height >= vh * 0.85) continue;
    const inViewport = rect.bottom > 0 && rect.right > 0 && rect.top < vh && rect.left < vw;
    if (!inViewport) continue;
    const text = (el.innerText || el.value || "").replace(/\\s+/g, " ").trim().slice(0, 60);
    const dedupKey = text ? text + "@" + Math.round(rect.x / 12) + "," + Math.round(rect.y / 12) : "";
    if (dedupKey && seenKeys.has(dedupKey)) continue;
    if (dedupKey) seenKeys.add(dedupKey);
    elements.push({
      tag: el.tagName.toLowerCase(),
      role: el.getAttribute("role") || (el.tagName === "BUTTON" ? "button" : (hasReactClick(el) ? "react-clickable" : "")),
      text,
      ariaLabel: (el.getAttribute("aria-label") || "").trim(),
      testId: (el.getAttribute("data-testid") || "").trim(),
      id: (el.id || "").trim(),
      className: typeof el.className === "string" ? el.className.trim().slice(0, 60) : "",
      cssPath: buildCssPath(el),
      rect: {
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      },
      inViewport,
    });
    if (elements.length >= 60) break;
  }

  const bridgeOrientation = window.__APP_BRIDGE__ && window.__APP_BRIDGE__.orientation;
  const orientation = bridgeOrientation || (vw > vh ? "landscape" : "portrait");
  return {
    url: sanitizeUrl(location.href),
    title: document.title,
    viewport: { width: vw, height: vh },
    orientation,
    elementCount: elements.length,
    elements,
  };
})()`;

export async function inspectRuntimeDom(cdp) {
  return await cdp.evaluate(INSPECTOR_EXPR);
}

export function formatDomSummary(snapshot) {
  const lines = [
    `URL: ${snapshot.url}`,
    `标题: ${snapshot.title} | 视口: ${snapshot.viewport.width}x${snapshot.viewport.height} | 方向: ${snapshot.orientation} | 可交互元素: ${snapshot.elementCount}`,
  ];
  for (const el of snapshot.elements) {
    const meta = [];
    if (el.testId) meta.push(`testid=${el.testId}`);
    if (el.id) meta.push(`id=${el.id}`);
    if (el.ariaLabel) meta.push(`aria="${el.ariaLabel}"`);
    if (el.role) meta.push(`role=${el.role}`);
    lines.push(
      `  - <${el.tag}> text="${el.text}" [${meta.join(", ")}] selector=${el.cssPath} @(${el.rect.x},${el.rect.y},${el.rect.width}x${el.rect.height})`
    );
  }
  return lines.join("\n");
}
