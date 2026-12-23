import { expect, test, type Page } from '@playwright/test';
import { chooseView, openFiltersTab } from './helpers';
import { MOBILE_VIEW_MODE_KEY, VIEW_MODE_KEY } from '../../src/core/view-state';

test.use({
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true,
  deviceScaleFactor: 2,
});

async function open(page: Page) {
  await page.clock.setFixedTime(new Date('2026-12-16T10:00:00+08:00'));
  await page.goto('/');
  await expect
    .poll(() => page.evaluate(() => window.__calendarDebug?.items().length || 0))
    .toBeGreaterThan(5);
}

async function touch(page: Page, x: number, y: number, endY?: number, hold = 450) {
  const session = await page.context().newCDPSession(page);
  await session.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x, y }],
  });
  await page.waitForTimeout(hold);
  if (endY !== undefined) {
    for (let i = 1; i <= 12; i++) {
      await session.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x, y: y + ((endY - y) * i) / 12 }],
      });
      await page.waitForTimeout(25);
    }
  }
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await session.detach();
}

test('phone defaults to day; four modes use a menu and remember only the phone choice', async ({
  page,
}) => {
  await page.addInitScript(
    (key) => localStorage.setItem(key, 'dayGridMonth'),
    VIEW_MODE_KEY,
  );
  await open(page);
  await expect(page.locator('.fc-timeGridDay-view')).toBeVisible();
  await expect(page.locator('.segmented')).not.toBeVisible();
  for (const [mode, selector, count] of [
    ['threeDay', '.fc-timeGridThreeDay-view', 3],
    ['week', '.fc-timeGridWeek-view', 7],
    ['month', '.fc-dayGridMonth-view', 7],
    ['day', '.fc-timeGridDay-view', 1],
  ] as const) {
    await page.locator('[data-action=views]').tap();
    await expect(page.locator('#view-dialog [role=radio]')).toHaveCount(4);
    await page.locator(`#view-dialog [data-view=${mode}]`).tap();
    await expect(page.locator(selector)).toBeVisible();
    await expect(page.locator('.fc-col-header-cell')).toHaveCount(count);
    await expect(page.locator('#view-dialog')).not.toBeVisible();
  }
  await chooseView(page, 'threeDay');
  await page.reload();
  await expect(page.locator('.fc-timeGridThreeDay-view')).toBeVisible();
  expect(
    await page.evaluate((key) => localStorage.getItem(key), MOBILE_VIEW_MODE_KEY),
  ).toBe('timeGridThreeDay');
  expect(await page.evaluate((key) => localStorage.getItem(key), VIEW_MODE_KEY)).toBe(
    'dayGridMonth',
  );
});

test('orientation changes adapt layout without switching view or altering task data', async ({
  page,
}) => {
  await open(page);
  await chooseView(page, 'threeDay');
  const before = await page.evaluate(() => window.__calendarDebug!.snapshot!());
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.locator('.fc-timeGridThreeDay-view')).toBeVisible();
  await expect(page.locator('[data-action=views]')).toBeVisible();
  await expect(page.locator('.segmented')).not.toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('#view-mode')).toHaveText('3 天');
  expect(await page.evaluate(() => window.__calendarDebug!.snapshot!())).toEqual(before);
});

test('drawer has independent scrolling, a close target and a noninteractive background', async ({
  page,
}) => {
  await open(page);
  const before = await page
    .locator('.fc-timegrid-body')
    .evaluate((body) => body.closest<HTMLElement>('.fc-scroller')!.scrollTop);
  await page.locator('[data-action=sidebar-mobile]').tap();
  await expect(page.locator('.sidebar')).toBeVisible();
  expect(
    await page
      .locator('.calendar-workspace')
      .evaluate((node) => (node as HTMLElement).inert),
  ).toBe(true);
  await page.locator('.sidebar').evaluate((node) => {
    node.scrollTop = node.scrollHeight;
  });
  expect(
    await page
      .locator('.fc-timegrid-body')
      .evaluate((body) => body.closest<HTMLElement>('.fc-scroller')!.scrollTop),
  ).toBe(before);
  await page.locator('.sidebar [data-action=close-sidebar]').tap();
  await expect(page.locator('.sidebar')).not.toBeVisible();
  await page.locator('[data-action=sidebar-mobile]').tap();
  await openFiltersTab(page);
  await page.locator('#project-list [data-project=design]').tap();
  await expect(page.locator('.sidebar')).not.toBeVisible();
  expect(
    await page
      .locator('.calendar-workspace')
      .evaluate((node) => (node as HTMLElement).inert),
  ).toBe(false);
});

