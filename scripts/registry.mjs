/**
 * 统一用例注册表（供 CLI `yc-h5` 与调度脚本共享）。
 * 每个模块与用例均支持短名、完整名或 `模块/序号` 方式匹配，按需懒加载脚本。
 */
import path from "node:path";
import { fileURLToPath } from "node:url";

import { OUT_DIR } from "./common/device_helpers.mjs";

const SCRIPTS_DIR = path.dirname(fileURLToPath(import.meta.url));

export const MODULES = [
  {
    key: "ai_class",
    orderKey: "01_ai_class",
    label: "AI定制班",
    aliases: ["ai", "ai_class", "01_ai_class", "定制班"],
    cases: [
      {
        num: "01",
        name: "01_customize_and_exit",
        title: "完成 AI 定制班定制后退出计划",
        script: path.join(SCRIPTS_DIR, "ai_class/01_customize_and_exit.mjs"),
        shotDir: path.join(OUT_DIR, "ai-class-01-customize-screenshots"),
      },
      {
        num: "02",
        name: "02_join_and_early_exit",
        title: "加入推荐班课并提前退出班课",
        script: path.join(SCRIPTS_DIR, "ai_class/02_join_and_early_exit.mjs"),
        shotDir: path.join(OUT_DIR, "ai-class-02-join-exit-screenshots"),
      },
      {
        num: "03",
        name: "03_study_video_and_quiz",
        title: "定制班视频拖拽完播与一键做对答题",
        script: path.join(SCRIPTS_DIR, "ai_class/03_study_video_and_quiz.mjs"),
        shotDir: path.join(OUT_DIR, "ai-class-03-study-flow-screenshots"),
      },
    ],
  },
  {
    key: "peiyou",
    orderKey: "02_peiyou",
    label: "培优课",
    aliases: ["py", "peiyou", "02_peiyou", "培优", "培优课"],
    cases: [
      {
        num: "01",
        name: "01_zhongkao_round_and_note",
        title: "新中考培优轮次切换与学案下载",
        script: path.join(SCRIPTS_DIR, "peiyou/01_zhongkao_round_and_note.mjs"),
        shotDir: path.join(OUT_DIR, "real-zhongkao-screenshots"),
      },
      {
        num: "02",
        name: "02_zhongkao_exam",
        title: "二轮复习中考真题试卷交卷与完成状态核对",
        script: path.join(SCRIPTS_DIR, "peiyou/02_zhongkao_exam.mjs"),
        shotDir: path.join(OUT_DIR, "real-zhongkao-exam-screenshots"),
      },
      {
        num: "03",
        name: "03_zhongkao_course_video_quiz",
        title: "二轮复习课程视频完播、答题与结课弹窗",
        script: path.join(SCRIPTS_DIR, "peiyou/03_zhongkao_course_video_quiz.mjs"),
        shotDir: path.join(OUT_DIR, "peiyou-03-zhongkao-course-screenshots"),
      },
      {
        num: "04",
        name: "04_zhongkao_ai_diagnosis",
        title: "新中考培优 AI 复习诊断与解析查看",
        script: path.join(SCRIPTS_DIR, "peiyou/04_zhongkao_ai_diagnosis.mjs"),
        shotDir: path.join(OUT_DIR, "peiyou-04-zhongkao-ai-diagnosis-screenshots"),
      },
      {
        num: "05",
        name: "05_zhongkao_new_type_practice",
        title: "新中考新题型练习答题与查看解析",
        script: path.join(SCRIPTS_DIR, "peiyou/05_zhongkao_new_type_practice.mjs"),
        shotDir: path.join(OUT_DIR, "peiyou-05-zhongkao-practice-screenshots"),
      },
      {
        num: "06",
        name: "06_primary_total_review",
        title: "小学数学总复习课程学习",
        script: path.join(SCRIPTS_DIR, "peiyou/06_primary_total_review.mjs"),
        shotDir: path.join(OUT_DIR, "peiyou-06-primary-total-review-screenshots"),
      },
    ],
  },
  {
    key: "paisou",
    orderKey: "03_paisou",
    label: "拍搜（AI拍题精学）",
    aliases: ["ps", "paisou", "03_paisou", "拍搜"],
    cases: [
      {
        num: "01",
        name: "01_personalized_recommendation",
        title: "单题拍搜个性化总结推荐查看、学习与答题",
        script: path.join(SCRIPTS_DIR, "paisou/01_personalized_recommendation.mjs"),
        shotDir: path.join(OUT_DIR, "paisou-01-personalized-rec-screenshots"),
      },
      {
        num: "02",
        name: "02_similar_question_practice",
        title: "单题拍搜练相似题答题",
        script: path.join(SCRIPTS_DIR, "paisou/02_similar_question_practice.mjs"),
        shotDir: path.join(OUT_DIR, "paisou-02-similar-practice-screenshots"),
      },
      {
        num: "03",
        name: "03_add_to_wrong_book",
        title: "单题拍搜加入错题本并校验已加入",
        script: path.join(SCRIPTS_DIR, "paisou/03_add_to_wrong_book.mjs"),
        shotDir: path.join(OUT_DIR, "paisou-03-wrong-book-screenshots"),
      },
      {
        num: "04",
        name: "04_yijie_save_card",
        title: "单题拍搜一姐有解卡保存校验",
        script: path.join(SCRIPTS_DIR, "paisou/04_yijie_save_card.mjs"),
        shotDir: path.join(OUT_DIR, "paisou-04-yijie-save-card-screenshots"),
      },
      {
        num: "05",
        name: "05_analogous_practice",
        title: "单题拍搜举一反三（条件触发，无入口则跳过）",
        script: path.join(SCRIPTS_DIR, "paisou/05_analogous_practice.mjs"),
        shotDir: path.join(OUT_DIR, "paisou-05-analogous-screenshots"),
      },
      {
        num: "06",
        name: "06_multi_photo_search",
        title: "拍整页多题框选加号并切换到第 2 题",
        script: path.join(SCRIPTS_DIR, "paisou/06_multi_photo_search.mjs"),
        shotDir: path.join(OUT_DIR, "paisou-06-multi-photo-search-screenshots"),
      },
    ],
  },
  {
    key: "community",
    orderKey: "04_community",
    label: "社区（研究员之家）",
    aliases: ["cm", "community", "04_community", "社区"],
    cases: [
      {
        num: "01",
        name: "01_post_like_comment_share",
        title: "研究员之家帖子点赞、生成分享图与评论",
        script: path.join(SCRIPTS_DIR, "community/01_post_like_comment_share.mjs"),
        shotDir: path.join(OUT_DIR, "community-01-post-like-share-screenshots"),
      },
    ],
  },
  {
    key: "task_center",
    orderKey: "05_task_center",
    label: "任务中心",
    aliases: ["tc", "task", "task_center", "05_task_center", "任务"],
    cases: [
      {
        num: "01",
        name: "01_daily_task_reward",
        title: "日常任务领取与定制任务页切换校验",
        script: path.join(SCRIPTS_DIR, "task_center/01_daily_task_reward.mjs"),
        shotDir: path.join(OUT_DIR, "task-center-01-daily-reward-screenshots"),
      },
    ],
  },
];

