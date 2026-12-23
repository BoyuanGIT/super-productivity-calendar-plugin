import { test, expect, type Page } from '@playwright/test';

async function snapshot(page: Page) {
  return page.evaluate(() => window.__calendarDebug!.snapshot!());
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('[data-item-id=demo-8]').first()).toBeVisible();
});

test('project and tag selection preserves the draft without creating categories', async ({
  page,
}) => {
  await page.keyboard.press('n');
  await page.locator('[name=title]').fill('项目入口验收');
  await page.locator('[name=notes]').fill('草稿不丢失');
  const before = await snapshot(page);
  await page.locator('[data-action=toggle-project]').click();
  await page.locator('[data-choose-project=design]').click();
  await page.locator('[name=tagIds][value=focus]').check();
  await page.locator('[name=tagIds][value=reading]').check();
  await expect(
    page.locator('[data-action=new-project],[data-action=new-tag],#catalog-dialog'),
  ).toHaveCount(0);
  await expect(page.locator('[name=title]')).toHaveValue('项目入口验收');
  await expect(page.locator('[name=notes]')).toHaveValue('草稿不丢失');
  await expect(page.locator('[name=projectId]')).toHaveValue('design');
  expect(
    await page
      .locator('.picker-symbol .project-swatch')
      .evaluate((node) => getComputedStyle(node).backgroundColor),
  ).toBe('rgb(83, 127, 197)');
  await page.locator('[name=date]').fill('');
  await page.locator('#task-form button[type=submit]').click();
  await expect(page.locator('#task-dialog')).not.toBeVisible();
  const task = Object.values((await snapshot(page)).tasks).find(
    (task) => task.title === '项目入口验收',
  )!;
  expect(task.projectId).toBe('design');
  expect(task.tagIds.sort()).toEqual(['focus', 'reading']);
  expect(task.notes).toBe('草稿不丢失');
  expect(task.dueWithTime).toBeNull();
  expect(task.timeEstimate).toBe(0);
  const after = await snapshot(page);
  expect(Object.keys(after.projects).sort()).toEqual(Object.keys(before.projects).sort());
  expect(after.tags).toEqual(before.tags);
  expect(after.projects.design.theme).toEqual(before.projects.design.theme);
});

test('no-project choice overrides the default and stores the native inbox ID', async ({
  page,
}) => {
  await page.evaluate(() =>
    window.__calendarDebug!.updateConfig!({ tasks: { defaultProjectId: 'work' } }),
  );
  await page.locator('[data-action=refresh]').click();
  await page.keyboard.press('n');
  await expect(page.locator('[name=projectId]')).toHaveValue('work');
  await page.locator('[name=title]').fill('不属于项目的任务');
  await page.locator('[data-action=toggle-project]').click();
  const option = page.locator('[data-choose-project=INBOX_PROJECT]');
  await expect(option).toHaveText('不属于任何项目（进入收件箱）');
  await expect(option).toHaveClass(/unassigned-project/);
  await option.click();
  await expect(page.locator('.picker-toggle')).toHaveText('不属于任何项目（进入收件箱）');
  await expect(page.locator('.picker-symbol svg')).toHaveCount(1);
  await page.locator('[name=date]').fill('');
  await page.locator('#task-form button[type=submit]').click();
  await expect(page.locator('#task-dialog')).not.toBeVisible();
  const task = Object.values((await snapshot(page)).tasks).find(
    (t) => t.title === '不属于项目的任务',
  )!;
  expect(task.projectId).toBe('INBOX_PROJECT');
  expect(task.dueWithTime).toBeNull();
  expect(task.timeEstimate).toBe(0);
});