test('month dates open complete task lists and can create a task for the selected day', async ({
  page,
}) => {
  await open(page);
  await chooseView(page, 'month');
  const cell = page.locator('.fc-daygrid-day[data-date="2026-12-16"]');
  await cell.locator('.fc-daygrid-day-number').tap();
  await expect(page.locator('#day-dialog')).toBeVisible();
  await expect(page.locator('#day-dialog [data-open-item=demo-13]')).toBeVisible();
  await expect(page.locator('#day-dialog [data-open-item=demo-21]')).toBeVisible();
  await page.locator('[data-open-item=demo-13]').tap();
  await expect(page.locator('#task-dialog')).toBeVisible();
  await expect(page.locator('#task-form [name=title]')).toHaveValue('整理阅读心得');
  await page.locator('[data-action=close-task]').tap();
  await page
    .locator('.fc-daygrid-day[data-date="2026-12-18"] .fc-daygrid-day-number')
    .tap();
  await page.locator('[data-action=new-day]').tap();
  await expect(page.locator('#task-form [name=date]')).toHaveValue('2026-12-18');
  await page.locator('#task-form [name=title]').fill('手机：选中日期创建');
  await page.locator('#task-form button[type=submit]').tap();
  const task = await page.evaluate(async () =>
    Object.values((await window.__calendarDebug!.snapshot!()).tasks).find(
      (task) => task.title === '手机：选中日期创建',
    ),
  );
  expect(task!.dueDay).toBe('2026-12-18');
  expect(task!.dueWithTime).toBeNull();
  expect(task!.timeEstimate).toBe(0);
});

test('tap edits, a visible task-actions button completes without losing its recorded position', async ({
  page,
}) => {
  await open(page);
  const event = page.locator('[data-item-id=demo-20]').first();
  const before = await page.evaluate(() =>
    window.__calendarDebug!.items().find((item) => item.id === 'demo-20')!,
  );
  await event.scrollIntoViewIfNeeded();
  await event.locator('.event-title').tap();
  await expect(page.locator('#task-dialog')).toBeVisible();
  await page.locator('[data-action=task-actions]').tap();
  await expect(
    page.locator('#task-actions-dialog [data-context=complete]'),
  ).toBeVisible();
  await page.locator('#task-actions-dialog [data-context=complete]').tap();
  await expect(page.locator('#task-dialog')).not.toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(
        async () => (await window.__calendarDebug!.getTask('demo-20'))!.isDone,
      ),
    )
    .toBe(true);
  const after = await page.evaluate(() =>
    window.__calendarDebug!.items().find((item) => item.id === 'demo-20')!,
  );
  expect(after.start).toBe(before.start);
  expect(after.end).toBe(before.end);
});

test('a long-pressed task moves into compressed rest and saves only its actual start', async ({
  page,
}) => {
  await open(page);
  await page.evaluate(async () => {
    await window.__calendarDebug!.mutateTask!('demo-13', {
      dueWithTime: new Date('2026-12-16T06:00:00+08:00').getTime(),
      timeEstimate: 0,
    });
  });
  const event = page.locator('[data-item-id=demo-13]').first();
  await expect(event.locator('.event-time-start')).toHaveText('06:00');
  await expect(async () => {
    await event.scrollIntoViewIfNeeded();
  }).toPass();
  const source = (await event.locator('.event-title').boundingBox())!;
  const target = page.locator('.fc-timegrid-slot-lane[data-time="07:00:00"]');
  const destination = (await target.boundingBox())!;
  await expect(target).toHaveClass(/cw-compressed-slot/);
  const session = await page.context().newCDPSession(page);
  const x = source.x + Math.min(30, source.width / 2);
  const y = source.y + source.height / 2;
  await session.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x, y }],
  });
  await page.waitForTimeout(450);
  for (let i = 1; i <= 12; i++) {
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x, y: y + ((destination.y + 4 - y) * i) / 12 }],
    });
    await page.waitForTimeout(25);
  }
  const mirror = page.locator('.fc-event-mirror');
  await expect(mirror).toBeVisible();
  const candidate = await mirror.locator('.event-time-start').textContent();
  expect(candidate).toMatch(/^07:(00|15)$/);
  await expect(target).toHaveClass(/cw-compressed-slot/);
  expect(
    await page.evaluate(
      async () => (await window.__calendarDebug!.getTask('demo-13'))!.dueWithTime,
    ),
  ).toBe(new Date('2026-12-16T06:00:00+08:00').getTime());
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await session.detach();
  await expect
    .poll(() =>
      page.evaluate(
        async () => (await window.__calendarDebug!.getTask('demo-13'))!.dueWithTime,
      ),
    )
    .toBe(new Date(`2026-12-16T${candidate}:00+08:00`).getTime());
  expect(
    await page.evaluate(
      async () => (await window.__calendarDebug!.getTask('demo-13'))!.timeEstimate,
    ),
  ).toBe(0);
  await expect(target).not.toHaveClass(/cw-compressed-slot/);
  await expect(page.locator('#task-dialog')).not.toBeVisible();
});

