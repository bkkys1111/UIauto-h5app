# 自动化用例脚本目录（按业务模块分类）

| 目录 | 业务模块 | 已有脚本 / 状态 |
| --- | --- | --- |
| `common/` | 公共底座（设备连接、课后结算弹窗、蓝色一键做对/调试齿轮） | `device_helpers.mjs`、`post_study_popups.mjs`、`quiz_helpers.mjs` |
| `ai_class/` | **AI定制班**（3/3 已真机跑通） | `01_customize_and_exit.mjs`、`02_join_and_early_exit.mjs`、`03_study_video_and_quiz.mjs`、`run_all.mjs`、`README.md` |
| `peiyou/` | **培优课**（6/6 已真机跑通） | `01_zhongkao_round_and_note.mjs` ~ `06_primary_total_review.mjs`、`_peiyou_helpers.mjs`、`run_all.mjs`、`README.md` |
| `paisou/` | **AI拍题精学（拍搜）**（已拆为 6 条独立原子用例） | `_paisou_helpers.mjs`、`01_personalized_recommendation.mjs` ~ `06_multi_photo_search.mjs`、`run_all.mjs`、`README.md` |
| `community/` | **社区（研究员之家）**（1/1 已真机跑通） | `01_post_like_comment_share.mjs`、`run_all.mjs`、`README.md` |
| `task_center/` | **任务中心**（1/1 已真机跑通） | `01_daily_task_reward.mjs`、`run_all.mjs`、`README.md` |

## 常用执行命令

> **冷启动隔离**：每个业务模块的 `run_all.mjs` 启动前都会自动调用 `coldRestartApp()` 杀进程冷启动一次 App，并等待首页 WebView 就绪后再依次执行该模块下各条用例。

```bash
# 一键开启 WEB 调试齿轮（两小时自动关闭后可重新执行）
node h5-hybrid-demo/scripts/common/quiz_helpers.mjs

# 执行各业务模块全套（启动前自动冷启动一次 App）
node h5-hybrid-demo/scripts/ai_class/run_all.mjs
node h5-hybrid-demo/scripts/peiyou/run_all.mjs
node h5-hybrid-demo/scripts/paisou/run_all.mjs
node h5-hybrid-demo/scripts/community/run_all.mjs
node h5-hybrid-demo/scripts/task_center/run_all.mjs

# 执行单条脚本示例
node h5-hybrid-demo/scripts/ai_class/03_study_video_and_quiz.mjs
node h5-hybrid-demo/scripts/peiyou/02_zhongkao_exam.mjs
```
