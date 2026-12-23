import { expect, test, type Page } from '@playwright/test';
import { chooseView, openFiltersTab } from './helpers';

async function open(page: Page, mode = 'week') {
  await page.clock.setFixedTime(new Date('2026-12-11T14:00:00+08:00'));
  await page.goto('/');
  await expect
    .poll(() => page.evaluate(() => window.__calendarDebug?.items().length || 0))
    .toBeGreaterThan(5);
  await chooseView(page, mode);
}

async function measurements(page: Page) {
  return page.evaluate(() => {
    const pane = document.querySelector<HTMLElement>('.sidebar-pane:not([hidden])')!;
    const outer = document.querySelector<HTMLElement>('.workspace')!;
    const calendar = document.querySelector<HTMLElement>('#calendar')!;
    const body =
      calendar.querySelector('.fc-timegrid-body') ||
      calendar.querySelector('.fc-daygrid-body')!;
    const scroller = body.closest<HTMLElement>('.fc-scroller')!;
    const box = (selector: string) => {
      const rect = document.querySelector(selector)!.getBoundingClientRect();
      return { top: rect.top, bottom: rect.bottom, height: rect.height };
    };
    const visibleChrome = document.querySelector<HTMLElement>('.calendar-toolbar')
      ?.offsetHeight
      ? '.calendar-toolbar'
      : '#mobile-date-strip:not([hidden]), .topbar';
    return {
      viewport: innerHeight,
      pageScroll: document.scrollingElement!.scrollTop,
      pageHeight: document.documentElement.scrollHeight,
      outerScroll: outer.scrollTop,
      outerHeight: outer.clientHeight,
      outerContent: outer.scrollHeight,
      sidebarScroll: pane.scrollTop,
      sidebarMax: pane.scrollHeight - pane.clientHeight,
      sidebar: box('.sidebar'),
      toolbar: box(visibleChrome),
      header: box('.fc-col-header'),
      calendar: box('#calendar'),
      calendarScroll: scroller.scrollTop,
      calendarMax: scroller.scrollHeight - scroller.clientHeight,
    };
  });
}

async function expectContained(page: Page) {
  await expect(async () => {
    const value = await measurements(page);
    expect(value.outerScroll).toBe(0);
    expect(value.pageScroll).toBe(0);
    expect(value.outerContent).toBeLessThanOrEqual(value.outerHeight + 1);
    expect(value.pageHeight).toBeLessThanOrEqual(value.viewport + 1);
    expect(value.calendar.bottom).toBeLessThanOrEqual(value.viewport + 1);
    expect(value.viewport - value.calendar.bottom).toBeLessThan(1);
    expect(value.toolbar.top).toBeGreaterThanOrEqual(0);
    expect(value.header.top).toBeGreaterThanOrEqual(value.toolbar.bottom - 1);
    expect(value.header.bottom).toBeLessThan(value.viewport);
  }).toPass();
}

async function denseSidebar(page: Page) {
  // Stress existing list markup without creating host records or fake task fields.
  await page.evaluate(() => {
    for (const id of ['project-list', 'tag-list']) {
      const list = document.getElementById(id)!;
      const source = list.querySelector('.project-row')!;
      for (let index = 0; index < 35; index++) {
        const row = source.cloneNode(true) as HTMLElement;
        row.removeAttribute('data-project');
        row.removeAttribute('data-tag');
        row.querySelector('.row-name')!.textContent = `滚动验收分类 ${index}`;
        list.append(row);
      }
    }
    const list = document.getElementById('tray')!;
    const source = list.querySelector('.tray-task')!;
    for (let index = 0; index < 35; index++) {
      const row = source.cloneNode(true) as HTMLElement;
      row.removeAttribute('data-task');
      row.querySelector('.tray-title')!.textContent =
        `滚动验收任务 ${index}：` + '季度计划与日常待办事项整理。'.repeat(5);
      list.append(row);
    }
  });
}