for (const edge of ['start', 'end']) {
  test(`long press exposes ${edge} resize target; live candidate time matches the saved native fields`, async ({
    page,
  }) => {
    await open(page);
    await page.evaluate(async () => {
      await window.__calendarDebug!.mutateTask!('demo-13', {
        dueWithTime: new Date('2026-12-16T15:45:00+08:00').getTime(),
        timeEstimate: 90 * 60_000,
      });
    });
    const event = page.locator('[data-item-id=demo-13]').first();
    await expect(event.locator('.event-time-start')).toHaveText('15:45');
    await expect(async () => {
      await event.scrollIntoViewIfNeeded();
    }).toPass();
    const label = (await event.locator('.event-title').boundingBox())!;
    await touch(
      page,
      label.x + Math.min(30, label.width / 2),
      label.y + label.height / 2,
    );
    await expect(event).toHaveClass(/fc-event-selected/);
    const handle = event.locator(`.fc-event-resizer-${edge}`);
    await expect(handle).toHaveCSS('opacity', '1');
    const box = (await handle.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(24);
    await handle.scrollIntoViewIfNeeded();
    const fresh = (await handle.boundingBox())!;
    const session = await page.context().newCDPSession(page);
    const x = fresh.x + fresh.width / 2;
    const y = fresh.y + fresh.height / 2;
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x, y }],
    });
    for (let i = 1; i <= 12; i++) {
      await session.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x, y: y + ((edge === 'start' ? -32 : 32) * i) / 12 }],
      });
      await page.waitForTimeout(25);
    }
    const hint = page.locator('#resize-time-hint');
    await expect(hint).toBeVisible();
    expect(await hint.getAttribute('data-edge')).toBe(edge);
    const start = Number(await hint.getAttribute('data-start'));
    const end = Number(await hint.getAttribute('data-end'));
    await page.screenshot({ path: `test-results/mobile-resize-${edge}.png` });
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await session.detach();
    await expect
      .poll(() =>
        page.evaluate(
          async () => (await window.__calendarDebug!.getTask('demo-13'))!.timeEstimate,
        ),
      )
      .toBe(end - start);
    expect(
      await page.evaluate(
        async () => (await window.__calendarDebug!.getTask('demo-13'))!.dueWithTime,
      ),
    ).toBe(start);
    await expect(hint).not.toBeVisible();
  });
}

