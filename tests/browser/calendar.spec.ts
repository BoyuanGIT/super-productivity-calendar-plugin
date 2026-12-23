import { test, expect, type Page } from '@playwright/test';
import { openFiltersTab } from './helpers';
import type { CalendarItem, Task } from '../../src/types';
import { complementaryShapes } from '../../src/core/engine';
import { chooseView, openSettings } from './helpers';

async function open(page: Page) {
  await page.goto('/');
  await expect(page.locator('.fc-timegrid-event').first()).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => window.__calendarDebug?.items().length || 0))
    .toBeGreaterThan(5);
}
async function item(page: Page, id: string): Promise<CalendarItem> {
  return page.evaluate(
    (id) => window.__calendarDebug!.items().find((item) => item.id === id)!,
    id,
  );
}
async function task(page: Page, id: string): Promise<Task> {
  return page.evaluate(async (id) => (await window.__calendarDebug!.getTask(id))!, id);
}
test.beforeEach(async ({ page }) => open(page));

test('week, day and month views are usable', async ({ page }) => {
  await expect(page.locator('[data-view=week]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('[data-view=day]').click();
  await expect(page.locator('.fc-timeGridDay-view')).toBeVisible();
  await page.locator('[data-view=month]').click();
  await expect(page.locator('.fc-dayGridMonth-view')).toBeVisible();
  await expect(page.locator('.fc-daygrid-day')).toHaveCount(42);
  const headers = await page.locator('.fc-col-header-cell-cushion').allTextContents();
  expect(headers).toHaveLength(7);
  for (const header of headers) expect(header).not.toMatch(/\d/);
  await page.locator('[data-view=week]').click();
  await expect(page.locator('.fc-timeGridWeek-view')).toBeVisible();
});

test('partial overlap uses real complementary clipping with accessible text', async ({
  page,
}) => {
  await page.evaluate(async () => {
    const start = new Date();
    start.setHours(18, 0, 0, 0);
    await window.__calendarDebug!.mutateTask!('demo-8', { dueWithTime: start.getTime() });
    await window.__calendarDebug!.mutateTask!('demo-9', {
      dueWithTime: start.getTime() + 45 * 60_000,
    });
  });
  await page.locator('[data-view=day]').click();
  const event = page.locator('[data-item-id=demo-8]').first();
  await expect(event.locator('.event-time-start')).toHaveText('18:00');
  await expect(async () => {
    await event.scrollIntoViewIfNeeded();
  }).toPass();
  await expect(event).toHaveClass(/stepped/);
  await expect
    .poll(() => event.evaluate((node) => getComputedStyle(node).clipPath))
    .toContain('polygon');
  await expect
    .poll(() => event.evaluate((node) => getComputedStyle(node).clipPath))
    .toContain('50%');
  await expect(event.locator('.event-title')).toHaveText('专注：方案整理');
});

test('each visible stepped segment receives clicks rather than its peer bounding box', async ({
  page,
}) => {
  await page.evaluate(async () => {
    const start = new Date();
    start.setHours(18, 0, 0, 0);
    await window.__calendarDebug!.mutateTask!('demo-8', {
      dueWithTime: start.getTime(),
    });
    await window.__calendarDebug!.mutateTask!('demo-9', {
      dueWithTime: start.getTime() + 45 * 60_000,
    });
  });
  await page.locator('[data-view=day]').click();
  await expect(page.locator('[data-item-id=demo-8] .event-time-start')).toHaveText(
    '18:00',
  );
  const entries = await Promise.all(['demo-8', 'demo-9'].map((id) => item(page, id)));
  const shapes = complementaryShapes(entries);
  for (const entry of entries) {
    const event = page.locator(`[data-item-id="${entry.id}"]`).first();
    await expect(async () => {
      await event.scrollIntoViewIfNeeded();
    }).toPass();
    await expect(event).toHaveClass(/stepped/);
    const box = (await event.boundingBox())!;
    for (const segment of shapes.get(entry.id)!.segments) {
      const point = {
        x: box.x + (box.width * (segment.left + segment.right)) / 2,
        y:
          box.y +
          (box.height * ((segment.start + segment.end) / 2 - entry.start)) /
            (entry.end - entry.start),
      };
      expect(
        await page.evaluate(
          ({ x, y }) =>
            document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-item-id]')
              ?.dataset.itemId,
          point,
        ),
      ).toBe(entry.id);
      await page.mouse.click(point.x, point.y, { button: 'right' });
      await expect(page.locator('#task-context-menu .menu-title')).toHaveText(
        entry.title,
      );
      await page.keyboard.press('Escape');
    }
  }
});

test('completion preserves a dated untimed task in the all-day row across reload', async ({
  page,
}) => {
  const before = await item(page, 'demo-20');
  expect(before.allDay).toBe(true);
  await page.locator('[data-item-id=demo-20] .event-title').first().click();
  await page.locator('[data-action=complete]').click();
  await expect.poll(async () => (await task(page, 'demo-20')).isDone).toBe(true);
  await expect.poll(async () => (await item(page, 'demo-20')).done).toBe(true);
  expect((await item(page, 'demo-20')).allDay).toBe(true);
  expect((await task(page, 'demo-20')).timeEstimate).toBe(0);
  expect((await task(page, 'demo-20')).dueWithTime).toBeNull();
  await page.reload();
  await expect(page.locator('[data-item-id=demo-20]').first()).toHaveClass(/done-event/);
  expect((await item(page, 'demo-20')).allDay).toBe(true);
});

test('completed visibility switch changes only display', async ({ page }) => {
  await openFiltersTab(page);
  await page.locator('#show-completed').uncheck();
  await expect(page.locator('[data-item-id=demo-10]')).toHaveCount(0);
  expect((await task(page, 'demo-10')).isDone).toBe(true);
  await page.locator('#show-completed').check();
  await expect(page.locator('[data-item-id=demo-10]').first()).toBeVisible();
});

test('new title-only inbox task is not silently assigned a time or estimate', async ({
  page,
}) => {
  await expect(page.locator('[data-action=new],[data-action=sync]')).toHaveCount(0);
  await page.keyboard.press('n');
  await page.locator('#task-form [name=title]').fill('验收：只填名称');
  await page.locator('#task-form [name=date]').fill('');
  await page.locator('#task-form button[type=submit]').click();
  await expect(page.locator('#task-dialog')).not.toBeVisible();
  await expect(page.locator('.tray-title', { hasText: '验收：只填名称' })).toBeVisible();
});

test('new dated untimed task lands in the all-day row and stays there on completion', async ({
  page,
}) => {
  const futureDay = await page.evaluate(() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });
  await page.locator(`[data-day="${futureDay}"]`).click();
  await page.keyboard.press('n');
  await page.locator('#task-form [name=title]').fill('验收：日期无时长');
  await page.locator('#task-form [name=date]').fill(futureDay);
  await page.locator('#task-form button[type=submit]').click();
  const event = page.locator('.fc-daygrid-event', { hasText: '验收：日期无时长' });
  await expect(event).toBeVisible();
  const id = await event.getAttribute('data-item-id');
  expect((await item(page, id!)).allDay).toBe(true);
  await event.click();
  await page.locator('[data-action=complete]').click();
  await expect.poll(async () => (await item(page, id!)).done).toBe(true);
  expect((await item(page, id!)).allDay).toBe(true);
});

