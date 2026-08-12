# Prompt Studio

本地优先的 Prompt 管理工作台，基于 Next.js、Dexie（IndexedDB）、Monaco Editor 与 XRender；可选切换为 Neon 云端按集合 CRUD。

## 功能

- Prompt 增删改查：分类、扁平标签、收藏、评分与备注
- 版本历史：变更说明、差异对比与回滚
- 模板变量：`{{variable}}` 语法，配合 JSON Schema 驱动表单
- 按模型存储 Prompt 结果（文本 + 图片 URL）
- 可选 Cloudflare R2 上传结果图片
- 隐私模式：隐藏开关
- JSON 导入 / 导出
- 使用云端数据（可选）：开启后按集合 HTTP 读写 Neon（如 Tags 只请求 tags）；关闭回退本地 IndexedDB；需站点密码
- 翻译辅助：基于 SiliconFlow AI（不持久化）

## 快速开始

```bash
pnpm install
pnpm dev
```

打开 [http://localhost:3000](http://localhost:3000)。

可选：将 `.env.example` 复制为 `.env.local`，按需填入：

- `R2_*`：Cloudflare R2 结果图片上传
- `DATABASE_URL`：Neon Postgres（Vercel Marketplace 安装 Neon Free）；Settings 中「使用云端数据」
- `SITE_ACCESS_PASSWORD`：保护 `/api/media/*` 与 `/api/data/*`

## 脚本

- `pnpm dev` - 启动开发服务器
- `pnpm build` - 生产构建
- `pnpm lint` - 运行 ESLint

## 架构

```
本地：UI -> Repository -> Dexie (IndexedDB)
云端：UI -> Repository -> /api/data/:collection -> Neon sync_entities
```

产品与设计文档见 `prompt-studio.md`、`deep-research-report.md`。
