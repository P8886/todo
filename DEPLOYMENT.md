# Cloudflare 部署

2026-10-03 已发布到 [Todo](https://todo.552412.workers.dev/setup)，使用 `552412@qq.com` 账号。首次访问创建管理员后即可进入待办界面。

| 项目 | 当前值 |
| --- | --- |
| Worker | `todo` |
| URL | `https://todo.552412.workers.dev` |
| D1 | `todo`，`332700ec-99f3-4eb8-b365-d2c7834198dd` |
| R2 | `todo-assets` |
| Worker 版本 | `669ea4ac-e73d-4271-bba0-dccbd19ed03b` |
| 流量 | 100% |
| Cron 配置 | 每分钟 `* * * * *` |

使用 Node 24.19.0 完成 Cloudflare 客户端构建、CSP 与体积检查及 Worker 打包预检。实际发布沿用 `scripts/cloudflare-deploy.ts`，执行完整 D1 迁移、恢复与派生状态保护、数据库契约校验后发布 Worker。

真实资源写入本目录的 ignored `wrangler.generated.jsonc`、`wrangler.maintenance.generated.jsonc`。Wrangler profile `renewlet-552412` 已绑定此目录；凭据只在部署进程内使用，没有写入项目文件。

49 个 D1 迁移已应用。线上 `/api/app/health`、`/api/app/ready`、`/api/app/setup`、`/setup` 返回 200；订阅 API 返回 404。桌面与 390px 手机首次设置页渲染正常，无浏览器错误及横向溢出。

发布时保留首次设置状态，没有创建线上测试账号或发送测试通知。受登录保护的线上待办交互和真实通知收件需要完成首次设置后验证；此前本地浏览器链路与两种后端的待办测试已通过。Cron 已发布配置，配置成功不等于已确认实际提醒送达。

此次资源与原 Renewlet 的 Worker、数据库、R2 及自定义域名完全分开，未修改原服务。

后续发布使用此目录的 generated 配置和现有部署脚本，不使用原 Renewlet 的资源 ID。pnpm 当前版本传递参数的命令是：

```powershell
pnpm run deploy --config wrangler.generated.jsonc --maintenance-config wrangler.maintenance.generated.jsonc
```

远端数据库运维需要有效的认证环境；沿用本次 Wrangler profile 与受保护部署流程。凭据不应保存到 Git 或文档中。
