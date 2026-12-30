/**
 * 零依赖 Chrome DevTools Protocol (CDP) 客户端（基于 Node 24 原生 fetch + WebSocket）。
 * 既可连接本地无头 Chrome，也可通过 `adb forward` 直连安卓真机 WebView：
 *   adb forward tcp:9222 localabstract:webview_devtools_remote_<pid>
 */
import fs from "node:fs";
import path from "node:path";

export async function discoverTarget(cdpUrl, urlIncludes = "") {
  const base = cdpUrl.replace(/\/+$/, "");
  let res = await fetch(`${base}/json/list`).catch(() => null);
  if (!res || !res.ok) {
    res = await fetch(`${base}/json`);
  }
  if (!res.ok) {
    throw new Error(`CDP/WebKit /json 请求失败: HTTP ${res.status} (${base})`);
  }
  const targets = await res.json();
  const pages = targets.filter(
    (t) =>
      t.webSocketDebuggerUrl &&
      (!t.type || t.type === "page") &&
      t.url &&
      t.url !== "about:blank"
  );
  if (!pages.length) {
    throw new Error(`CDP/WebKit 端口未发现可调试页面: ${base}`);
  }
  if (urlIncludes) {
    const matched = pages.find((t) => (t.url || "").includes(urlIncludes));
    if (matched) return matched;
  }
  const visible = pages.find((t) => {
    try {
      return JSON.parse(t.description || "{}").visible === true;
    } catch {
      return false;
    }
  });
  if (visible) return visible;
  // iOS ios_webkit_debug_proxy 无 description.visible，优先非 payment 业务页且取最新打开的 page ID
  const isIosProxy = pages.some((t) => Boolean(t.appId));
  if (isIosProxy) {
    const business = pages.filter((t) => !(t.url || "").includes("/payment/my-tab-rights"));
    const pool = business.length ? business : pages;
    const pageNum = (t) => {
      const m = String(t.webSocketDebuggerUrl || "").match(/\/page\/(\d+)$/);
      return m ? Number(m[1]) : 0;
    };
    pool.sort((a, b) => pageNum(b) - pageNum(a));
    return pool[0];
  }
  return pages[0];
}

export class CdpClient {
  constructor(wsUrl, { protocol = "auto" } = {}) {
    this.wsUrl = wsUrl;
    this.protocol = protocol; // "auto" | "cdp" | "webkit"
    this.webkitTargetId = null;
    this.ws = null;
    this.nextId = 1;
    this.innerNextId = 1;
    this.pending = new Map();
    this.innerPending = new Map();
  }