export function findModule(token) {
  const norm = String(token || "").trim().toLowerCase();
  return MODULES.find((m) => m.key === norm || m.orderKey === norm || m.aliases.includes(norm)) || null;
}

/**
 * 解析 CLI 目标参数（如 `all`、`peiyou`、`peiyou/02`、`paisou/06_multi_photo_search`），
 * 返回按模块分组的执行计划 `[{ module, cases: [...] }]`。
 */
export function resolveTargets(targets = []) {
  const list = targets.length ? targets : ["all"];
  const selected = new Map(); // moduleKey -> Map(caseName -> caseObj)

  const addCase = (mod, c) => {
    if (!selected.has(mod.key)) selected.set(mod.key, new Map());
    selected.get(mod.key).set(c.name, c);
  };

  for (const raw of list) {
    const token = String(raw || "").trim();
    if (!token) continue;
    if (token.toLowerCase() === "all") {
      for (const mod of MODULES) {
        for (const c of mod.cases) addCase(mod, c);
      }
      continue;
    }

    // 1. 直接匹配模块名
    const directMod = findModule(token);
    if (directMod) {
      for (const c of directMod.cases) addCase(directMod, c);
      continue;
    }

    // 2. 匹配 `模块/用例`（如 `peiyou/02`、`peiyou/02_zhongkao_exam`、`paisou/6`）
    if (token.includes("/") || token.includes(":")) {
      const [modPart, casePartRaw] = token.split(/[/:]/, 2);
      const mod = findModule(modPart);
      if (!mod) {
        throw new Error(`未知模块 "${modPart}"（目标: ${token}），可运行 \`yc-h5 list\` 查看全部模块与用例`);
      }
      const casePart = casePartRaw.trim().toLowerCase();
      const numPadded = /^\d+$/.test(casePart) ? casePart.padStart(2, "0") : "";
      const hit = mod.cases.find(
        (c) =>
          c.name.toLowerCase() === casePart ||
          c.num === numPadded ||
          c.name.toLowerCase().startsWith(`${numPadded}_`) ||
          c.name.toLowerCase().includes(casePart),
      );
      if (!hit) {
        throw new Error(`模块 "${mod.key}" 下未找到用例 "${casePartRaw}"，可运行 \`yc-h5 list --module ${mod.key}\` 查看`);
      }
      addCase(mod, hit);
      continue;
    }

    // 3. 按完整用例名或唯一子串全局匹配
    const lower = token.toLowerCase();
    const hits = [];
    for (const mod of MODULES) {
      for (const c of mod.cases) {
        if (c.name.toLowerCase() === lower || c.name.toLowerCase().includes(lower)) {
          hits.push({ mod, c });
        }
      }
    }
    if (hits.length === 1) {
      addCase(hits[0].mod, hits[0].c);
      continue;
    }
    if (hits.length > 1) {
      const names = hits.map((h) => `${h.mod.key}/${h.c.name}`).join(", ");
      throw new Error(`目标 "${token}" 匹配到多个用例（${names}），请指定更精确的名称或加模块前缀`);
    }
    throw new Error(`未识别的目标 "${token}"，可运行 \`yc-h5 list\` 查看全部可用模块与用例`);
  }

  // 保持 MODULES 既定顺序输出
  const plan = [];
  for (const mod of MODULES) {
    const map = selected.get(mod.key);
    if (map && map.size > 0) {
      plan.push({ module: mod, cases: Array.from(map.values()) });
    }
  }
  return plan;
}
