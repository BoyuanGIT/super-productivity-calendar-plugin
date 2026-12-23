import { expect, test, type Page } from '@playwright/test';
import { chooseView, openFiltersTab, openSettings } from './helpers';
import { gridMinute } from '../../src/core/time-grid';

async function open(page: Page) {
  await page.clock.setFixedTime(new Date('2026-12-16T10:00:00+08:00'));
  await page.goto('/');
  await expect
    .poll(() => page.evaluate(() => window.__calendarDebug?.items().length || 0))
    .toBeGreaterThan(5);
  await chooseView(page, 'day');
}

function lane(page: Page, time: string) {
  return page.locator(
    `.fc-timegrid-slots .fc-timegrid-slot-lane[data-time="${time}:00"]`,
  );
}

async function height(page: Page, time: string) {
  return lane(page, time).evaluate((node) => node.getBoundingClientRect().height);
}

test('empty rest and lunch rows are quarter height; work and occupied rows stay normal', async ({
  page,
}) => {
  await open(page);
  const before = await page.evaluate(() => window.__calendarDebug!.snapshot!());
  const normal = await height(page, '09:00');
  for (const time of ['02:00', '02:30', '12:00', '12:30', '20:00', '20:30']) {
    await expect(lane(page, time)).toHaveClass(/cw-compressed-slot/);
    expect(Math.abs((await height(page, time)) / normal - 0.25)).toBeLessThan(0.015);
  }
  const hour = (await lane(page, '02:00').boundingBox())!;
  const half = (await lane(page, '02:30').boundingBox())!;
  const next = (await lane(page, '03:00').boundingBox())!;
  expect(Math.abs(half.y - (hour.y + next.y) / 2)).toBeLessThan(1);
  expect(
    await lane(page, '02:30').evaluate((node) => getComputedStyle(node).borderTopStyle),
  ).toBe('dashed');
  await expect(lane(page, '08:30')).toHaveClass(/cw-compressed-slot/);
  await expect(lane(page, '15:30')).not.toHaveClass(/cw-compressed-slot/);
  expect(await height(page, '15:30')).toBe(normal);
  expect(await page.evaluate(() => window.__calendarDebug!.snapshot!())).toEqual(before);
  await page.screenshot({ path: 'test-results/compression-day.png' });
});

for (const mobile of [false, true]) {
  test(`${mobile ? 'narrow' : 'desktop'}: rest expansion preserves task alignment, is reversible and never writes task data`, async ({
    page,
  }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    await open(page);
    await page.evaluate(() =>
      window.__calendarDebug!.mutateTask!('demo-13', {
        dueWithTime: new Date('2026-12-16T08:30:00+08:00').getTime(),
        timeEstimate: 30 * 60_000,
      }),
    );
    const before = await page.evaluate(() => window.__calendarDebug!.snapshot!());
    const event = page.locator('[data-item-id=demo-13]').first();
    const aligned = async () => {
      await expect(event.locator('.event-time-start')).toHaveText('08:30');
      await expect(async () => {
        const block = (await event.boundingBox())!;
        const start = (await lane(page, '08:30').boundingBox())!;
        const end = (await lane(page, '09:00').boundingBox())!;
        expect(Math.abs(block.y - start.y)).toBeLessThan(2);
        expect(Math.abs(block.y + block.height - end.y)).toBeLessThan(3);
      }).toPass({ timeout: 2500 });
    };
    const toggle = async () => {
      if (mobile) {
        await page.locator('[data-action=tools]').click();
        await page.locator('#tools-dialog [data-action=rest-toggle]').click();
      } else await page.locator('.view-controls [data-action=rest-toggle]').click();
    };
    const viewportMinute = async () => {
      const { top, rows } = await lane(page, '00:00').evaluate((node) => {
        const grid = node.closest('.fc-timegrid-slots')!;
        const origin = grid.getBoundingClientRect().top;
        return {
          top: grid.closest<HTMLElement>('.fc-scroller')!.scrollTop,
          rows: [...grid.querySelectorAll<HTMLElement>('.fc-timegrid-slot-lane')].map(
            (slot) => ({
              minute:
                Number(slot.dataset.time!.slice(0, 2)) * 60 +
                Number(slot.dataset.time!.slice(3, 5)),
              top: slot.getBoundingClientRect().top - origin,
              height: slot.getBoundingClientRect().height,
            }),
          ),
        };
      });
      return gridMinute(top, rows, 30);
    };
    for (const mode of mobile ? ['day', 'threeDay', 'week'] : ['day', 'week']) {
      await chooseView(page, mode);
      await aligned();
      const scrollAnchor = await viewportMinute();
      await toggle();
      await expect(page.locator('.cw-compressed-slot')).toHaveCount(0);
      expect(await height(page, '02:00')).toBe(await height(page, '09:00'));
      await aligned();
      expect(Math.abs((await viewportMinute()) - scrollAnchor)).toBeLessThan(2);
      await page.screenshot({
        path: `test-results/expansion-${mobile ? 'narrow' : 'desktop'}-${mode}.png`,
      });
      await page.reload();
      await expect(page.locator('.cw-compressed-slot')).toHaveCount(0);
      await aligned();
      await toggle();
      await expect(lane(page, '02:00')).toHaveClass(/cw-compressed-slot/);
      await aligned();
    }
    expect(await page.evaluate(() => window.__calendarDebug!.snapshot!())).toEqual(
      before,
    );
  });
}

