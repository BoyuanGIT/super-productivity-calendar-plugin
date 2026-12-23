import { test, expect, type Locator, type Page } from '@playwright/test';
import { complementaryShapes } from '../../src/core/engine';
import { chooseView, openFiltersTab } from './helpers';

async function configure(
  page: Page,
  values: { overlap?: string; theme?: 'light' | 'dark' },
) {
  if (values.theme) await page.emulateMedia({ colorScheme: values.theme });
  if (values.overlap) {
    await page.locator('[data-action=settings]').click();
    await page.locator('[name=overlap]').selectOption(values.overlap);
    await page.locator('#settings-form button[type=submit]').click();
    await expect(page.locator('#settings-dialog')).not.toBeVisible();
  }
}

async function bounds(event: Locator) {
  return event.evaluate((node) => {
    const frame = node.closest('.fc-timegrid-col-frame,.fc-daygrid-day-frame')!;
    const box = node.getBoundingClientRect();
    const inside = frame.getBoundingClientRect();
    return {
      left: box.left - inside.left,
      right: inside.right - box.right,
      width: box.width,
      available: inside.width,
      radius: getComputedStyle(node).borderRadius,
    };
  });
}

async function expectFlush(event: Locator) {
  await expect(async () => {
    const box = await bounds(event);
    expect(Math.abs(box.left), JSON.stringify(box)).toBeLessThan(0.15);
    expect(Math.abs(box.right), JSON.stringify(box)).toBeLessThan(0.15);
    expect(box.radius).toBe('0px');
  }).toPass();
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('[data-item-id=demo-8]').first()).toBeVisible();
});

for (const width of [390, 1440]) {
  test(`${width}: date headers align with every timed, all-day and month column`, async ({
    page,
  }) => {
    const before = await page.evaluate(() => window.__calendarDebug!.snapshot!());
    for (const mode of ['week', 'threeDay', 'month']) {
      await page.setViewportSize({ width: 390, height: 844 });
      await chooseView(page, mode);
      await page.setViewportSize({ width, height: 844 });
      const scroller = page.locator(
        mode === 'month' ? '.fc-daygrid-body' : '.fc-timegrid-body',
      );
      for (const scroll of [0, 300]) {
        await scroller.evaluate((body, top) => {
          body.closest<HTMLElement>('.fc-scroller')!.scrollTop = top;
        }, scroll);
        await expect(async () => {
          const columns = await page.evaluate((month) => {
            const headers = [...document.querySelectorAll('.fc-col-header-cell')];
            const groups = month
              ? [...document.querySelectorAll('.fc-daygrid-body tbody tr')].map((row) => [
                  ...row.querySelectorAll('.fc-daygrid-day'),
                ])
              : [
                  [...document.querySelectorAll('.fc-timegrid-col[data-date]')],
                  [...document.querySelectorAll('.fc-daygrid-body .fc-daygrid-day')],
                ];
            return groups.map((cells) =>
              cells.map((cell, index) => {
                const header = headers[index].getBoundingClientRect();
                const body = cell.getBoundingClientRect();
                return {
                  left: header.left - body.left,
                  right: header.right - body.right,
                };
              }),
            );
          }, mode === 'month');
          for (const row of columns) {
            expect(row).toHaveLength(mode === 'threeDay' ? 3 : 7);
            for (const edges of row) {
              expect(Math.abs(edges.left), JSON.stringify(edges)).toBeLessThan(0.15);
              expect(Math.abs(edges.right), JSON.stringify(edges)).toBeLessThan(0.15);
            }
          }
        }).toPass();
      }
      await page.screenshot({ path: `test-results/columns-${width}-${mode}.png` });
    }
    expect(await page.evaluate(() => window.__calendarDebug!.snapshot!())).toEqual(
      before,
    );
  });
}

