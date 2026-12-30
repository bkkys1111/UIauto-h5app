/**
 * 受限 AI 兜底与定位器自愈缓存（Locator Self-Healing Cache）。
 *
 * 运行策略：
 * 1. 先查持久化缓存（output/locator-cache.json）：命中即走确定性快路径（0 次 AI 调用）。
 * 2. 主定位失效时，抓取实时 DOM 语义摘要（可选附截图路径）交由 AI 选出最佳元素：
 *    - 若配置了 AI_FALLBACK_URL（OpenAI 兼容接口）+ AI_FALLBACK_KEY，则真实调用外部模型。
 *    - 未配置密钥时，使用内置的离线语义评分器演示完整兜底与回写缓存闭环（零依赖可跑）。
 */
import fs from "node:fs";
import path from "node:path";

export class LocatorCache {
  constructor(filePath) {
    this.filePath = filePath;
    this.data = this._load();
  }

  _load() {
    try {
      return JSON.parse(fs.readFileSync(this.filePath, "utf8"));
    } catch {
      return {};
    }
  }

  get(key) {
    return this.data[key] || null;
  }

  set(key, entry) {
    this.data[key] = entry;
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, JSON.stringify(this.data, null, 2));
  }

  clear() {
    this.data = {};
    if (fs.existsSync(this.filePath)) fs.unlinkSync(this.filePath);
  }
}

function offlineSemanticPick(step, domSnapshot) {
  const keywords = (step.keywords || []).map((k) => String(k).toLowerCase());
  const desc = String(step.semantic_description || "").toLowerCase();
  let best = null;
  let bestScore = 0;

  for (const el of domSnapshot.elements || []) {
    const text = (el.text || "").toLowerCase();
    const aria = (el.ariaLabel || "").toLowerCase();
    const hay = `${text} ${aria} ${(el.testId || "").toLowerCase()} ${(el.id || "").toLowerCase()}`;
    let score = 0;
    for (const kw of keywords) {
      if (!kw) continue;
      if (text === kw || aria === kw) score += 60;
      else if (text.includes(kw) || aria.includes(kw)) score += 35;
      else if (hay.includes(kw)) score += 15;
    }
    if (desc.includes("按钮") && (el.tag === "button" || el.role === "button")) score += 10;
    if (desc && text && desc.includes(text)) score += 25;
    if (score > bestScore) {
      bestScore = score;
      best = el;
    }
  }

  if (!best || bestScore < 30) {
    return null;
  }
  const confidence = Math.min(0.99, Number((bestScore / 100).toFixed(2)));
  return {
    selector: best.cssPath,
    matchedElement: { text: best.text, ariaLabel: best.ariaLabel, tag: best.tag, id: best.id },
    confidence,
    provider: "offline-semantic-scorer",
    reason: `离线语义兜底命中 <${best.tag}> "${best.text || best.ariaLabel}" (score=${bestScore})`,
  };
}

async function callOpenAiCompatible(step, domSnapshot, endpoint, apiKey) {
  const model = process.env.AI_FALLBACK_MODEL || "gpt-4o-mini";
  const prompt = [
    "你是 H5 UI 自动化定位自愈助手。请从当前运行时可交互元素列表中选出最符合目标语义的唯一元素，仅返回 JSON：",
    '{"cssPath": "...", "confidence": 0.9, "reason": "..."}',
    `目标语义: ${step.semantic_description || step.target_id}`,
    `关键词: ${(step.keywords || []).join("、")}`,
    "可交互元素摘要:",
    JSON.stringify(domSnapshot.elements.slice(0, 40)),
  ].join("\n");
  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages: [{ role: "user", content: prompt }],
      temperature: 0,
    }),
  });
  if (!res.ok) throw new Error(`AI_FALLBACK HTTP ${res.status}`);
  const data = await res.json();
  const content = data?.choices?.[0]?.message?.content || "";
  const match = content.match(/\{[\s\S]*\}/);
  if (!match) throw new Error("AI_FALLBACK 未返回 JSON");
  const parsed = JSON.parse(match[0]);
  if (!parsed.cssPath) throw new Error("AI_FALLBACK JSON 缺少 cssPath");
  return {
    selector: parsed.cssPath,
    confidence: Number(parsed.confidence || 0.8),
    provider: `remote-llm:${model}`,
    reason: parsed.reason || "远程 LLM 语义定位命中",
  };
}

export async function resolveWithAiFallback(step, domSnapshot, cache, cacheKey) {
  const endpoint = process.env.AI_FALLBACK_URL || "";
  const apiKey = process.env.AI_FALLBACK_KEY || "";
  const picked =
    endpoint && apiKey
      ? await callOpenAiCompatible(step, domSnapshot, endpoint, apiKey)
      : offlineSemanticPick(step, domSnapshot);

  if (!picked) {
    return null;
  }
  cache.set(cacheKey, {
    selector: picked.selector,
    semantic_description: step.semantic_description || "",
    confidence: picked.confidence,
    provider: picked.provider,
    reason: picked.reason,
    healed_at: new Date().toISOString(),
  });
  return picked;
}
