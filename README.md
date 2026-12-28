# X Batch · AI 创作者本地工作台

帮助 AI 创作者在一套轻量化工作台里完成 **实时热点发现 · 同题多源搜文对比 · 批量备稿与实测沉淀 · 发布排期与复盘**，无需配置付费 API Key，也无需后端数据库。

- 在线预览（GitHub Pages 静态版）：[https://xiaoxiaowen610.github.io/xBatch/](https://xiaoxiaowen610.github.io/xBatch/)
- 完整功能文档：[功能文档.md](./功能文档.md) · [技术方案.md](./技术方案.md) · [测试报告.md](./测试报告.md)

## 核心能力

- **发现页实时上升流**：单排 8 主分类 + 五维筛选 + 8 组公开信源（两小时上升榜、Hacker News 飙升、GitHub 7 天黑马流速、Hugging Face 热门模型与 Spaces、Product Hunt 每日新品、AIHOT 去噪音精选、Claude Code / Codex 官方正式版、17 个精选 RSS），右侧升级为跨源「全网飙升 Top 10」，支持已曝光自动降权、「换一批」与「只看未读」。
- **同题研究工作台**：按话题并行搜索本机灵感、发现池、HN 全文与 GitHub 开源仓库，支持批量提取正文（或手贴摘录）、本机 0 秒干货预扫、一键复制「观点拆解 Prompt 包」并回导 JSON，生成「已有共识 / 核心分歧 / 空白观点 / 推荐最小实测方案」四区面板，直接带着亲测结果起草或归档选题。
- **创作与批量短帖**：单排精简工具栏（短帖 / 长文切换、外露「检查」+ 动态「更多」菜单）、个人规则与错题本、AI 3 帖批量回导、多短帖合成长文与博客 Markdown 导出。
- **今日排期、库存与复盘**：四时段排期、明日三稿、24h 窗口复盘、实验立项与全量 `.json` 备份恢复。

## 本地运行（完整模式，推荐）

```bash
npm ci
npm run dev
```

打开 [http://localhost:5173/#discover](http://localhost:5173/#discover)。

### 本地完整模式 vs GitHub Pages 静态版

| 能力 | 本地运行（`npm run dev`） | GitHub Pages 静态版 |
| --- | --- | --- |
| 数据存储 | 实时落盘到项目内 `./data/`（含可读 Markdown 与原图，已在 `.gitignore` 隔离） | 自动降级到当前浏览器 `localStorage`（支持随时导出全量 `.json` 备份） |
| 实时上升信源 | 两小时上升榜 + 7 路实时源（HN / GitHub / HuggingFace / Product Hunt / AIHOT / 官方版本 / 17 路 RSS） | 两小时上升榜 + 6 路直连（HN 飙升 / GitHub 7 天黑马 / HuggingFace 飙升 / Product Hunt 每日新品 / AIHOT 去噪精选 / 官方版本 + 可跨域 RSS） |
| 同题研究搜文与对比 | 支持自动提取公开网页与 X 原帖 | 支持自动提取 X 原帖，其他网页可用「手贴摘录」 |

## 提取 X 原帖

1. 在「发现 → 导入链接」或「灵感 → 记灵感」粘贴一条或多条公开推文链接，每行一条。勾选自动提取后，点「存入灵感」才会请求 [FxTwitter](https://docs.fxembed.com/api/twitter/operations/2statusid/)。只发送推文 ID，无需密钥。取消勾选可只存链接。请求失败时仍会保存链接与笔记。
2. 已收藏的链接可以点「提取正文」，也可在「同题研究」中批量提取。「两小时上升榜」中的 X 话题会读取关联的样本原帖，保留话题搜索入口。普通搜索链接需要先选一条具体推文。
3. 点「查看正文」可看到原帖作者、时间、原文、图片和视频链接，以及浏览、点赞、评论、转发、收藏和引用。缺失的数字用「—」表示。「刷新互动」会保留修订过的正文，对比上一次采样。要替换正文，请点「重新提取」后确认保存。

每条素材保留最近 100 次采样，随 JSON 备份导出。本地运行时，可在 `data/articles/` 查看正文与最新计数。静态版保存在当前浏览器。打开已保存的正文不会发起请求。两小时榜的定时任务不会读取私人收藏或替这些推文刷新互动。

## 两小时上升榜

在「发现」右侧切换「两小时上升榜」。手机点「热榜」后切换。点进话题可看采样时间、对比变化和原始讨论。在「信源管理」可暂停读取，或刷新最新快照。刷新不会触发额外的云端采集。

- **X 科技圈**使用 [Tech Twitter 公开接口](https://www.techtwitter.com/openapi.json) 的近 24 小时样本，按帖子数取前 50 个话题。保留回看原帖的链接。该样本不代表 X 全站热搜或个人推文增速。[Trends24](https://trends24.in/terms) 限制自动采集，仅提供手动查看入口。
- **Bluesky**读取 [热门话题](https://public.api.bsky.app/xrpc/app.bsky.unspecced.getTrendingTopics?limit=25) 前 25 条，按话题名和描述匹配，比较列表位置。
- **HN**读取 [Top Stories](https://github.com/HackerNews/API) 前 50 条，比较排名、分数和评论数。与实时 HN 信源重合的文章在信息流里只展示一次。

三路都按 AI 和科技关键词筛选，保留原榜位置。首次采集仅显示来源排名。两次采样相隔 30 分钟到 6 小时时，按实际间隔折算排名提升和互动增量。没有可比记录的条目标为新入榜或暂无对照。单源失败时最多沿用 6 小时的历史样本并注明，全部失败时停止写入。Top 10 优先保证来源多样性，再按分数补足。

[GitHub Actions](.github/workflows/rising.yml) 在北京时间每个偶数小时的第 17 分钟计划运行，支持手动运行。首次合入主分支时触发一次。仅向独立的 `trend-data` 分支提交 `rising.json`，不触发 Pages 重建。无需订阅或配置第三方密钥。部署到其他仓库时，设置 `VITE_TRENDS_URL` 指向该仓库可跨域读取的 JSON。

本地默认读取云端快照。要使用本地采样，可在 Node.js 24 下运行以下命令。重复执行第一条命令时会自动读取上次快照。

```bash
npm run trends
VITE_TRENDS_URL=/rising.json npm run dev
```

## 测试与构建

```bash
npm run build
npm test
```
