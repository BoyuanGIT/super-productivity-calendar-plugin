import { expect, test, type Page, type Locator } from '@playwright/test';
import { VIEW_MODE_KEY } from '../../src/core/view-state';
import { chooseView, openFiltersTab } from './helpers';

async function open(page: Page, time = '17:00:00') {
  await page.clock.setFixedTime(new Date(`2026-12-11T${time}+08:00`));
  await page.goto('/');
  await expect
    .poll(() => page.evaluate(() => window.__calendarDebug?.items().length || 0))
    .toBeGreaterThan(5);
}

async function position(page: Page, minutes: number) {
  return page.locator('.fc-timegrid-body').evaluate((body, minutes) => {
    const scroller = body.closest<HTMLElement>('.fc-scroller')!;
    const lanes = [...body.querySelectorAll<HTMLElement>('.fc-timegrid-slot-lane')];
    const row = lanes[Math.min(lanes.length - 1, Math.floor(minutes / 30))];
    const box = row.getBoundingClientRect();
    return {
      ratio:
        (box.top +
          (minutes / 30 - Math.floor(minutes / 30)) * box.height -
          scroller.getBoundingClientRect().top) /
        scroller.clientHeight,
      scroll: scroller.scrollTop,
      height: scroller.clientHeight,
      scrollHeight: scroller.scrollHeight,
    };
  }, minutes);
}

async function centered(page: Page, minutes: number) {
  await expect(async () => {
    const value = await position(page, minutes);
    const atBottom = value.scroll + value.height >= value.scrollHeight - 2;
    expect(value.ratio).toBeGreaterThan(0.3);
    // When compressed evening hours reach the bottom scroll bound, natural clamping takes precedence.
    expect(value.ratio).toBeLessThan(atBottom ? 1.01 : 0.37);
  }).toPass();
}

async function manualScroll(page: Page) {
  await page.locator('.fc-timegrid-body').evaluate((body) => {
    body.closest<HTMLElement>('.fc-scroller')!.scrollTop = 400;
  });
  await expect.poll(async () => (await position(page, 0)).scroll).toBe(400);
}

async function titleBounds(event: Locator) {
  return event.evaluate((node) => {
    const title = node.querySelector<HTMLElement>('.event-title')!;
    const label = node.querySelector<HTMLElement>('.event-label')!;
    const footer = node.querySelector('.event-end-time');
    const box = title.getBoundingClientRect();
    return {
      lines: box.height / parseFloat(getComputedStyle(title).lineHeight),
      clamp: Number(title.style.webkitLineClamp),
      bottom: box.bottom,
      limit: label.getBoundingClientRect().bottom,
      footer: footer?.getBoundingClientRect().top,
      atBottom: node.classList.contains('end-at-bottom'),
    };
  });
}

async function scrollEvent(event: Locator) {
  await expect(async () => {
    await event.scrollIntoViewIfNeeded();
  }).toPass();
}

