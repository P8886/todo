/** Local verification only: start the backend with --dir=./.todo-smoke-data, not the normal pb_data directory. */
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1280, height: 900 } });
const page = await context.newPage();
const errors = [];
const unexpectedApiCalls = [];
page.on('pageerror', (error) => errors.push(error.message));
page.on('request', (request) => { const pathname = new URL(request.url()).pathname; if (/^\/api\/.*(?:subscriptions|custom-config|exchange-rate|public-status|api-tokens|media\/)/.test(pathname)) unexpectedApiCalls.push(pathname); });
const origin = 'http://127.0.0.1:5174';
try {
  const setup = await context.request.get(`${origin}/api/app/setup`);
  const setupData = await setup.json();
  if (setupData.data.setupRequired) {
    const created = await context.request.post(`${origin}/api/app/setup`, { headers: { Origin: origin }, data: { name: 'Todo Local Test', email: 'todo-test@example.invalid', password: 'TodoLocalTestOnly-2026!' } });
    assert.equal(created.status(), 201, await created.text());
  }
  await page.goto(`${origin}/login`);
  await page.locator('input[name="account"]').fill('todo-test@example.invalid');
  await page.locator('input[name="password"]').fill('TodoLocalTestOnly-2026!');
  await page.locator('button[type="submit"]').click();
  await page.waitForURL(`${origin}/`);
  await page.getByRole('button', { name: '添加待办', exact: true }).click();
  await page.locator('#task-title').fill('Todo 独立迁移验证');
  await page.locator('#task-notes').fill('待办与子任务的本地运行验证');
  await page.getByRole('button', { name: '添加子任务', exact: true }).click();
  await page.getByRole('dialog').locator('fieldset input').first().fill('验证完成记录');
  await page.getByRole('dialog').locator('button[type="submit"]').click();
  await page.getByText('Todo 独立迁移验证', { exact: true }).first().waitFor();
  const response = await context.request.get(`${origin}/api/app/tasks`);
  const task = (await response.json()).data.tasks.find((item) => item.title === 'Todo 独立迁移验证');
  assert.ok(task);
  const cookies = await context.cookies();
  const csrf = cookies.find((cookie) => cookie.name === 'renewlet_csrf');
  assert.ok(csrf);
  const headers = { Origin: origin, 'X-Renewlet-CSRF': csrf.value };
  const completionDate = task.startDate;
  const subtask = await context.request.put(`${origin}/api/app/tasks/${task.id}/subtasks/${task.subtasks[0].id}/completions/${completionDate}`, { headers });
  assert.equal(subtask.status(), 200, await subtask.text());
  const complete = await context.request.put(`${origin}/api/app/tasks/${task.id}/completions/${completionDate}`, { headers });
  assert.equal(complete.status(), 200, await complete.text());
  const completions = await context.request.get(`${origin}/api/app/tasks/completions`);
  assert.ok((await completions.json()).data.completions.some((item) => item.taskId === task.id && item.occurrenceDate === completionDate));
  const removed = await context.request.get(`${origin}/api/app/subscriptions`);
  assert.equal(removed.status(), 404);
  await page.goto(`${origin}/calendar`);
  await page.getByText('Todo 独立迁移验证', { exact: true }).first().waitFor();
  fs.mkdirSync('tmp/todo-smoke', { recursive: true });
  await page.screenshot({ path: 'tmp/todo-smoke/calendar-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId('calendar-mobile-task-agenda').waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
  await page.screenshot({ path: 'tmp/todo-smoke/calendar-mobile.png', fullPage: true });
  await page.goto(`${origin}/settings#settings-cloud-backup`);
  await page.getByRole('heading', { name: '导入与导出', exact: true }).waitFor();
  await page.getByRole('button', { name: '导出待办备份', exact: true }).waitFor();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出待办备份', exact: true }).click();
  const download = await downloadPromise;
  await download.saveAs('tmp/todo-smoke/export.zip');
  await page.locator('#task-backup-file').setInputFiles('tmp/todo-smoke/export.zip');
  await page.getByRole('button', { name: '预览恢复', exact: true }).click();
  await page.getByRole('button', { name: '确认恢复', exact: true }).click();
  await page.getByText('待办备份已恢复', { exact: true }).waitFor();
  assert.deepEqual(unexpectedApiCalls, []);
  assert.deepEqual(errors, []);
  console.log('PASS: login, task/subtask creation, occurrence completion, independent routes, desktop/mobile calendar, backup download and restore; no subscription API calls or browser errors.');
} catch (error) {
  console.log(JSON.stringify({ errors, unexpectedApiCalls, pageText: (await page.locator('body').innerText()).slice(-2000) }));
  throw error;
} finally {
  await browser.close();
}