test('completed occupied rest hours stay expanded, including visual unestimated duration', async ({
  page,
}) => {
  await open(page);
  await page.evaluate(async () => {
    await window.__calendarDebug!.mutateTask!('demo-10', {
      dueWithTime: new Date('2026-12-16T03:00:00+08:00').getTime(),
    });
  });
  await expect(lane(page, '03:00')).not.toHaveClass(/cw-compressed-slot/);
  await expect(lane(page, '03:30')).toHaveClass(/cw-compressed-slot/);
  const task = await page.evaluate(
    async () => (await window.__calendarDebug!.getTask('demo-10'))!,
  );
  expect(task.isDone).toBe(true);
  expect(task.timeEstimate).toBe(0);
  await openFiltersTab(page);
  await page.locator('#show-completed').uncheck();
  await expect(lane(page, '03:00')).toHaveClass(/cw-compressed-slot/);
});

test('three-day and week occupancy expands the same clock rows in every column', async ({
  page,
}) => {
  await open(page);
  await page.evaluate(async () => {
    await window.__calendarDebug!.mutateTask!('demo-14', {
      dueWithTime: new Date('2026-12-17T06:00:00+08:00').getTime(),
      timeEstimate: 30 * 60_000,
    });
  });
  await expect(lane(page, '06:00')).toHaveClass(/cw-compressed-slot/);
  for (const mode of ['threeDay', 'week']) {
    await page.setViewportSize({ width: mode === 'threeDay' ? 390 : 1440, height: 844 });
    await chooseView(page, mode);
    await expect(lane(page, '06:00')).not.toHaveClass(/cw-compressed-slot/);
    const normal = await height(page, '06:00');
    expect(normal).toBe(await height(page, '09:00'));
    await expect(lane(page, '06:30')).toHaveClass(/cw-compressed-slot/);
    await page.screenshot({ path: `test-results/compression-${mode}.png` });
  }
});