test('mobile topbar and scrollable Outlook-style date strip navigate cleanly without duplicate buttons', async ({
  page,
}) => {
  await open(page);
  await expect(page.locator('[data-action=new],[data-action=sync]')).toHaveCount(0);
  await expect(page.locator('.brand')).not.toBeVisible();
  await expect(page.locator('.calendar-toolbar')).not.toBeVisible();
  await expect(page.locator('#mobile-month-title')).toHaveText('十二月');
  await expect(page.locator('#mobile-date-strip')).toBeVisible();
  await expect(page.locator('.mobile-weekday')).toHaveCount(7);

  const sidebarBox = (await page.locator('[data-action=sidebar-mobile]').boundingBox())!;
  const monthBox = (await page.locator('#mobile-month-title').boundingBox())!;
  const viewsBox = (await page.locator('[data-action=views]').boundingBox())!;
  const todayBox = (await page.locator('[data-action=today-mobile]').boundingBox())!;
  const toolsBox = (await page.locator('[data-action=tools]').boundingBox())!;
  expect(sidebarBox.x + sidebarBox.width).toBeLessThanOrEqual(monthBox.x + 2);
  expect(viewsBox.x + viewsBox.width).toBeLessThanOrEqual(todayBox.x + 2);
  expect(todayBox.x + todayBox.width).toBeLessThanOrEqual(toolsBox.x + 2);

  await page.locator('[data-action=tools]').tap();
  await expect(page.locator('#tools-dialog [data-action=sync]')).toHaveCount(0);
  await page.locator('[data-action=close-tools]').tap();

  // Tap another day in the current week strip
  await page.locator('[data-strip-day="2026-12-18"]').tap();
  await expect(page.locator('[data-strip-day="2026-12-18"]')).toHaveClass(/active/);
  await expect(page.locator('.fc-col-header-cell .header-date')).toHaveText('18');

  // Scroll the week strip forward by 3 weeks (crossing into January 2027)
  await page.locator('#mobile-week-scroller').evaluate((node) => {
    node.scrollLeft += node.clientWidth * 3;
  });
  await expect(page.locator('#mobile-month-title')).toHaveText('2027年1月');
  await expect(page.locator('[data-strip-day="2027-01-08"]')).toHaveClass(/active/);

  // Back to today restores December and snaps strip
  await page.locator('[data-action=today-mobile]').tap();
  await expect(page.locator('#mobile-month-title')).toHaveText('十二月');
  await expect(page.locator('[data-strip-day="2026-12-16"]')).toHaveClass(/active/);

  // Week and month views hide the date strip and reveal compact prev/next buttons
  await chooseView(page, 'week');
  await expect(page.locator('#mobile-date-strip')).not.toBeVisible();
  await expect(page.locator('[data-action=prev-mobile]')).toBeVisible();
  await expect(page.locator('[data-action=next-mobile]')).toBeVisible();
  await chooseView(page, 'month');
  await expect(page.locator('#mobile-date-strip')).not.toBeVisible();
  await page.locator('[data-action=next-mobile]').tap();
  await expect(page.locator('#mobile-month-title')).toHaveText('2027年1月');
});

test('overscrolling at 00:00 or 24:00 never opens a new task, while motionless long-press drag-select still works', async ({
  page,
}) => {
  await open(page);
  const scroller = page.locator('.fc-timegrid-body').locator('..');

  // At 00:00 top boundary: pull downward continuously for >500ms
  await scroller.evaluate((node) => {
    node.scrollTop = 0;
  });
  const topLane = (await page
    .locator('.fc-timegrid-slot-lane[data-time="01:00:00"]')
    .boundingBox())!;
  await touch(page, topLane.x + topLane.width / 2, topLane.y + 4, topLane.y + 140, 20);
  await expect(page.locator('#task-dialog')).not.toBeVisible();

  // At 24:00 bottom boundary: pull upward continuously for >500ms
  await scroller.evaluate((node) => {
    node.scrollTop = node.scrollHeight;
  });
  const bottomLane = (await page
    .locator('.fc-timegrid-slot-lane[data-time="22:00:00"]')
    .boundingBox())!;
  await touch(
    page,
    bottomLane.x + bottomLane.width / 2,
    bottomLane.y + 4,
    bottomLane.y - 140,
    20,
  );
  await expect(page.locator('#task-dialog')).not.toBeVisible();

  // Intentional motionless long-press (>= 400ms) on 13:00 then drag down to 14:00
  const slot13 = page.locator('.fc-timegrid-slot-lane[data-time="13:00:00"]');
  await slot13.scrollIntoViewIfNeeded();
  await page.waitForTimeout(80);
  const box13 = (await slot13.boundingBox())!;
  await touch(page, box13.x + box13.width / 2, box13.y + 10, box13.y + 140, 460);
  await expect(page.locator('#task-dialog')).toBeVisible();
  await expect(page.locator('#task-form [name=time]')).toHaveValue('13:00');
  expect(
    Number(await page.locator('#task-form [name=estimate]').inputValue()),
  ).toBeGreaterThanOrEqual(60);
  await page.locator('[data-action=cancel-task]').tap();
  await expect(page.locator('#task-dialog')).not.toBeVisible();
});