for (const scenario of [
  { name: 'short', width: 1440, height: 680, scale: 1 },
  { name: '150-percent', width: 960, height: 453, scale: 1.5 },
  { name: 'desktop', width: 1440, height: 980, scale: 1 },
]) {
  test.describe(scenario.name, () => {
    test.use({ deviceScaleFactor: scenario.scale });
    for (const mode of ['day', 'week', 'month']) {
      test(`${mode}: sidebar and calendar scroll independently with visible controls`, async ({
        page,
      }) => {
        await page.setViewportSize(scenario);
        await open(page, mode);
        const tasks = await page.evaluate(() => window.__calendarDebug!.snapshot!());
        await denseSidebar(page);
        await openFiltersTab(page);
        await expectContained(page);
        const before = await measurements(page);
        expect(before.sidebarMax).toBeGreaterThan(0);
        const activePane = page.locator('.sidebar-pane:not([hidden])');
        await activePane.hover({ position: { x: 40, y: 40 } });
        await page.mouse.wheel(0, 2000);
        await expect
          .poll(async () => (await measurements(page)).sidebarScroll)
          .toBeGreaterThan(0);
        await activePane.evaluate((node) => {
          node.scrollTop = node.scrollHeight;
        });
        await page.mouse.wheel(0, 800);
        await expectContained(page);
        const after = await measurements(page);
        expect(after.toolbar).toEqual(before.toolbar);
        expect(after.header).toEqual(before.header);
        expect(after.calendarScroll).toBe(before.calendarScroll);
        await expect(page.locator('#show-completed')).toBeInViewport();
        if (mode !== 'month') {
          await page.locator('.fc-timegrid-body').evaluate((node) => {
            node.closest<HTMLElement>('.fc-scroller')!.scrollTop = 0;
          });
          const pane = page.locator('.fc-timegrid-body').locator('..');
          // Consecutive wheel events can remain latched to the preceding sidebar gesture.
          await expect(async () => {
            await pane.hover({ position: { x: 100, y: 60 } });
            await page.mouse.wheel(0, 500);
            expect((await measurements(page)).calendarScroll).toBeGreaterThan(0);
          }).toPass();
          const calendarAfter = await measurements(page);
          expect(calendarAfter.sidebarScroll).toBe(after.sidebarScroll);
          expect(calendarAfter.toolbar).toEqual(before.toolbar);
          expect(calendarAfter.header).toEqual(before.header);
        }
        await expectContained(page);
        expect(await page.evaluate(() => window.__calendarDebug!.snapshot!())).toEqual(
          tasks,
        );
        await page.screenshot({
          path: `test-results/scroll-${scenario.name}-${mode}.png`,
        });
      });
    }
  });
}

test('sidebar tray and filter tabs scroll independently with single scrollbar and collapsible mini calendar', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 680 });
  await open(page);
  await denseSidebar(page);
  const before = await measurements(page);
  const trayPane = page.locator('#sidebar-pane-tray');
  await trayPane.hover({ position: { x: 80, y: 60 } });
  await page.mouse.wheel(0, 120);
  await expect.poll(() => trayPane.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);

  // Collapse mini calendar gives tray even more height.
  const heightBefore = (await trayPane.boundingBox())!.height;
  await page.locator('[data-action=toggle-mini]').click();
  await expect(page.locator('#mini-calendar')).toBeHidden();
  expect((await trayPane.boundingBox())!.height).toBeGreaterThan(heightBefore + 80);

  await openFiltersTab(page);
  const filterPane = page.locator('#sidebar-pane-filters');
  await filterPane.hover({ position: { x: 80, y: 60 } });
  await page.mouse.wheel(0, 120);
  await expect
    .poll(() => filterPane.evaluate((node) => node.scrollTop))
    .toBeGreaterThan(0);
  const after = await measurements(page);
  expect(after.toolbar).toEqual(before.toolbar);
  expect(after.calendarScroll).toBe(before.calendarScroll);
  await expectContained(page);
});

test('keyboard focus reveals sidebar footer without scrolling the calendar or page', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 480 });
  await open(page);
  await openFiltersTab(page);
  const before = await measurements(page);
  await page.locator('#show-completed').focus();
  await expect(page.locator('#show-completed')).toBeFocused();
  await expect(page.locator('#show-completed')).toBeInViewport();
  await expect
    .poll(async () => (await measurements(page)).sidebarScroll)
    .toBeGreaterThan(0);
  const after = await measurements(page);
  expect(after.toolbar).toEqual(before.toolbar);
  expect(after.calendarScroll).toBe(before.calendarScroll);
  await page.keyboard.press('Tab');
  await expect(page.locator('#show-previews')).toBeFocused();
  await expectContained(page);
});

test('narrow sidebar overlay scrolls without shifting the calendar and closes cleanly', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 600 });
  await open(page, 'day');
  await page.locator('[data-action=sidebar-mobile]').click();
  await expect(page.locator('.sidebar')).toBeVisible();
  await denseSidebar(page);
  await openFiltersTab(page);
  const before = await measurements(page);
  const activePane = page.locator('#sidebar-pane-filters');
  await activePane.hover({ position: { x: 40, y: 40 } });
  await page.mouse.wheel(0, 2000);
  await expect
    .poll(async () => (await measurements(page)).sidebarScroll)
    .toBeGreaterThan(0);
  await activePane.evaluate((node) => {
    node.scrollTop = node.scrollHeight;
  });
  await page.mouse.wheel(0, 800);
  const after = await measurements(page);
  expect(after.toolbar).toEqual(before.toolbar);
  expect(after.header).toEqual(before.header);
  expect(after.calendarScroll).toBe(before.calendarScroll);
  await expectContained(page);
  await expect(page.locator('#show-completed')).toBeInViewport();
  await page.screenshot({ path: 'test-results/scroll-narrow-sidebar.png' });
  await page.locator('.sidebar [data-action=close-sidebar]').click();
  await expect(page.locator('.sidebar')).not.toBeVisible();
  await expect(page.locator('[data-action=today-mobile]')).toBeInViewport();
  await expectContained(page);
  await page.screenshot({ path: 'test-results/scroll-narrow-calendar.png' });
});

