/**
 * 确定性执行引擎（Runner）：
 * 负责流程状态机、每步前全局弹窗拦截、耗时统计、清晰区分 passed / failed / environment_blocked。
 */
import path from "node:path";

export async function runCase(driver, testCase, { scenarioName, url, screenshotDir = null } = {}) {
  const startedAt = Date.now();
  const report = {
    scenario: scenarioName,
    driver: driver.name,
    capabilities: driver.capabilities,
    case_id: testCase.case_id,
    url,
    status: "passed",
    duration_ms: 0,
    ai_calls: 0,
    cache_hits: 0,
    popup_interventions: [],
    steps: [],
    screenshots: [],
    error: null,
  };

  try {
    await driver.open(url);
    for (const step of testCase.steps) {
      const stepStart = Date.now();
      const popup = await driver.checkPopup();
      if (popup.action === "dismissed") {
        report.popup_interventions.push({ before_step: step.id, ...popup });
      } else if (popup.action === "block") {
        report.popup_interventions.push({ before_step: step.id, ...popup });
        report.status = "environment_blocked";
        report.error = popup.reason;
        report.steps.push({
          id: step.id,
          action: step.action,
          status: "blocked",
          duration_ms: Date.now() - stepStart,
          detail: popup.reason,
        });
        break;
      }

      let outcome;
      if (step.action === "assert_text") {
        outcome = await driver.assertText(step.expected_text, step.timeout_ms || 3000);
      } else if (step.action === "wait_orientation") {
        outcome = await driver.waitOrientation(step.expected, step.timeout_ms || 3000);
      } else if (step.action === "tap") {
        outcome = await driver.clickSemantic(step);
      } else {
        throw new Error(`不支持的步骤动作: ${step.action}`);
      }

      if (outcome?.used_ai) report.ai_calls += 1;
      if (outcome?.cache_hit) report.cache_hits += 1;

      if (screenshotDir && (step.id === "S3" || step.id === "S8")) {
        const shotPath = path.join(screenshotDir, `${scenarioName}-${step.id}.png`);
        const saved = await driver.screenshot(shotPath);
        if (saved) report.screenshots.push(saved);
      }

      report.steps.push({
        id: step.id,
        action: step.action,
        target_id: step.target_id || null,
        status: "passed",
        duration_ms: Date.now() - stepStart,
        mode: outcome?.mode || "",
        used_ai: Boolean(outcome?.used_ai),
        cache_hit: Boolean(outcome?.cache_hit),
        selector: outcome?.selector || null,
        detail: outcome?.detail || "",
      });
    }
  } catch (err) {
    report.status = "failed";
    report.error = err?.message || String(err);
  } finally {
    report.duration_ms = Date.now() - startedAt;
  }
  return report;
}