test('resize alone sets a real estimate and keeps the visible start', async ({
  page,
}) => {
  await page.locator('[data-view=day]').click();
  const event = page.locator('[data-item-id=demo-10]').first();
  await event.scrollIntoViewIfNeeded();
  const before = await item(page, 'demo-10');
  const resizer = event.locator('.fc-event-resizer-end');
  await event.hover({ position: { x: 12, y: 8 } });
  const box = await resizer.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await page.mouse.down();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height + 37, {
    steps: 12,
  });
  await page.mouse.up();
  await expect
    .poll(async () => (await task(page, 'demo-10')).timeEstimate)
    .toBeGreaterThan(0);
  expect((await task(page, 'demo-10')).dueWithTime).toBe(before.start);
});

test('drag writes native start time without faking an estimate, including for completed tasks', async ({
  page,
}) => {
  await page.locator('[data-view=day]').click();
  const event = page.locator('[data-item-id=demo-10]').first();
  await event.scrollIntoViewIfNeeded();
  const before = await item(page, 'demo-10');
  expect(before.done).toBe(true);
  const box = await event.locator('.event-title').boundingBox();
  await page.mouse.move(box!.x + Math.min(20, box!.width / 2), box!.y + box!.height / 2);
  await page.mouse.down();
  await page.mouse.move(box!.x + Math.min(20, box!.width / 2), box!.y + 105, {
    steps: 16,
  });
  await page.mouse.up();
  await expect
    .poll(async () => (await task(page, 'demo-10')).dueWithTime)
    .not.toBe(before.start);
  expect((await task(page, 'demo-10')).timeEstimate).toBe(0);
  expect((await task(page, 'demo-10')).isDone).toBe(true);
});