test('calendar bottom cannot pull the toolbar or outer workspace out of view', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 680 });
  await open(page, 'day');
  const before = await measurements(page);
  await page.locator('.fc-timegrid-body').evaluate((node) => {
    const scroller = node.closest<HTMLElement>('.fc-scroller')!;
    scroller.scrollTop = scroller.scrollHeight;
  });
  await page
    .locator('.fc-timegrid-body')
    .locator('..')
    .hover({
      position: { x: 70, y: 60 },
    });
  await page.mouse.wheel(0, 1500);
  await expectContained(page);
  const after = await measurements(page);
  expect(after.toolbar).toEqual(before.toolbar);
  expect(after.header).toEqual(before.header);
  expect(after.sidebarScroll).toBe(before.sidebarScroll);
  expect(after.calendarScroll).toBe(after.calendarMax);
});

test('dragging a real tray task from the independently scrolled sidebar still schedules it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 680 });
  await open(page, 'day');
  await page.locator('.fc-timegrid-body').evaluate((node) => {
    const scroller = node.closest<HTMLElement>('.fc-scroller')!;
    const row = node.querySelector('[data-time="16:00:00"]')!;
    scroller.scrollTop +=
      row.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
  });
  const task = page.locator('.tray-task[data-task=demo-17]');
  await expect(async () => {
    await task.scrollIntoViewIfNeeded();
    await expect(task).toBeInViewport();
  }).toPass();
  const before = await measurements(page);
  await task.hover();
  const source = (await task.boundingBox())!;
  const target = page.locator('.fc-timegrid-col.fc-day-today');
  const targetBox = (await target.boundingBox())!;
  const grid = page.locator('.fc-timegrid-body').locator('..');
  const gridBox = (await grid.boundingBox())!;
  const x = source.x + 30;
  const y = source.y + Math.min(20, source.height / 2);
  await page.mouse.move(x, y);
  expect(
    await page.evaluate(
      ({ x, y }) =>
        document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-task]')?.dataset
          .task,
      { x, y },
    ),
  ).toBe('demo-17');
  await page.mouse.down();
  await page.mouse.move(x + 8, y + 5, { steps: 4 });
  await page.mouse.move(targetBox.x + targetBox.width / 2, gridBox.y + 140, {
    steps: 25,
  });
  await expect(page.locator('.fc-event-mirror')).toBeVisible();
  const empty = page.locator('.fc-timegrid-slot-lane[data-time="05:00:00"]');
  await expect(empty).toHaveClass(/cw-compressed-slot/);
  await page.evaluate(async () => {
    await window.__calendarDebug!.mutateTask!('demo-19', {
      dueWithTime: new Date('2026-12-11T05:00:00+08:00').getTime(),
    });
  });
  await page.waitForTimeout(200);
  await expect(empty).toHaveClass(/cw-compressed-slot/);
  await page.mouse.up();
  await expect
    .poll(() =>
      page.evaluate(
        async () => (await window.__calendarDebug!.getTask('demo-17'))!.dueWithTime,
      ),
    )
    .toBeGreaterThan(0);
  expect(
    await page.evaluate(
      async () => (await window.__calendarDebug!.getTask('demo-17'))!.timeEstimate,
    ),
  ).toBe(0);
  await expectContained(page);
  await expect(empty).not.toHaveClass(/cw-compressed-slot/);
  expect((await measurements(page)).toolbar).toEqual(before.toolbar);
});

for (const kind of ['unknown', 'completed']) {
  test(`${kind} external drag is rejected without changing tasks`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 680 });
    await open(page, 'day');
    if (kind === 'completed') {
      await page.evaluate(async () =>
        window.__calendarDebug!.mutateTask!('demo-17', { isDone: true }),
      );
      await expect(page.locator('.tray-task[data-task=demo-17]')).toHaveCount(0);
    }
    const before = await page.evaluate(() => window.__calendarDebug!.snapshot!());
    await page.evaluate((kind) => {
      const tray = document.getElementById('tray')!;
      const node = tray.querySelector('.tray-task')!.cloneNode(true) as HTMLElement;
      node.dataset.task = kind === 'completed' ? 'demo-17' : 'unknown-task';
      node.dataset.dragFixture = 'true';
      tray.prepend(node);
    }, kind);
    const source = page.locator('[data-drag-fixture]');
    await source.scrollIntoViewIfNeeded();
    await source.hover();
    const a = (await source.boundingBox())!;
    const pane = page.locator('.fc-timegrid-body').locator('..');
    const b = (await pane.boundingBox())!;
    await page.mouse.move(a.x + 30, a.y + 20);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2, b.y + 120, { steps: 25 });
    await expect(page.locator('.fc-event-mirror')).toHaveCount(0);
    await page.mouse.up();
    expect(await page.evaluate(() => window.__calendarDebug!.snapshot!())).toEqual(
      before,
    );
    await expectContained(page);
  });
}