  async connect() {
    let targetReadyResolve = null;
    const targetReady = new Promise((resolve) => {
      targetReadyResolve = resolve;
    });
    await new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      const onOpen = () => {
        ws.removeEventListener("error", onError);
        resolve();
      };
      const onError = (err) => {
        ws.removeEventListener("open", onOpen);
        reject(new Error(`CDP/WebKit WebSocket 连接失败: ${err?.message || err}`));
      };
      ws.addEventListener("open", onOpen, { once: true });
      ws.addEventListener("error", onError, { once: true });
      ws.addEventListener("message", (event) => {
        const msg = JSON.parse(String(event.data));
        if (msg.method === "Target.targetCreated" && msg.params?.targetInfo?.targetId) {
          this.protocol = "webkit";
          this.webkitTargetId = msg.params.targetInfo.targetId;
          if (targetReadyResolve) {
            targetReadyResolve(this.webkitTargetId);
            targetReadyResolve = null;
          }
          return;
        }
        if (msg.method === "Target.dispatchMessageFromTarget" && msg.params?.message) {
          const inner = JSON.parse(String(msg.params.message));
          if (inner.id && this.innerPending.has(inner.id)) {
            const { resolve: res, reject: rej } = this.innerPending.get(inner.id);
            this.innerPending.delete(inner.id);
            if (inner.error) {
              rej(new Error(`WebKit ${inner.error.code}: ${inner.error.message}`));
            } else {
              res(inner.result);
            }
          }
          return;
        }
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve: res, reject: rej } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) {
            rej(new Error(`CDP ${msg.error.code}: ${msg.error.message}`));
          } else {
            res(msg.result);
          }
        }
      });
      ws.addEventListener("close", () => {
        for (const [, entry] of this.pending) {
          entry.reject(new Error("CDP/WebKit WebSocket 已关闭"));
        }
        this.pending.clear();
        for (const [, entry] of this.innerPending) {
          entry.reject(new Error("WebKit Target WebSocket 已关闭"));
        }
        this.innerPending.clear();
      });
    });

    // 若为 ios_webkit_debug_proxy，连接后会立即下发 Target.targetCreated
    if (this.protocol === "webkit" || this.protocol === "auto") {
      await Promise.race([
        targetReady,
        new Promise((r) => setTimeout(r, this.protocol === "webkit" ? 2000 : 250)),
      ]);
    }
    if (this.webkitTargetId) {
      this.protocol = "webkit";
      await this.send("Runtime.enable").catch(() => {});
      await this.send("Page.enable").catch(() => {});
    } else {
      this.protocol = "cdp";
      await this.send("Page.enable");
      await this.send("Runtime.enable");
    }
  }

  _sendRaw(method, params = {}) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error(`CDP/WebKit 未连接，无法发送 ${method}`));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  send(method, params = {}) {
    if (this.protocol === "webkit" && this.webkitTargetId) {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        return Promise.reject(new Error(`WebKit 未连接，无法发送 ${method}`));
      }
      const innerId = this.innerNextId++;
      return new Promise((resolve, reject) => {
        this.innerPending.set(innerId, { resolve, reject });
        this._sendRaw("Target.sendMessageToTarget", {
          targetId: this.webkitTargetId,
          message: JSON.stringify({ id: innerId, method, params }),
        }).catch((err) => {
          this.innerPending.delete(innerId);
          reject(err);
        });
      });
    }
    return this._sendRaw(method, params);
  }

  async evaluate(expression) {
    const params =
      this.protocol === "webkit"
        ? { expression, returnByValue: true }
        : { expression, returnByValue: true, awaitPromise: true };
    const res = await this.send("Runtime.evaluate", params);
    if (res?.exceptionDetails) {
      const text =
        res.exceptionDetails.exception?.description ||
        res.exceptionDetails.text ||
        "Runtime.evaluate 异常";
      throw new Error(text);
    }
    if (res?.wasThrown) {
      throw new Error(res.result?.description || res.result?.value || "WebKit Runtime.evaluate 异常");
    }
    return res?.result?.value;
  }

  async navigate(url) {
    await this.send("Page.navigate", { url });
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      const state = await this.evaluate("document.readyState").catch(() => "");
      if (state === "complete") return;
      await new Promise((r) => setTimeout(r, 80));
    }
    throw new Error(`页面加载超时: ${url}`);
  }

  async setViewport(width, height, mobile = true) {
    if (this.protocol === "webkit") return;
    await this.send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 2,
      mobile,
    });
  }

  async tapAt(x, y) {
    const px = Math.round(x);
    const py = Math.round(y);
    if (this.protocol === "webkit") {
      await this.evaluate(`(() => {
        const el = document.elementFromPoint(${px}, ${py});
        if (!el) return false;
        const opts = { bubbles: true, cancelable: true, view: window, clientX: ${px}, clientY: ${py} };
        el.dispatchEvent(new MouseEvent("mousedown", opts));
        el.dispatchEvent(new MouseEvent("mouseup", opts));
        el.dispatchEvent(new MouseEvent("click", opts));
        return true;
      })()`);
      return;
    }
    await this.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: px, y: py, radiusX: 4, radiusY: 4, force: 1, id: 1 }],
    });
    await new Promise((r) => setTimeout(r, 35));
    await this.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
  }

  async captureScreenshot(outPath) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    if (this.protocol === "webkit") {
      const vp = await this.evaluate(`({ w: window.innerWidth, h: window.innerHeight })`);
      const res = await this.send("Page.snapshotRect", {
        x: 0,
        y: 0,
        width: vp?.w || 414,
        height: vp?.h || 896,
        coordinateSystem: "Viewport",
      });
      const b64 = String(res?.dataURL || "").replace(/^data:image\/\w+;base64,/, "");
      if (!b64) throw new Error("WebKit Page.snapshotRect 未返回图片数据");
      fs.writeFileSync(outPath, Buffer.from(b64, "base64"));
      return outPath;
    }
    const { data } = await this.send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(outPath, Buffer.from(data, "base64"));
    return outPath;
  }

  close() {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.close();
    }
    this.ws = null;
  }
}
