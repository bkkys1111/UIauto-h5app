/**
 * 框架级全局弹窗拦截器（与业务用例解耦）。
 * - 硬阻断弹窗（强更 / 账号互踢）：返回 action="block"，由 Runner 归类为 environment_blocked（不当作产品 Bug）。
 * - 可关闭非业务浮层（护眼提醒 / 运营弹窗）：自动关闭并记录干预日志。
 */

const POPUP_CHECK_EXPR = `(() => {
  const force = document.querySelector('[data-popup="force-upgrade"]');
  if (force) {
    return { kind: "force-upgrade", action: "block", reason: "检测到强制升级弹窗，阻断执行（环境/版本问题，非用例失败）" };
  }
  const text = document.body ? document.body.innerText : "";
  if (text.includes("为保证帐号安全，请重新登录") || text.includes("账号在其他设备登录")) {
    return { kind: "session-kicked", action: "block", reason: "检测到账号被互踢登录态失效，阻断执行" };
  }
  const eyeCare = document.querySelector('[data-popup="eye-care"]');
  if (eyeCare) {
    const btn = eyeCare.querySelector('[data-testid="dismiss-eye-care"]') || eyeCare.querySelector("button");
    if (btn) {
      btn.click();
      return { kind: "eye-care", action: "dismissed", reason: "全局拦截器已自动关闭「护眼提醒」蒙层" };
    }
  }
  return { kind: "none", action: "none", reason: "" };
})()`;

export async function runPopupGuard(cdp) {
  return await cdp.evaluate(POPUP_CHECK_EXPR);
}