for (const narrow of [false, true]) {
  test.describe(narrow ? 'narrow-scaled' : 'desktop', () => {
    test.use({ deviceScaleFactor: narrow ? 1.5 : 1 });
    for (const overlap of ['steps', 'columns']) {
      for (const view of ['day', 'week', 'month']) {
        test(`${view} ${overlap}: normal, completed and history rows fill the day interior`, async ({
          page,
        }) => {
          await configure(page, { overlap });
          await openFiltersTab(page);
          await page.locator('#project-list [data-project=personal]').click();
          if (narrow) await page.setViewportSize({ width: 390, height: 844 });
          await chooseView(page, view);
          const before = await page.evaluate(() => window.__calendarDebug!.snapshot!());
          for (const id of narrow && view === 'month'
            ? ['demo-21']
            : ['demo-13', 'demo-10', 'demo-21']) {
            const event = page.locator(`[data-item-id=${id}]`).first();
            await event.scrollIntoViewIfNeeded();
            await expectFlush(event);
          }
          const after = await page.evaluate(() => window.__calendarDebug!.snapshot!());
          expect(after.tasks).toEqual(before.tasks);
          expect(after.globalConfig).toEqual(before.globalConfig);
          await page.screenshot({
            path: `test-results/edges-${view}-${overlap}-${narrow ? 'narrow' : 'desktop'}.png`,
          });
        });
      }
    }
  });
}

for (const overlap of ['steps', 'columns']) {
  for (const identical of [true, false]) {
    test(`${overlap}: ${identical ? 'identical' : 'partial'} overlaps fill the width and keep separate hit areas`, async ({
      page,
    }) => {
      await page.evaluate(async (identical) => {
        const date = new Date();
        date.setHours(18, 0, 0, 0);
        await window.__calendarDebug!.mutateTask!('demo-8', {
          dueWithTime: date.getTime(),
          timeEstimate: 90 * 60_000,
        });
        await window.__calendarDebug!.mutateTask!('demo-9', {
          dueWithTime: date.getTime() + (identical ? 0 : 45 * 60_000),
          timeEstimate: 90 * 60_000,
        });
      }, identical);
      await configure(page, { overlap });
      await page.locator('[data-view=day]').click();
      const entries = await page.evaluate(() =>
        window
          .__calendarDebug!.items()
          .filter((i) => ['demo-8', 'demo-9'].includes(i.id)),
      );
      const shapes = complementaryShapes(entries);
      for (const entry of entries) {
        const event = page.locator(`[data-item-id=${entry.id}]`).first();
        await event.scrollIntoViewIfNeeded();
        if (overlap === 'steps') {
          await expect(event).toHaveClass(/stepped/);
          await expectFlush(event);
        } else {
          await expect(event).not.toHaveClass(/stepped/);
          const box = await bounds(event);
          expect(box.left).toBeGreaterThanOrEqual(-0.15);
          expect(box.right).toBeGreaterThanOrEqual(-0.15);
          expect(Math.abs(box.width - box.available / 2)).toBeLessThan(0.15);
          expect(Math.min(Math.abs(box.left), Math.abs(box.right))).toBeLessThan(0.15);
        }
        const box = (await event.boundingBox())!;
        const segments =
          overlap === 'steps'
            ? shapes.get(entry.id)!.segments
            : [{ start: entry.start, end: entry.end, left: 0, right: 1 }];
        for (const segment of segments) {
          const y =
            box.y +
            (box.height * ((segment.start + segment.end) / 2 - entry.start)) /
              (entry.end - entry.start);
          for (const x of [
            box.x + box.width * segment.left + 1,
            box.x + box.width * segment.right - 1,
          ]) {
            expect(
              await page.evaluate(
                ({ x, y }) =>
                  document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-item-id]')
                    ?.dataset.itemId,
                { x, y },
              ),
            ).toBe(entry.id);
          }
        }
      }
      await page.screenshot({
        path: `test-results/edges-${overlap}-${identical ? 'identical' : 'partial'}.png`,
      });
    });
  }
}