test('project picker search and cancellation leave the task draft unchanged', async ({
  page,
}) => {
  await page.keyboard.press('n');
  await page.locator('[name=title]').fill('取消分类草稿');
  const before = await snapshot(page);
  const original = await page.locator('[name=projectId]').inputValue();
  await page.locator('[data-action=toggle-project]').click();
  await page.locator('[name=pickerSearch]').fill('收件箱');
  await expect(page.locator('.picker-option')).toHaveCount(1);
  await expect(page.locator('.picker-option')).toHaveText('不属于任何项目（进入收件箱）');
  await page.screenshot({ path: 'test-results/task-project-selection-desktop.png' });
  await page.setViewportSize({ width: 390, height: 844 });
  const label = page.locator('.picker-option .picker-name');
  expect(await label.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  await page.screenshot({ path: 'test-results/task-project-selection-narrow.png' });
  await page.keyboard.press('Escape');
  await expect(page.locator('#task-dialog')).toBeVisible();
  await expect(page.locator('[name=title]')).toHaveValue('取消分类草稿');
  await expect(page.locator('[name=projectId]')).toHaveValue(original);
  expect((await snapshot(page)).projects).toEqual(before.projects);
});

test('inbox is separate and project/tag filters never change placements', async ({
  page,
}) => {
  await expect(page.locator('#project-list [data-project=INBOX_PROJECT]')).toHaveCount(0);
  await expect(page.locator('#primary-filters [data-project=INBOX_PROJECT]')).toHaveText(
    '收件箱',
  );
  const before = await page.evaluate(
    () => window.__calendarDebug!.items().find((i) => i.id === 'demo-8')!.start,
  );
  await page.locator('[data-tag=focus]').click();
  await expect(page.locator('[data-item-id=demo-13]')).toHaveCount(0);
  await expect(page.locator('[data-item-id=demo-8]').first()).toBeVisible();
  await page.locator('#project-list [data-project=work]').click();
  await expect(page.locator('[data-item-id=demo-9]')).toHaveCount(0);
  await page.locator('[data-action=all-tasks]').click();
  await expect(page.locator('[data-item-id=demo-9]').first()).toBeVisible();
  expect(
    await page.evaluate(
      () => window.__calendarDebug!.items().find((i) => i.id === 'demo-8')!.start,
    ),
  ).toBe(before);
});

test('host working hours are read-only and enable flags are reflected live', async ({
  page,
}) => {
  await page.locator('[data-action=settings]').click();
  await expect(page.locator('.host-schedule')).toContainText('09:00–17:00');
  await expect(page.locator('[name=workStart],[name=lunchStart]')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.evaluate(() =>
    window.__calendarDebug!.updateConfig!({
      schedule: {
        isWorkStartEndEnabled: false,
        isLunchBreakEnabled: false,
        workStart: '08:00',
        workEnd: '19:00',
      },
    }),
  );
  await expect(page.locator('.work-boundary')).toHaveCount(0);
  await page.locator('[data-action=settings]').click();
  await expect(page.locator('.host-schedule')).toContainText('未启用');
});

test('grid interval, line style, color and width persist independently from snapping', async ({
  page,
}) => {
  const before = (await snapshot(page)).globalConfig;
  await page.locator('[data-action=settings]').click();
  await page.locator('[name=gridMinutes]').selectOption('15');
  await page.locator('[name=snapMinutes]').selectOption('5');
  await page.locator('[name=gridStyle]').selectOption('solid');
  await page.locator('[name=gridWidth]').fill('2');
  await page.locator('[name=useGridColor]').check();
  await page.locator('[name=gridColor]').fill('#b2bcc7');
  await page.locator('#settings-form button[type=submit]').click();
  await expect(page.locator('#settings-dialog')).not.toBeVisible();
  const style = await page
    .locator('.fc-timegrid-slot-lane')
    .first()
    .evaluate((node) => ({
      width: getComputedStyle(node).borderTopWidth,
      color: getComputedStyle(node).borderTopColor,
    }));
  expect(style.width).toBe('2px');
  expect(style.color).toBe('rgb(178, 188, 199)');
  expect((await snapshot(page)).globalConfig).toEqual(before);
  await page.reload();
  await page.locator('[data-action=settings]').click();
  await expect(page.locator('[name=gridMinutes]')).toHaveValue('15');
  await expect(page.locator('[name=snapMinutes]')).toHaveValue('5');
  await expect(page.locator('[name=gridColor]')).toHaveValue('#b2bcc7');
});

test('hour text is centered on the exact task start boundary', async ({ page }) => {
  await page.locator('[data-view=day]').click();
  const row = page
    .locator('.fc-timegrid-slots tr')
    .filter({ has: page.locator('[data-time="09:00:00"]') })
    .first();
  const label = await row.locator('.fc-timegrid-slot-label-cushion').boundingBox();
  const lane = await row.locator('.fc-timegrid-slot-lane').boundingBox();
  expect(Math.abs(label!.y + label!.height / 2 - lane!.y)).toBeLessThan(2);
  const event = await page.locator('[data-item-id=demo-8]').first().boundingBox();
  expect(Math.abs(event!.y - lane!.y)).toBeLessThan(3);
});

test('month dates are centered and today has a clear stable accent', async ({ page }) => {
  const today = page.locator('.fc-col-header-cell.fc-day-today');
  expect(await today.evaluate((node) => getComputedStyle(node).borderTopWidth)).toBe(
    '3px',
  );
  await page.locator('[data-view=month]').click();
  const cell = page.locator('.fc-daygrid-day.fc-day-today');
  const number = await cell.locator('.fc-daygrid-day-number').boundingBox();
  const box = await cell.boundingBox();
  expect(
    Math.abs(number!.x + number!.width / 2 - (box!.x + box!.width / 2)),
  ).toBeLessThan(2);
  await page.screenshot({ path: 'test-results/acceptance-month-desktop.png' });
});

test('bottom command tooltip stays on screen without expanding the dialog', async ({
  page,
}) => {
  await page.locator('[data-item-id=demo-8] .event-title').first().click();
  const dialog = page.locator('#task-dialog');
  const before = await dialog.evaluate((node) => node.scrollHeight);
  await page.locator('[data-action=delete]').hover();
  await expect(page.locator('#control-tooltip')).toBeVisible();
  expect(await dialog.evaluate((node) => node.scrollHeight)).toBe(before);
  const tip = await page.locator('#control-tooltip').boundingBox();
  expect(tip!.y).toBeGreaterThanOrEqual(0);
  expect(tip!.y + tip!.height).toBeLessThanOrEqual(980);
  await page.screenshot({ path: 'test-results/acceptance-task-tooltip.png' });
});

test('context commands complete, reopen, select native details and confirm deletion', async ({
  page,
}) => {
  const event = page.locator('[data-item-id=demo-20]').first();
  const title = event.locator('.event-title');
  await title.click({ button: 'right' });
  await expect(page.locator('#task-context-menu')).toBeVisible();
  await page.locator('[data-context=complete]').click();
  await expect(event).toHaveClass(/done-event/);
  await title.click({ button: 'right' });
  await page.locator('[data-context=complete]').click();
  await expect(event).not.toHaveClass(/done-event/);
  await title.click({ button: 'right' });
  await expect(page.locator('[data-context=native]')).toHaveText('打开任务详情');
  await page.locator('[data-context=native]').click();
  expect(await page.evaluate(() => window.__calendarDebug!.selectedTask!())).toBe(
    'demo-20',
  );
  await title.click({ button: 'right' });
  await page.locator('[data-context=delete]').click();
  await expect(page.locator('#confirm-dialog')).toBeVisible();
  await page.locator('[data-confirm=no]').click();
  await expect(event).toBeVisible();
  await title.click({ button: 'right' });
  await page.locator('[data-context=delete]').click();
  await page.locator('[data-confirm=yes]').click();
  await expect(event).toHaveCount(0);
});

test('context menu keyboard focus and edit shortcuts work', async ({ page }) => {
  const event = page.locator('[data-item-id=demo-8]').first();
  await event.focus();
  await page.keyboard.press('Shift+F10');
  await expect(page.locator('#task-context-menu')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('[data-context=complete]')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(event).toBeFocused();
  await event.locator('.event-title').click({ button: 'right' });
  await page.locator('[data-context=tags]').click();
  await expect(page.locator('#task-dialog')).toBeVisible();
  await expect(page.locator('[name=tagIds]').first()).toBeFocused();
});

test('English and Chinese choices update all navigation and persist', async ({
  page,
}) => {
  await page.locator('[data-action=settings]').click();
  await page.locator('[name=language]').selectOption('en');
  await page.locator('#settings-form button[type=submit]').click();
  await expect(page.locator('.brand > span')).toHaveText('Calendar');
  await expect(page).toHaveTitle('Calendar');
  await expect(page.locator('[data-action=today]')).toHaveText('Back to today');
  await expect(page.locator('[data-tag=""]')).toHaveText('All tags');
  await page.keyboard.press('n');
  await expect(page.locator('.picker-toggle')).toHaveText('No project (goes to Inbox)');
  await page.keyboard.press('Escape');
  await page.reload();
  await expect(page.locator('.brand > span')).toHaveText('Calendar');
  await page.locator('[data-action=settings]').click();
  await page.locator('[name=language]').selectOption('zh');
  await page.locator('#settings-form button[type=submit]').click();
  await expect(page.locator('.brand > span')).toHaveText('日历');
  await expect(page).toHaveTitle('日历');
  await expect(page.locator('[data-action=arrange]')).toHaveCount(0);
  await expect(page.locator('.fc-timegrid-axis-cushion')).toContainText([
    '未安排具体时间的任务',
  ]);
});

test('a remote tag edit is not overwritten by a stale task draft', async ({ page }) => {
  await page.locator('[data-item-id=demo-8] .event-title').first().click();
  await page.locator('[name=title]').fill('不能覆盖的草稿');
  await page.evaluate(() =>
    window.__calendarDebug!.mutateTask!('demo-8', { tagIds: ['reading'] }),
  );
  await page.locator('#task-form button[type=submit]').click();
  await expect(page.locator('#task-dialog')).toBeVisible();
  await expect(page.locator('#toast')).toContainText('其他地方变更');
  const current = (await snapshot(page)).tasks['demo-8'];
  expect(current.title).toBe('专注：方案整理');
  expect(current.tagIds).toEqual(['reading']);

  // Reopening after conflict must read the fresh task state and allow edits and deletion.
  await page.locator('[data-action=close-task]').click();
  await expect(page.locator('#task-dialog')).toBeHidden();
  await page.locator('[data-item-id=demo-8] .event-title').first().click();
  await expect(page.locator('[name=tagIds][value=reading]')).toBeChecked();
  await page.locator('[name=tagIds][value=focus]').check();
  await page.locator('#task-form button[type=submit]').click();
  await expect(page.locator('#task-dialog')).toBeHidden();
  expect((await snapshot(page)).tasks['demo-8'].tagIds.sort()).toEqual([
    'focus',
    'reading',
  ]);
});

test('applying a tag does not leave stale event state that blocks later edits or deletion', async ({
  page,
}) => {
  await page.locator('[data-item-id=demo-8] .event-title').first().click();
  await page.locator('[name=tagIds][value=focus]').check();
  await page.locator('#task-form button[type=submit]').click();
  await expect(page.locator('#task-dialog')).toBeHidden();
  expect((await snapshot(page)).tasks['demo-8'].tagIds).toEqual(['focus']);

  await page.locator('[data-item-id=demo-8] .event-title').first().click();
  await expect(page.locator('[name=tagIds][value=focus]')).toBeChecked();
  await page.locator('[name=tagIds][value=reading]').check();
  await page.locator('#task-form button[type=submit]').click();
  await expect(page.locator('#task-dialog')).toBeHidden();
  expect((await snapshot(page)).tasks['demo-8'].tagIds.sort()).toEqual([
    'focus',
    'reading',
  ]);

  await page.locator('[data-item-id=demo-8] .event-title').first().click();
  await page.locator('[data-action=delete]').click();
  await page.locator('[data-confirm=yes]').click();
  await expect(page.locator('#task-dialog')).toBeHidden();
  expect((await snapshot(page)).tasks['demo-8']).toBeUndefined();
});

test('clock ticks across work boundaries and tasks never drop classes or flash green bg events', async ({
  page,
}) => {
  await page.evaluate(() => localStorage.clear());
  await page.clock.install({ time: new Date('2026-12-16T08:59:50+08:00') });
  await page.goto('/');
  await expect(page.locator('[data-item-id=demo-8]').first()).toBeVisible();
  await page.evaluate(() =>
    window.__calendarDebug!.mutateTask!('demo-8', { isDone: true }),
  );
  await expect(page.locator('[data-item-id=demo-8]').first()).toHaveClass(/done-event/);

  await page.clock.fastForward('02:00:00');
  await expect(page.locator('.fc-bg-event:not(.work-boundary)')).toHaveCount(0);
  expect(
    await page
      .locator('.fc-bg-event')
      .evaluateAll((nodes) =>
        nodes.every(
          (node) => getComputedStyle(node).backgroundColor === 'rgba(0, 0, 0, 0)',
        ),
      ),
  ).toBe(true);
  await expect(page.locator('[data-item-id=demo-8]').first()).toHaveClass(/done-event/);
});

test('saving a subtask in a project omits projectId and succeeds', async ({ page }) => {
  const today = await page.evaluate(
    async () => (await window.__calendarDebug!.getTask('demo-8'))!.dueWithTime!,
  );
  const subId = await page.evaluate(async (start) => {
    const id = await window.__calendarDebug!.addTask!({
      title: '初始子任务',
      parentId: 'demo-8',
      projectId: 'work',
      timeEstimate: 30 * 60_000,
    });
    await window.__calendarDebug!.mutateTask!(id, {
      dueWithTime: start + 180 * 60_000,
      dueDay: null,
    });
    return id;
  }, today);

  await expect(page.locator(`[data-item-id="${subId}"]`).first()).toBeVisible();
  await page.locator(`[data-item-id="${subId}"] .event-title`).first().click();
  await expect(page.locator('#task-dialog')).toBeVisible();
  await expect(page.locator('#task-form [data-action=toggle-project]')).toBeDisabled();
  await page.locator('#task-form [name=title]').fill('已更新子任务');
  await page.locator('#task-form [name=notes]').fill('子任务备注');
  await page.locator('#task-form button[type=submit]').click();
  await expect(page.locator('#task-dialog')).toBeHidden();
  const updated = (await snapshot(page)).tasks[subId];
  expect(updated.title).toBe('已更新子任务');
  expect(updated.notes).toBe('子任务备注');
  expect(updated.projectId).toBe('work');
});

test('rescheduling shifts remindAt and unscheduling warns when a reminder remains', async ({
  page,
}) => {
  const start = await page.evaluate(
    async () => (await window.__calendarDebug!.getTask('demo-8'))!.dueWithTime!,
  );
  await page.evaluate(async (t) => {
    await window.__calendarDebug!.mutateTask!('demo-8', {
      remindAt: t - 15 * 60_000,
    });
  }, start);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          window.__calendarDebug!.items().find((entry) => entry.taskId === 'demo-8')?.task
            ?.remindAt,
      ),
    )
    .toBe(start - 15 * 60_000);

  await page.locator('[data-item-id=demo-8] .event-title').first().click();
  await page.locator('#task-form [name=time]').fill('14:00');
  await page.locator('#task-form button[type=submit]').click();
  await expect(page.locator('#task-dialog')).toBeHidden();
  const moved = (await snapshot(page)).tasks['demo-8'];
  expect(moved.remindAt).toBe(moved.dueWithTime! - 15 * 60_000);

  await page.locator('[data-item-id=demo-8] .event-title').first().click();
  await page.locator('#task-form [data-action=unschedule]').click();
  await expect(page.locator('#task-dialog')).toBeHidden();
  await expect(page.locator('#toast')).toContainText('原有提醒仍保留');
});

test('DATA_CHANGED refreshes tasks without reloading synced layout keys', async ({
  page,
}) => {
  const readsBefore = await page.evaluate(() => window.__calendarDebug!.syncReads!());
  await page.evaluate(() =>
    window.__calendarDebug!.mutateTask!('demo-8', { title: '计时更新标题' }),
  );
  await expect(page.locator('[data-item-id=demo-8] .event-title').first()).toHaveText(
    '计时更新标题',
  );
  const readsAfter = await page.evaluate(() => window.__calendarDebug!.syncReads!());
  expect(readsAfter).toBe(readsBefore);
});
