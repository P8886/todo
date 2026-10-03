# Todo 迁移记录

源目录：`D:\zSystemFolder\Desktop\_gitHub项目\renewlet`。新目录：`D:\zSystemFolder\Desktop\_gitHub项目\todo`。

基线提交：`10b5b47fe210ba7a8d6627856d56bec3bb29bffc`。本次仅操作新目录，未迁移或连接源项目的真实数据库、上传文件、密钥、生成的 Cloudflare 配置或线上资源。新 Git 仓库没有远程地址；迁移改动未提交。

## 迁移范围与代码依据

| 能力 | 保留的实现 |
| --- | --- |
| 创建、编辑、删除、启停、备注、开始结束日期、今日/周/月/年/全部、搜索、完成记录、分组、逾期显示 | `apps/web/src/pages/tasks.tsx`、`task-form-dialog.tsx`、`task-list-card.tsx` |
| 提醒快捷预设、日期及时间选择、农历、任务完成日期选择、日历展示开关 | 原待办表单、`lib/time/task-reminder-presets.ts`、日期与时间组件 |
| 单次及每日/工作日/周/月/年/自选星期重复、多日选择、逐次完成与撤销 | `packages/shared/src/tasks.ts`、`schemas/tasks.ts`、两种后端 `tasks` 实现 |
| 子任务与逐次子任务完成，清单折叠及进度 | `task-subtask-checklist.tsx`、两种后端 `task-subtasks` / `task_subtasks` |
| 持续提醒、完成后停止、去重、失败渠道重试、历史审计 | 两种后端 `task-notifications` / `task_notifications`，通知渠道、作业及消息存储模块 |
| 中国法定节假日和调休补班，年度获取与持久缓存 | 共享与 Worker `workday-calendar.ts`、Docker `internal/workdaycalendar`、内置 2025/2026 数据、D1 0049 迁移 |
| 桌面月历、手机概览和日程列表、年月切换、当天列表、日历编辑 | 从原日历提取的 `task-calendar.tsx`，保留待办 occurrence 计算与表单交互 |
| 登录、用户管理、邮箱密码、TOTP、恢复码、Passkey、密码重置、Turnstile | 原认证、用户及安全模块；前后端真实接口与字段不变 |
| 主题、颜色、语言、农历、时区、十种通知渠道、渠道测试 | 精简后的设置页，复用原设置保存、凭据草稿、外观与语言预览逻辑 |
| ZIP/JSON 导入、ZIP 导出、云备份、跳过/替换冲突、完成记录恢复 | `task-data-service.ts`、`task-data-panel.tsx`，两种后端原任务备份与恢复实现 |
| 独立运行及部署 | Docker/PocketBase、Worker/D1、Cron、受保护的数据库迁移与部署脚本 |

待办定义、重复计算、完成记录、子任务、通知决策、工作日日历的核心代码继续使用源实现。`(taskId, occurrenceDate)` 仍是完成记录的身份；子任务还包含 `subtaskId`。已有备份的跳过/替换规则、旧格式兼容及备份外任务保留规则继续沿用。

## 产品边界

首页为待办。导航只有待办、日历、设置，另保留必要的登录、安全、用户管理和公开法律文档入口。两套后端不注册订阅 CRUD、统计、公开订阅页、订阅 ICS、AI 订阅识别、媒体管理与旧产品自更新接口。

自动调度保留待办提醒与云备份，不执行订阅续费或订阅提醒。新备份导出任务及设置，导入原 Renewlet 文件时不恢复订阅数据、自定义订阅配置、汇率快照或订阅图片。

保留内部包名、共享类型、完整设置契约、兼容数据库表及历史迁移链，避免擅自重写接口或破坏旧待办备份。它们不作为 Todo 的订阅管理功能提供。

Cloudflare 模板使用 Todo 名称与占位 D1 ID，没有复制源项目的 ignored 配置。Docker 使用独立 `todo-pb-data` 数据卷；本地开发 API 默认 3010、前端默认 5174。

## 验证结果

2026-10-03 已完成以下针对性检查，未执行完整 build：

- 共享待办、工作日、任务备份 schema：20 项通过。
- Worker 待办及工作日：26 项通过；独立路由边界：2 项通过。
- 前端待办服务、Hooks、表单、子任务、提醒预设及 ZIP/JSON 备份：24 项通过。
- Worker 云 ZIP 中的任务定义与完成记录：选定测试通过。
- Docker 待办、任务完成、子任务和任务备份相关 Go 测试通过。
- 两套运行面实际路由清单一致：Go 56、Worker 56；清单导出测试通过。
- 共享、Worker、前端 TypeScript 检查通过；本次修改的前端文件 ESLint 无错误、无警告。
- 用独立临时 PocketBase 数据库运行真实前后端，浏览器验证登录、创建任务/子任务、逐次完成、桌面和手机日历、备份下载/预览/恢复通过；手机 390px 视口无横向溢出。
- 英文界面的新备份控件及全部待办视图中的备注搜索、无匹配结果已验证。
- 浏览器运行验证无页面错误，无订阅管理 API 请求；未发送外部测试通知。
- 检查实际 diff 与新代码接口字段，未新增备用字段或接口别名；`git diff --check` 通过。

没有验证真实通知收件、远程云存储连接、生产 Docker 镜像构建或 Cloudflare 线上部署。本次没有创建或变更线上资源。测试服务已停止；浏览器使用的虚构账户和数据库保留在被 Git 忽略的 `apps/docker-server/.todo-smoke-data` 中，与正式运行目录 `pb_data` 分开。自动审批拒绝删除该临时目录，理由仅为 `blocked by policy`，因此没有强行清理。

运行方式及从原项目恢复数据的步骤见 [README.md](README.md)。

## 后续部署

2026-10-03 按用户后续要求发布到 552412@qq.com 的独立 Cloudflare 资源，并完成生产构建及公开线上入口验证；详见 [DEPLOYMENT.md](DEPLOYMENT.md)。上面的“未执行完整 build / 未部署”描述的是迁移阶段的验证范围。