for (const theme of ['light', 'dark'] as const) {
  test(`${theme}: weekends match weekdays by default and can toggle full-day rest or hide shading`, async ({
    page,
  }) => {
    await configure(page, { theme });
    const before = await page.evaluate(() => window.__calendarDebug!.snapshot!());
    await page.locator('[data-view=week]').click();
    const readCols = () =>
      page.evaluate(() => {
        const select = (selector: string) => {
          const node = document.querySelector(selector)!;
          const frame = node.querySelector('.fc-timegrid-col-frame')!;
          return {
            shading: [...frame.querySelectorAll('.fc-non-business')]
              .map((bg) => ({
                top: bg.parentElement!.getBoundingClientRect().top,
                height: bg.parentElement!.getBoundingClientRect().height,
                color: getComputedStyle(bg).backgroundColor,
              }))
              .sort((a, b) => a.top - b.top),
            boundaries: frame.querySelectorAll('.work-boundary').length,
          };
        };
        return {
          mon: select('.fc-timegrid-col.fc-day-mon:not(.fc-day-other)'),
          sat: select('.fc-timegrid-col.fc-day-sat:not(.fc-day-other)'),
          sun: select('.fc-timegrid-col.fc-day-sun:not(.fc-day-other)'),
        };
      });

    // Default (weekendRest off): all 7 days share airy schedule shading and boundaries.
    const defaultCols = await readCols();
    expect(defaultCols.mon.shading).toHaveLength(3);
    expect(defaultCols.sat.shading).toHaveLength(3);
    expect(defaultCols.sun.shading).toHaveLength(3);
    expect(defaultCols.mon.boundaries).toBe(4);
    expect(defaultCols.sat.boundaries).toBe(4);
    await page.screenshot({ path: `test-results/weekends-week-${theme}.png` });

    // Check weekendRest -> Sat/Sun become full-day rest with 0 work/lunch boundaries.
    await page.locator('[data-action=settings]').click();
    await page.locator('[name=weekendRest]').check();
    await page.locator('#settings-form button[type=submit]').click();
    const restCols = await readCols();
    expect(restCols.sat.shading).toHaveLength(1);
    expect(restCols.sun.shading).toHaveLength(1);
    expect(restCols.sat.boundaries).toBe(0);
    expect(restCols.sun.boundaries).toBe(0);

    // Uncheck restShading -> shading turns transparent while weekday boundaries stay visible.
    await page.locator('[data-action=settings]').click();
    await page.locator('[name=restShading]').uncheck();
    await page.locator('#settings-form button[type=submit]').click();
    const unshadedCols = await readCols();
    expect(unshadedCols.mon.shading[0].color).toBe('rgba(0, 0, 0, 0)');
    expect(unshadedCols.mon.boundaries).toBe(4);

    const after = await page.evaluate(() => window.__calendarDebug!.snapshot!());
    expect(after.tasks).toEqual(before.tasks);
    expect(after.globalConfig).toEqual(before.globalConfig);
  });
}

test('dated untimed task on weekend appears in the all-day row without faking a time', async ({
  page,
}) => {
  const saturday = await page.evaluate(() => {
    const date = new Date();
    date.setDate(date.getDate() + ((6 - date.getDay() + 7) % 7));
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  });
  await page.evaluate(async (day) => {
    await window.__calendarDebug!.mutateTask!('demo-17', {
      dueDay: day,
      dueWithTime: null,
      timeEstimate: 0,
    });
  }, saturday);
  await expect(page.locator('[data-item-id=demo-17]').first()).toBeVisible();
  const entry = await page.evaluate(() =>
    window.__calendarDebug!.items().find((i) => i.id === 'demo-17'),
  );
  expect(entry?.allDay).toBe(true);
  const task = await page.evaluate(() => window.__calendarDebug!.getTask('demo-17'));
  expect(task!.dueWithTime).toBeNull();
  expect(task!.timeEstimate).toBe(0);
});

test('recurring previews also fill the date interior without manufacturing task fields', async ({
  page,
}) => {
  const before = await page.evaluate(() => window.__calendarDebug!.snapshot!());
  for (const view of ['week', 'month']) {
    await page.locator(`[data-view=${view}]`).click();
    const preview = page.locator('.preview-event').first();
    await preview.scrollIntoViewIfNeeded();
    await expectFlush(preview);
  }
  const after = await page.evaluate(() => window.__calendarDebug!.snapshot!());
  expect(after.tasks).toEqual(before.tasks);
  expect(after.taskRepeatCfgs).toEqual(before.taskRepeatCfgs);
});