test('back navigation closes dialogs and mobile drawer without leaving a host srcdoc iframe route', async ({
  page,
}) => {
  const previewHtml = await page.request.get('/').then((res) => res.text());
  await page.setContent('<!doctype html><html><body></body></html>', {
    waitUntil: 'domcontentloaded',
  });
  await page.goto('/');
  await page.evaluate((html) => {
    window.history.replaceState({}, '', '/tag/TODAY/tasks');
    window.history.pushState({}, '', '/plugins/personal-calendar-workspace/index');
    document.body.innerHTML = '';
    document.body.style.margin = '0';
    const iframe = document.createElement('iframe');
    iframe.id = 'plugin-frame';
    iframe.sandbox.value =
      'allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads';
    iframe.style.cssText = 'border:0;width:100vw;height:100vh;display:block;';
    iframe.srcdoc = html;
    document.body.appendChild(iframe);
  }, previewHtml);

  const frame = page.frameLocator('#plugin-frame');
  await expect(frame.locator('.fc-timeGridDay-view')).toBeVisible();

  // Open task dialog by tapping an existing event, then trigger parent window.history.back()
  await frame.locator('[data-item-id=demo-13]').first().scrollIntoViewIfNeeded();
  await frame.locator('[data-item-id=demo-13] .event-title').first().tap();
  await expect(frame.locator('#task-dialog')).toBeVisible();
  await page.evaluate(() => window.history.back());
  await expect(frame.locator('#task-dialog')).not.toBeVisible();
  expect(await page.evaluate(() => window.location.pathname)).toBe(
    '/plugins/personal-calendar-workspace/index',
  );

  // Open mobile sidebar drawer, then trigger parent window.history.back()
  await frame.locator('[data-action=sidebar-mobile]').tap();
  await expect(frame.locator('.sidebar')).toBeVisible();
  await page.evaluate(() => window.history.back());
  await expect(frame.locator('.sidebar')).not.toBeVisible();
  expect(await page.evaluate(() => window.location.pathname)).toBe(
    '/plugins/personal-calendar-workspace/index',
  );

  // Next back navigation exits the plugin route to Today normally
  await page.evaluate(() => window.history.back());
  await expect
    .poll(() => page.evaluate(() => window.location.pathname))
    .toBe('/tag/TODAY/tasks');
});

async function swipeX(page: Page, startX: number, endX: number, y: number, endY = y) {
  const session = await page.context().newCDPSession(page);
  await session.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: startX, y }],
  });
  for (let i = 1; i <= 8; i++) {
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [
        {
          x: startX + ((endX - startX) * i) / 8,
          y: y + ((endY - y) * i) / 8,
        },
      ],
    });
    await page.waitForTimeout(14);
  }
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await session.detach();
}

test('horizontal swipe navigates day, three-day, week and month while ignoring edge and vertical swipes', async ({
  page,
}) => {
  await open(page);
  const midY = 500;

  // Day view: left -> next day, right -> prev day, edge swipe ignored
  await swipeX(page, 280, 120, midY);
  await expect(page.locator('.fc-col-header-cell .header-date')).toHaveText('17');
  await expect(page.locator('[data-strip-day="2026-12-17"]')).toHaveClass(/active/);

  // Android edge-back zone (x=12) must not flip page
  await swipeX(page, 12, 180, midY);
  await expect(page.locator('.fc-col-header-cell .header-date')).toHaveText('17');

  // Diagonal vertical-dominant swipe must not flip page
  await swipeX(page, 240, 170, midY, midY - 120);
  await expect(page.locator('.fc-col-header-cell .header-date')).toHaveText('17');

  // Swipe right returns to 16
  await swipeX(page, 120, 280, midY);
  await expect(page.locator('.fc-col-header-cell .header-date')).toHaveText('16');
  await expect(page.locator('[data-strip-day="2026-12-16"]')).toHaveClass(/active/);

  // 3-day view: swipe left advances by 3 days (16 -> 19), swipe right returns
  await chooseView(page, 'threeDay');
  await swipeX(page, 280, 120, midY);
  await expect(page.locator('.fc-col-header-cell .header-date').first()).toHaveText('19');
  await swipeX(page, 120, 280, midY);
  await expect(page.locator('.fc-col-header-cell .header-date').first()).toHaveText('16');

  // Week view: swipe left advances by 1 week (14 -> 21), swipe right returns
  await chooseView(page, 'week');
  await swipeX(page, 280, 120, midY);
  await expect(page.locator('.fc-col-header-cell .header-date').first()).toHaveText('21');
  await swipeX(page, 120, 280, midY);
  await expect(page.locator('.fc-col-header-cell .header-date').first()).toHaveText('14');

  // Month view: swipe left advances to January 2027, swipe right returns to December
  await chooseView(page, 'month');
  await swipeX(page, 280, 120, midY);
  await expect(page.locator('#mobile-month-title')).toHaveText('2027年1月');
  await swipeX(page, 120, 280, midY);
  await expect(page.locator('#mobile-month-title')).toHaveText('十二月');
});

