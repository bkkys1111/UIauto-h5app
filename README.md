# H5 三端混合自动化 Demo（脚本骨架 + CDP DOM + AI 兜底）

本目录是一个完全独立的零依赖演示工程（使用 Node 24 原生 `WebSocket`/`fetch` + 本地 Google Chrome CDP），不修改现有项目的任何代码或配置。

## 1. 需要提供前端源代码吗？

- **不需要前端源码就能抓 DOM**：只要运行态开启了调试口（PC 浏览器仿真、或预发 Android WebView 开启 `setWebContentsDebuggingEnabled(true)`），通过 CDP 的 `Runtime.evaluate` 即可直接读取真实渲染后的可交互元素、属性、文本和坐标（见 [engine/dom_inspector.mjs](engine/dom_inspector.mjs)）。
- **什么时候需要前端配合**：只有两件轻量事——在核心控件（如公式键盘、图标按钮）上补 `data-testid` / `aria-label`，或需要知道复杂自定义组件（Canvas/SVG）内部业务状态时。

## 2. 目录结构

- `mock_h5_app/index.html`：模拟 H5 练习页（护眼提醒蒙层、强制升级拦截、横竖屏布局切换、公式键盘、前端改版变体 `?variant=mutated`、异步批改回执）。
- `cases/practice_p0.json`：平台无关语义用例（无写死坐标、无 XPath、无 `adb`/`hdc` 命令）。
- `engine/cdp_client.mjs`：零依赖 CDP 客户端（支持本地 Chrome 与安卓 `adb forward`）。
- `engine/dom_inspector.mjs`：运行时 DOM 探针（抓取可交互元素摘要与坐标）。
- `engine/popup_guard.mjs`：全局弹窗拦截器（强更/互踢硬阻断，护眼弹窗自动关闭）。
- `engine/ai_fallback.mjs`：受限 AI 语义兜底 + 定位器自愈缓存（默认离线语义评分器可零密钥运行；设置 `AI_FALLBACK_URL` 与 `AI_FALLBACK_KEY` 即可切换真实 LLM/VLM 接口）。
- `drivers/`：统一驱动契约 `DeviceDriver`（`cdp_dom_driver.mjs` 真执行 + `visual_stub_driver.mjs` 演示 iOS 正式包 / 鸿蒙 Next 复用同一份用例）。
- `engine/runner.mjs`：确定性状态机执行器，产出 `output/demo-report.json`。

## 3. 运行方式

```bash
# 1) 只抓取并打印运行时 DOM 语义摘要（证明无需前端源码）
node h5-hybrid-demo/run_demo.mjs --inspect-only

# 2) 运行全部 4 个演示场景（本地模拟 H5 + 无头 Chrome 真 CDP）
node h5-hybrid-demo/run_demo.mjs
```

### 接入预发/测试 Android 真机 WebView（含真触摸 & 多 WebView 自动追踪）

```bash
# 方式 1：手动转发后只抓当前页面 DOM
adb shell cat /proc/net/unix | grep webview_devtools_remote
adb forward tcp:9222 localabstract:webview_devtools_remote_<PID>
node h5-hybrid-demo/run_demo.mjs --cdp-url=http://127.0.0.1:9222 --inspect-only

# 方式 2：一键直连真机跑「AI定制班」真实链路（自动找设备/PID/多 WebView 切换/dispatchTouchEvent 真触摸）
node h5-hybrid-demo/run_real_ai_class.mjs

# 仅验证当前班课详情页「调整班课」真触摸与退出流程
node h5-hybrid-demo/run_real_ai_class.mjs --verify-adjust
```

## 4. 三端通用架构映射

| 端 | 推荐执行通道 | 备注 |
|---|---|---|
| PC 移动仿真 | `CdpDomDriver`（Playwright / CDP） | 覆盖 ~70% 纯 H5 逻辑，秒级执行 |
| Android 预发/测试 | `CdpDomDriver`（`adb forward` WebView CDP） | 拿真实 DOM + JSBridge |
| Android 线上 / iOS 正式 / 鸿蒙 Next | `VisualVlmDriver`（截屏 + VLM + `adb`/`WDA`/`hdc`） | 复用同一份 `cases/*.json` |
