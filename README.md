# X Batch · AI 创作者本地工作台

帮助 AI 创作者在一套轻量化工作台里完成 **实时热点发现 · 同题多源搜文对比 · 批量备稿与实测沉淀 · 发布排期与复盘**，无需配置付费 API Key，也无需后端数据库。

- 在线预览（GitHub Pages 静态版）：[https://xiaoxiaowen610.github.io/xBatch/](https://xiaoxiaowen610.github.io/xBatch/)
- 完整功能文档：[功能文档.md](./功能文档.md) · [技术方案.md](./技术方案.md) · [测试报告.md](./测试报告.md)

## 核心能力

- **发现页实时上升流**：单排 8 主分类 + 五维筛选 + 7 路公开信源（Hacker News 飙升、GitHub 7 天黑马流速、Hugging Face 热门模型与 Spaces、Product Hunt 每日新品、AIHOT 去噪音精选、Claude Code / Codex 官方正式版、17 个精选 RSS），右侧升级为跨源「全网飙升 Top 10」，支持已曝光自动降权、「换一批」与「只看未读」。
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
| 实时上升信源 | 全部 7 路（HN / GitHub / HuggingFace / Product Hunt / AIHOT / 官方版本 / 17 路 RSS） | 6 路直连（HN 飙升 / GitHub 7 天黑马 / HuggingFace 飙升 / Product Hunt 每日新品 / AIHOT 去噪精选 / 官方版本 + 可跨域 RSS） |
| 同题研究搜文与对比 | 完整可用（含自动抓取公开网页正文） | 搜文、干货预扫、观点拆解对比与起草完整可用；网页正文使用「手贴摘录」 |

## 测试与构建

```bash
npm run build
npm test
```