test('a finger swipe scrolls the grid without dragging tasks or moving the toolbar', async ({
  page,
}) => {
  await open(page);
  const before = await page.evaluate(() => window.__calendarDebug!.snapshot!());
  const topbar = (await page.locator('.topbar').boundingBox())!;
  const strip = (await page.locator('#mobile-date-strip').boundingBox())!;
  const pane = (await page.locator('.fc-timegrid-body').locator('..').boundingBox())!;
  const original = await page
    .locator('.fc-timegrid-body')
    .evaluate((body) => body.closest<HTMLElement>('.fc-scroller')!.scrollTop);
  await touch(
    page,
    pane.x + pane.width - 15,
    pane.y + pane.height - 80,
    pane.y + pane.height - 230,
    0,
  );
  await expect
    .poll(() =>
      page
        .locator('.fc-timegrid-body')
        .evaluate((body) => body.closest<HTMLElement>('.fc-scroller')!.scrollTop),
    )
    .toBeGreaterThan(original);
  expect((await page.locator('.topbar').boundingBox())!.y).toBe(topbar.y);
  expect((await page.locator('#mobile-date-strip').boundingBox())!.y).toBe(strip.y);
  expect(await page.evaluate(() => window.__calendarDebug!.snapshot!())).toEqual(before);
});

test('short selected tasks have distinct resize targets without changing visual or native duration', async ({
  page,
}) => {
  await open(page);
  const event = page.locator('[data-item-id=demo-10]').first();
  await event.scrollIntoViewIfNeeded();
  const before = await page.evaluate(async () => ({
    task: await window.__calendarDebug!.getTask('demo-10'),
    item: window.__calendarDebug!.items().find((item) => item.id === 'demo-10'),
  }));
  const label = (await event.locator('.event-title').boundingBox())!;
  await touch(page, label.x + Math.min(35, label.width / 2), label.y + label.height / 2);
  await expect(event).toHaveClass(/fc-event-selected/);
  const top = (await event.locator('.fc-event-resizer-start').boundingBox())!;
  const bottom = (await event.locator('.fc-event-resizer-end').boundingBox())!;
  expect(top.y + top.height).toBeLessThanOrEqual(bottom.y + 0.5);
  expect(top.height).toBeGreaterThanOrEqual(12);
  expect(bottom.height).toBeGreaterThanOrEqual(12);
  expect(
    await page.evaluate(async () => ({
      task: await window.__calendarDebug!.getTask('demo-10'),
      item: window.__calendarDebug!.items().find((item) => item.id === 'demo-10'),
    })),
  ).toEqual(before);
});

for (const theme of ['light', 'dark'] as const) {
  test(`${theme}: phone modes and dialogs stay within narrow and keyboard-sized viewports`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: theme });
    await open(page);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    for (const mode of ['day', 'threeDay', 'week', 'month']) {
      await chooseView(page, mode);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      ).toBe(true);
      await page.screenshot({ path: `test-results/mobile-${theme}-${mode}.png` });
    }
    await page
      .locator('.fc-daygrid-day[data-date="2026-12-16"] .fc-daygrid-day-number')
      .tap();
    await page.locator('[data-action=new-day]').tap();
    await page.setViewportSize({ width: 320, height: 400 });
    await page.locator('#task-form [name=notes]').fill('手机软键盘可用高度模拟');
    await expect(page.locator('#task-form button[type=submit]')).toBeInViewport();
    const box = (await page.locator('#task-dialog').boundingBox())!;
    expect(box.width).toBeLessThanOrEqual(320);
    expect(box.height).toBeLessThanOrEqual(400);
    await page.screenshot({ path: `test-results/mobile-${theme}-keyboard.png` });
    await page.locator('[data-action=close-task]').tap();
    await page.locator('[data-action=views]').tap();
    await expect(page.locator('#view-dialog [data-view=month]')).toBeInViewport();
  });
}