test('cross-day occupied intervals and preview times never collapse under a task', async ({
  page,
}) => {
  await open(page);
  await page.evaluate(async () => {
    await window.__calendarDebug!.mutateTask!('demo-13', {
      dueWithTime: new Date('2026-12-16T23:30:00+08:00').getTime(),
      timeEstimate: 120 * 60_000,
    });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await chooseView(page, 'threeDay');
  for (const time of ['00:00', '00:30', '01:00', '23:30', '08:30'])
    await expect(lane(page, time)).not.toHaveClass(/cw-compressed-slot/);
  await expect(lane(page, '01:30')).toHaveClass(/cw-compressed-slot/);
});

test('filtering does not reflow occupied rest rows or change placement records', async ({
  page,
}) => {
  await open(page);
  await page.evaluate(async () => {
    await window.__calendarDebug!.mutateTask!('demo-13', {
      dueWithTime: new Date('2026-12-16T06:00:00+08:00').getTime(),
    });
  });
  await expect(lane(page, '06:00')).not.toHaveClass(/cw-compressed-slot/);
  const before = await page.evaluate(async () => window.__calendarDebug!.snapshot!());
  await openFiltersTab(page);
  await page.locator('#project-list [data-project=design]').click();
  await expect(page.locator('[data-item-id=demo-13]')).toHaveCount(0);
  await expect(lane(page, '06:00')).not.toHaveClass(/cw-compressed-slot/);
  expect(await page.evaluate(() => window.__calendarDebug!.snapshot!())).toEqual(before);
});

test('dragging into compressed rest freezes geometry until release and saves the correct start', async ({
  page,
}) => {
  await open(page);
  await page.evaluate(async () => {
    await window.__calendarDebug!.mutateTask!('demo-13', {
      dueWithTime: new Date('2026-12-16T06:00:00+08:00').getTime(),
      timeEstimate: 30 * 60_000,
    });
  });
  const event = page.locator('[data-item-id=demo-13]').first();
  await expect(event.locator('.event-time-start')).toHaveText('06:00');
  await page.locator('.fc-timegrid-body').evaluate((body) => {
    document
      .getElementById('calendar')!
      .dispatchEvent(new WheelEvent('wheel', { deltaY: -1 }));
    body.closest<HTMLElement>('.fc-scroller')!.scrollTop = 0;
  });
  await expect(async () => {
    await event.scrollIntoViewIfNeeded();
  }).toPass();
  const source = (await event.boundingBox())!;
  const target = (await lane(page, '07:00').boundingBox())!;
  await expect(lane(page, '07:00')).toHaveClass(/cw-compressed-slot/);
  const before = await height(page, '07:00');
  const x = source.x + Math.min(30, source.width / 2);
  await page.mouse.move(x, source.y + source.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, target.y + 4, { steps: 12 });
  await expect(page.locator('.fc-event-mirror')).toBeVisible();
  const candidateTime = await page
    .locator('.fc-event-mirror .event-time-start')
    .textContent();
  expect(candidateTime).toMatch(/^07:(00|15)$/);
  await expect(lane(page, '07:00')).toHaveClass(/cw-compressed-slot/);
  expect(await height(page, '07:00')).toBe(before);
  await page
    .locator('.fc-timegrid-body')
    .evaluate(() =>
      window.__calendarDebug!.mutateTask!('demo-17', { title: '拖动时刷新' }),
    );
  await expect(lane(page, '07:00')).toHaveClass(/cw-compressed-slot/);
  await page.mouse.up();
  await expect
    .poll(() =>
      page.evaluate(
        async () => (await window.__calendarDebug!.getTask('demo-13'))!.dueWithTime,
      ),
    )
    .toBe(new Date(`2026-12-16T${candidateTime}:00+08:00`).getTime());
  await expect(lane(page, '07:00')).not.toHaveClass(/cw-compressed-slot/);
  expect(
    await page.evaluate(
      async () => (await window.__calendarDebug!.getTask('demo-13'))!.timeEstimate,
    ),
  ).toBe(30 * 60_000);
});

test('selecting a compressed empty row opens and saves the actual snapped clock time', async ({
  page,
}) => {
  await open(page);
  await page.locator('.fc-timegrid-body').evaluate((body) => {
    document
      .getElementById('calendar')!
      .dispatchEvent(new WheelEvent('wheel', { deltaY: -1 }));
    body.closest<HTMLElement>('.fc-scroller')!.scrollTop = 0;
  });
  const row = (await lane(page, '06:00').boundingBox())!;
  await page.mouse.click(row.x + row.width / 2, row.y + row.height / 4);
  await expect(page.locator('#task-dialog')).toBeVisible();
  await expect(page.locator('#task-form [name=time]')).toHaveValue('06:00');
  await expect(page.locator('#task-form [name=estimate]')).toHaveValue('15');
  await page.locator('#task-form [name=title]').fill('压缩区明确选择的任务');
  await page.locator('#task-form button[type=submit]').click();
  const task = await page.evaluate(async () =>
    Object.values((await window.__calendarDebug!.snapshot!()).tasks).find(
      (task) => task.title === '压缩区明确选择的任务',
    )!,
  );
  expect(task.dueWithTime).toBe(new Date('2026-12-16T06:00:00+08:00').getTime());
  expect(task.timeEstimate).toBe(15 * 60_000);
  await expect(lane(page, '06:00')).not.toHaveClass(/cw-compressed-slot/);
});

for (const mobile of [false, true]) {
  test(`${mobile ? 'narrow' : 'desktop'}: midnight label is entirely visible and stays centered on its true line`, async ({
    page,
  }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    await open(page);
    await page.locator('.fc-timegrid-body').evaluate((body) => {
      document
        .getElementById('calendar')!
        .dispatchEvent(new WheelEvent('wheel', { deltaY: -1 }));
      body.closest<HTMLElement>('.fc-scroller')!.scrollTop = 0;
    });
    const row = lane(page, '00:00');
    const label = row.locator('..').locator('.fc-timegrid-slot-label-cushion');
    const a = (await label.boundingBox())!;
    const b = (await row.boundingBox())!;
    const pane = (await page.locator('.fc-timegrid-body').locator('..').boundingBox())!;
    expect(a.y).toBeGreaterThanOrEqual(pane.y);
    expect(Math.abs(a.y + a.height / 2 - b.y)).toBeLessThan(1);
    expect(a.y + a.height).toBeLessThan(pane.y + pane.height);
    const shot = await label.screenshot();
    expect(shot.length).toBeGreaterThan(150);
    await page.screenshot({
      path: `test-results/compression-midnight-${mobile ? 'narrow' : 'desktop'}.png`,
    });
  });
}

test('host settings are the sole rest definition; disabled work hours leave the day expanded', async ({
  page,
}) => {
  await open(page);
  await page.evaluate(async () =>
    window.__calendarDebug!.updateConfig!({
      schedule: {
        isWorkStartEndEnabled: true,
        workStart: '08:30',
        workEnd: '17:30',
        isLunchBreakEnabled: false,
      },
    }),
  );
  await expect(lane(page, '08:00')).toHaveClass(/cw-compressed-slot/);
  await expect(lane(page, '08:30')).not.toHaveClass(/cw-compressed-slot/);
  await expect(lane(page, '17:00')).not.toHaveClass(/cw-compressed-slot/);
  await expect(lane(page, '17:30')).toHaveClass(/cw-compressed-slot/);
  await expect(lane(page, '12:00')).not.toHaveClass(/cw-compressed-slot/);
  const axisLabel = (time: string) =>
    lane(page, time).locator('..').locator('.fc-timegrid-slot-label-cushion');
  await expect(axisLabel('08:00')).toHaveText('08:00');
  await expect(axisLabel('08:30')).toHaveText('08:30');
  await expect(axisLabel('09:30')).toHaveText('');
  await expect(axisLabel('17:30')).toHaveText('17:30');
  expect(
    await lane(page, '08:30').evaluate((node) => getComputedStyle(node).borderTopStyle),
  ).toBe('dashed');
  const label800 = (await axisLabel('08:00').boundingBox())!;
  const label830 = (await axisLabel('08:30').boundingBox())!;
  const lane830 = (await lane(page, '08:30').boundingBox())!;
  expect(label830.y).toBeGreaterThan(label800.y + label800.height);
  expect(Math.abs(label830.y + label830.height / 2 - lane830.y)).toBeLessThan(1);
  await lane(page, '08:30').evaluate((node) => node.scrollIntoView({ block: 'center' }));
  await page.screenshot({ path: 'test-results/compression-half-hour-boundary.png' });
  await page.evaluate(async () =>
    window.__calendarDebug!.updateConfig!({
      schedule: { isWorkStartEndEnabled: false, isLunchBreakEnabled: false },
    }),
  );
  await expect(page.locator('.cw-compressed-slot')).toHaveCount(0);
  await expect(axisLabel('08:30')).toHaveText('');
  await expect(axisLabel('17:30')).toHaveText('');
  await openSettings(page);
  await expect(page.locator('[name=workStart],[name=workEnd]')).toHaveCount(0);
});

test('non-grid work boundaries such as 17:40 render an aligned axis label', async ({
  page,
}) => {
  await open(page);
  await page.evaluate(async () =>
    window.__calendarDebug!.updateConfig!({
      schedule: {
        isWorkStartEndEnabled: true,
        workStart: '08:30',
        workEnd: '17:40',
        isLunchBreakEnabled: false,
      },
    }),
  );
  const label = page.locator('.cw-axis-boundary-label[data-boundary-time="17:40"]');
  await expect(label).toHaveText('17:40');
  const boundary = page.locator('.work-boundary[data-boundary=workEnd]').first();
  await boundary.scrollIntoViewIfNeeded();
  const labelBox = (await label.boundingBox())!;
  const boundaryBox = (await boundary.boundingBox())!;
  expect(Math.abs(labelBox.y + labelBox.height / 2 - boundaryBox.y)).toBeLessThan(2);
});
