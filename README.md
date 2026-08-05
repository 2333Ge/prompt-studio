# Prompt Studio

本地优先的 Prompt 管理工作台，基于 Next.js、Dexie（IndexedDB）、Monaco Editor 与 XRender。

## 功能

- Prompt 增删改查：分类、扁平标签、收藏、评分与备注
- 版本历史：变更说明、差异对比与回滚
- 模板变量：`{{variable}}` 语法，配合 JSON Schema 驱动表单
- 按模型存储 Prompt 结果（文本 + 图片 URL）
- 可选 Cloudflare R2 上传结果图片
- 隐私模式：隐藏开关
- JSON 导入 / 导出
- 翻译辅助：基于 SiliconFlow AI（不持久化）

## 快速开始

```bash
pnpm install
pnpm dev
```

打开 [http://localhost:3000](http://localhost:3000)。

可选：将 `.env.example` 复制为 `.env.local`，填入 `R2_*` 配置，即可启用 Cloudflare R2 图片上传。

## 脚本

- `pnpm dev` - 启动开发服务器
- `pnpm build` - 生产构建
- `pnpm lint` - 运行 ESLint

## 架构

```
UI (Next.js) -> Zustand -> Repository -> Dexie (IndexedDB)
```

产品与设计文档见 `prompt-studio.md`、`deep-research-report.md`。
