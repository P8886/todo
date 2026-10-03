# Cloudflare 部署

2026-10-03 已发布到 [Todo](https://todo.552412.workers.dev/setup)，使用 `552412@qq.com` 账号。首次访问创建管理员后即可进入待办界面。

| 项目 | 当前值 |
| --- | --- |
| Worker | `todo` |
| URL | `https://todo.552412.workers.dev` |
| D1 | `todo`，`332700ec-99f3-4eb8-b365-d2c7834198dd` |
| R2 | `todo-assets` |
| Worker 版本 | `ee1df3f3-56d3-45da-92c4-ea3f12b5cef7` |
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

设置目录对齐修复已发布；8 个目录项与右侧区块顺序、点击定位和高亮在本地浏览器验证通过，线上设置资源内容与此次构建一致。

名称登录与独立 Todo Logo 已发布。登录支持现有 `name` 字段或邮箱，名称精确匹配；同名账号使用邮箱登录。登录 schema 10 项、Worker 认证 24 项、前端认证 12 项及 Docker 名称登录/人机验证测试通过；本地浏览器验证两种登录及新 Logo，线上登录界面、新 favicon、名称请求校验与健康检查已验证。

主题按钮已改为深色模式显示太阳、浅色模式显示月亮，跟随系统时按实际主题切换。界面中的旧品牌文案与新云备份默认目录已改为 Todo；已保存的备份路径与旧备份协议标识保留。浏览器主题切换和 16 项云备份 schema 测试通过。