for (const mode of ['day', 'week', 'month']) {
  test(`local ${mode} mode survives reload but not old date or filters`, async ({
    page,
    context,
  }) => {
    await open(page);
    const before = await page.evaluate(() => window.__calendarDebug!.snapshot!());
    await page.locator(`[data-view=${mode}]`).click();
    await page.locator('[data-action=prev]').click();
    await openFiltersTab(page);
    await page.locator('#project-list [data-project=work]').click();
    await page.reload();
    await expect(page.locator(`[data-view=${mode}]`)).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    const today = page.locator(
      mode === 'month' ? '.fc-daygrid-day.fc-day-today' : '.fc-timegrid-col.fc-day-today',
    );
    await expect(today).toHaveAttribute('data-date', '2026-12-11');
    await expect(page.locator('[data-action=all-tasks]')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(await page.evaluate(() => window.__calendarDebug!.snapshot!())).toEqual(
      before,
    );
    const other = await context.newPage();
    await open(other);
    await expect(other.locator(`[data-view=${mode}]`)).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await other.close();
  });
}

for (const failure of ['invalid', 'blocked']) {
  test(`${failure} preference falls back to week without affecting host data`, async ({
    page,
  }) => {
    await page.addInitScript(
      ({ key, failure }) => {
        localStorage.setItem(key, 'invalid');
        if (failure === 'blocked') {
          const get = Storage.prototype.getItem;
          const set = Storage.prototype.setItem;
          Storage.prototype.getItem = function (name) {
            if (name === key) throw new Error('denied');
            return get.call(this, name);
          };
          Storage.prototype.setItem = function (name, value) {
            if (name === key) throw new Error('denied');
            return set.call(this, name, value);
          };
        }
      },
      { key: VIEW_MODE_KEY, failure },
    );
    await open(page);
    await expect(page.locator('[data-view=week]')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await page.locator('[data-view=day]').click();
    await expect(page.locator('.fc-timeGridDay-view')).toBeVisible();
  });
}

for (const time of ['09:00:00', '17:00:00', '23:50:00']) {
  test(`${time}: entering today and explicit today position now near the upper third`, async ({
    page,
  }) => {
    await open(page, time);
    const minutes = Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
    await centered(page, minutes);
    await page.locator('[data-view=day]').click();
    await centered(page, minutes);
    await manualScroll(page);
    await page.locator('[data-action=today]').click();
    await centered(page, minutes);
    await manualScroll(page);
    await page.keyboard.press('t');
    await centered(page, minutes);
    await page.screenshot({ path: `test-results/reading-now-${time.slice(0, 2)}.png` });
  });
}

test('midnight clamps to the grid start rather than hiding current time', async ({
  page,
}) => {
  await open(page, '00:10:00');
  await expect.poll(async () => (await position(page, 10)).scroll).toBe(0);
  const value = await position(page, 10);
  expect(value.ratio).toBeGreaterThanOrEqual(0);
  expect(value.ratio).toBeLessThan(0.15);
});

test('other dates show host work start, disabled work window shows midnight', async ({
  page,
}) => {
  await open(page);
  await page.locator('[data-view=day]').click();
  await page.locator('[data-action=next]').click();
  await expect(async () => {
    expect(Math.abs((await position(page, 540)).ratio)).toBeLessThan(0.01);
  }).toPass();
  await page.evaluate(async () =>
    window.__calendarDebug!.updateConfig!({
      schedule: {
        isWorkStartEndEnabled: false,
        workStart: '08:30',
        workEnd: '17:30',
      },
    }),
  );
  await page.locator('[data-action=next]').click();
  await expect.poll(async () => (await position(page, 0)).scroll).toBe(0);
});

test('refresh, filtering, editing, density and resize do not override manual scrolling', async ({
  page,
}) => {
  await open(page);
  await centered(page, 1020);
  await manualScroll(page);
  await page.locator('[data-action=refresh]').click();
  await openFiltersTab(page);
  await page.locator('#project-list [data-project=work]').click();
  await page.evaluate(async () => {
    await window.__calendarDebug!.mutateTask!('demo-8', { title: '刷新保持滚动' });
  });
  await expect(page.locator('[data-item-id=demo-8] .event-title')).toHaveText(
    '刷新保持滚动',
  );
  await expect.poll(async () => (await position(page, 0)).scroll).toBe(400);
  await page.locator('[data-action=settings]').click();
  await page.locator('[name=density]').selectOption('compact');
  await page.locator('[name=weekStart]').selectOption('0');
  await page.locator('#settings-form button[type=submit]').click();
  await page.setViewportSize({ width: 1100, height: 850 });
  await expect(page.locator('html')).toHaveAttribute('data-density', 'compact');
  // Density change rebuilds slot coordinates while keeping the scrolled clock time anchored.
  const compactScroll = (await position(page, 0)).scroll;
  expect(compactScroll).toBeGreaterThan(200);
  expect(compactScroll).toBeLessThan(400);
  await page.clock.setFixedTime(new Date('2026-12-11T18:00:00+08:00'));
  await page.locator('[data-action=refresh]').click();
  await expect.poll(async () => (await position(page, 0)).scroll).toBe(compactScroll);
});

for (const overlap of ['steps', 'columns']) {
  test(`${overlap}: tall titles use more than two complete lines within their segment`, async ({
    page,
  }) => {
    await open(page);
    await page.locator('[data-action=settings]').click();
    await page.locator('[name=overlap]').selectOption(overlap);
    await page.locator('#settings-form button[type=submit]').click();
    await page.evaluate(async () => {
      const api = window.__calendarDebug!;
      const day = new Date();
      day.setHours(18, 0, 0, 0);
      await api.mutateTask!('demo-8', {
        dueWithTime: day.getTime(),
        timeEstimate: 180 * 60_000,
        title: '跨团队季度产品方案梳理与阶段里程碑同步讨论纪要示例文本。'.repeat(80),
      });
      await api.mutateTask!('demo-9', {
        dueWithTime: day.getTime() + 120 * 60_000,
        timeEstimate: 120 * 60_000,
      });
    });
    await page.locator('[data-view=day]').click();
    const event = page.locator('[data-item-id=demo-8]').first();
    await expect(async () => {
      await event.scrollIntoViewIfNeeded();
      const bounds = await titleBounds(event);
      expect(bounds.lines).toBeGreaterThan(2);
      expect(Math.abs(bounds.lines - Math.round(bounds.lines))).toBeLessThan(0.05);
      expect(bounds.bottom).toBeLessThanOrEqual(bounds.limit + 0.5);
      if (bounds.atBottom) expect(bounds.bottom).toBeLessThan(bounds.footer!);
    }).toPass();
    await page.screenshot({ path: `test-results/reading-title-${overlap}.png` });
    await page.evaluate(async () =>
      window.__calendarDebug!.mutateTask!('demo-8', { timeEstimate: 30 * 60_000 }),
    );
    await expect.poll(async () => (await titleBounds(event)).clamp).toBeLessThan(4);
    await page.evaluate(async () =>
      window.__calendarDebug!.mutateTask!('demo-8', { timeEstimate: 180 * 60_000 }),
    );
    await expect.poll(async () => (await titleBounds(event)).clamp).toBeGreaterThan(3);
    await page.locator('[data-action=settings]').click();
    await page.locator('[name=density]').selectOption('compact');
    await page.locator('#settings-form button[type=submit]').click();
    await page.setViewportSize({ width: 390, height: 844 });
    await scrollEvent(event);
    await expect(async () => {
      const bounds = await titleBounds(event);
      expect(bounds.lines).toBeGreaterThan(2);
      expect(bounds.bottom).toBeLessThanOrEqual(bounds.limit + 0.5);
    }).toPass();
    await page.screenshot({ path: `test-results/reading-narrow-${overlap}.png` });
    await chooseView(page, 'month');
    expect(
      await event.locator('.event-title').evaluate((node) => node.style.webkitLineClamp),
    ).toBe('');
  });
}

test('finite long titles show fully when height permits without changing task fields', async ({
  page,
}) => {
  await open(page);
  await page.setViewportSize({ width: 780, height: 980 });
  await page.evaluate(async () => {
    const start = new Date();
    start.setHours(18, 0, 0, 0);
    await window.__calendarDebug!.mutateTask!('demo-8', {
      title: '跨团队季度产品方案梳理、阶段里程碑同步与后续执行安排示例文本。'.repeat(3),
      dueWithTime: start.getTime(),
      timeEstimate: 180 * 60_000,
    });
  });
  const before = await page.evaluate(() => window.__calendarDebug!.getTask('demo-8'));
  await chooseView(page, 'day');
  const event = page.locator('[data-item-id=demo-8]').first();
  await scrollEvent(event);
  await expect(async () => {
    expect(
      await event
        .locator('.event-title')
        .evaluate((node) => node.clientHeight >= node.scrollHeight),
    ).toBe(true);
  }).toPass();
  expect(await page.evaluate(() => window.__calendarDebug!.getTask('demo-8'))).toEqual(
    before,
  );
});

for (const theme of ['light', 'dark'] as const) {
  test(`${theme}: completed colors and strike-through remain readable in all views`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: theme });
    await open(page);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await page.evaluate(async () =>
      window.__calendarDebug!.mutateTask!('demo-8', { isDone: true }),
    );
    const before = await page.evaluate(() => window.__calendarDebug!.getTask('demo-8'));
    for (const view of ['day', 'week', 'month']) {
      await page.locator(`[data-view=${view}]`).click();
      const event = page.locator('[data-item-id=demo-8]').first();
      await scrollEvent(event);
      await page.mouse.move(0, 0);
      await expect(event).toHaveCSS('opacity', '0.75');
      await expect(event.locator('.event-title')).toHaveCSS(
        'text-decoration-line',
        'line-through',
      );
      await expect(event.locator('.event-state svg')).toHaveCount(1);
      expect(
        await event.evaluate((node) => node.style.getPropertyValue('--event-color')),
      ).toBe('#278773');
      await event.locator('.event-title').hover();
      await expect(event).toHaveCSS('opacity', '0.85');
      await page.mouse.move(0, 0);
      await page.screenshot({
        path: `test-results/reading-completed-${theme}-${view}.png`,
      });
    }
    expect(await page.evaluate(() => window.__calendarDebug!.getTask('demo-8'))).toEqual(
      before,
    );
  });
}
