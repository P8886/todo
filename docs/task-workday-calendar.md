# 工作日待办

`weekdays` 按中国大陆法定日历执行：法定假期跳过，调休补班正常生成待办并发送提醒。每日、指定星期、每月和每年重复规则不受影响。

数据源：[chinese-holidays-data](https://github.com/bastengao/chinese-holidays-data)，全年 JSON 地址为 `https://raw.githubusercontent.com/bastengao/chinese-holidays-data/master/data/{year}.json`。

内置 2025、2026 年已公布日历，前端与两种后端共用相同数据。其他年份按需获取整年数据：Cloudflare 存入 D1，Docker 存入 PocketBase 数据目录的 `china-workday-calendar.json`，重启后继续使用。接口超时为 3 秒；尚未公布或请求失败的年份暂按周一至周五判断，每天重试。

后端返回工作日待办时携带 `workdayCalendar` 日期例外，保证前端列表、日历、下一次发生日期和后端提醒一致。仅工作日待办携带该字段，无需修改现有待办。

内置原始数据位于 `packages/shared/data/china-workdays.json` 和 `apps/docker-server/internal/workdaycalendar/china-workdays.json`，更新时同步两份；共享测试校验两份数据完全一致。

Cloudflare 更新需要应用 `0049_workday_calendar_cache.sql` 数据库迁移。
