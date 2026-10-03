# Todo

从 Renewlet 独立抽出的完整待办项目。前端、API、后台提醒和数据库均在本目录运行，不依赖原项目的运行实例或数据目录。

已部署：[打开 Todo](https://todo.552412.workers.dev/setup)。首次创建管理员后使用；资源及验证记录见 [DEPLOYMENT.md](DEPLOYMENT.md)。

## 功能

- 待办创建、编辑、删除、启停，标题、备注、开始与结束日期。
- 单次、每日、工作日、每周、每月、每年、自选星期重复；保留多星期、多月日、多年度日期规则。
- 按任务及发生日期保存完成记录，支持撤销完成；子任务及其每次完成记录独立持久化。
- 到点提醒、每隔指定分钟重复提醒至完成，通知去重、失败重试、历史记录和渠道测试。
- 今日、本周、本月、本年、全部筛选，标题及备注搜索，逾期提示、同任务记录分组与折叠。
- 桌面及手机待办日历、年月切换、当天列表、日历中编辑、是否显示在日历开关。
- 中国法定节假日跳过、调休补班、年度数据与持久缓存，两套后端与前端共用相同规则。
- 邮箱或名称登录、用户管理、密码重置、TOTP、恢复码、Passkey、访问安全设置。
- 主题、颜色、语言、农历、时区；Telegram、邮件、Webhook、钉钉、企业微信、Bark、NotifyX、Server酱、Discord、PushPlus 等原有通知渠道。
- JSON/ZIP 导入、待办 ZIP 导出、跳过或替换冲突、云备份与恢复、通知凭据的可选导出。

订阅管理、费用统计、公开订阅页、订阅日历订阅源、AI 订阅识别、订阅媒体管理及续费调度不作为 Todo 功能提供。

## 本地运行

需要 Node.js `>=24.19.0 <25` 或 `>=26.5.0 <27`、pnpm `11.20.0`，Docker 后端本地开发还需要 Go（版本见 `apps/docker-server/go.mod`）。

```powershell
cd D:\zSystemFolder\Desktop\_gitHub项目\todo
pnpm install --frozen-lockfile
```

两个终端分别启动：

```powershell
pnpm dev:server
```

```powershell
pnpm dev
```

打开 `http://localhost:5174/setup` 创建本项目管理员。API 默认 `3010`，数据库位于本项目 `apps/docker-server/pb_data`；不与 Renewlet 共用。可用 `VITE_DEV_PROXY_TARGET` 调整前端代理目标。

## Docker

```powershell
docker compose up -d --build
```

默认访问 `http://localhost:3010`，独立数据卷为 `todo-pb-data`。按 `.env.example` 设置邮件、加密密钥及运行参数。

## Cloudflare

复用 Worker/D1 后端、每分钟 Cron 及原有受保护迁移部署流程。`wrangler.jsonc` 的 Worker/D1 名称为 `todo`，R2 为 `todo-assets`，D1 ID 是占位值。部署前创建本项目自己的资源并填写配置；当前独立部署的真实资源记录见 `DEPLOYMENT.md`；实际 generated 配置保留在本目录的 ignored 文件中。

```powershell
pnpm build:cloudflare
pnpm run deploy --config wrangler.generated.jsonc --maintenance-config wrangler.maintenance.generated.jsonc
```

生成配置沿用 `scripts/generate-cloudflare-wrangler-config.ts` 的真实环境变量：`CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_ACCOUNT_ID`、`WORKER_NAME`、`D1_DATABASE_ID`、`R2_BUCKET_NAME`、`CLOUDFLARE_OBSERVABILITY_PROFILE`；设置好后运行 `pnpm cloudflare:config:ci`。不使用原 Renewlet 的线上资源 ID。

## 从 Renewlet 恢复

在原项目导出 ZIP 备份，然后在 Todo 的设置页选择该文件。预览后选择跳过或替换已有待办，再确认恢复。

只恢复 `taskBackup` 中的待办、完成记录、子任务完成记录和文件中的设置。订阅、自定义订阅配置、货币快照与订阅图片不导入；备份未包含的已有待办保留。原项目不发生任何变化。

为保持旧备份和现有接口语义，内部 `@renewlet/*` 包名、认证字段、数据库迁移历史、设置契约及 v1 备份标识继续沿用。兼容表和共享类型不代表提供订阅管理功能。

## 验证

`pnpm test:tasks` 执行待办相关测试，`pnpm typecheck:tasks` 检查两套 TypeScript 运行面。迁移记录见 [MIGRATION.md](MIGRATION.md)。完整 build 和线上部署另行执行。

原实现与本项目遵循 MIT 许可证，保留 [LICENSE](LICENSE)。