test('settings persist overlap and density while theme follows system color scheme', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.locator('[data-action=settings]').click();
  await expect(page.locator('[name=theme]')).toHaveCount(0);
  await page.locator('[name=overlap]').selectOption('columns');
  await page.locator('[name=density]').selectOption('compact');
  await page.locator('#settings-form button[type=submit]').click();
  await expect(page.locator('[data-item-id=demo-8]').first()).not.toHaveClass(/stepped/);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('html')).toHaveAttribute('data-density', 'compact');
});

test('recurrence preview editing does not manufacture real tasks', async ({ page }) => {
  const preview = page.locator('.preview-event').first();
  await preview.click();
  await expect(page.locator('#series-dialog')).toBeVisible();
  await page.locator('[name=isPaused]').check();
  await page.locator('#series-form button[type=submit]').click();
  await expect(page.locator('.preview-event')).toHaveCount(0);
});

test('dragging an all-day task into the time grid schedules a specific start time', async ({
  page,
}) => {
  await page.locator('[data-view=day]').click();
  const event = page.locator('[data-item-id=demo-20]').first();
  await expect(event).toBeVisible();
  const lane = page.locator('.fc-timegrid-slot-lane[data-time="10:00:00"]');
  await lane.scrollIntoViewIfNeeded();
  const box = (await event.boundingBox())!;
  const target = (await lane.boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x + 80, target.y + 8, { steps: 14 });
  await page.mouse.up();
  await expect.poll(async () => (await task(page, 'demo-20')).dueWithTime).not.toBeNull();
  expect((await task(page, 'demo-20')).timeEstimate).toBe(0);
});

test('keyboard opens task editor and switches views', async ({ page }) => {
  await page.keyboard.press('1');
  await expect(page.locator('.fc-timeGridDay-view')).toBeVisible();
  await page.keyboard.press('n');
  await expect(page.locator('#task-dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#task-dialog')).not.toBeVisible();
});

test('desktop and narrow screenshots have no page overflow or runtime errors', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.screenshot({
    path: 'test-results/acceptance-week-desktop.png',
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await chooseView(page, 'day');
  await expect(page.locator('.fc-timeGridDay-view')).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  ).toBe(true);
  await page.screenshot({
    path: 'test-results/acceptance-day-mobile.png',
    fullPage: true,
  });
  await openSettings(page);
  const box = await page.locator('#settings-dialog').boundingBox();
  expect(box!.width).toBeLessThanOrEqual(390);
  await page.screenshot({ path: 'test-results/acceptance-settings-mobile.png' });
  expect(errors).toEqual([]);
});
