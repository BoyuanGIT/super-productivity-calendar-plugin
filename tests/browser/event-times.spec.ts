import { test, expect, type Locator, type Page } from '@playwright/test';
import { chooseView } from './helpers';
import type { Task } from '../../src/types';
import { clockTime, MINUTE } from '../../src/core/dates';

async function task(page: Page): Promise<Task> {
  return page.evaluate(async () => (await window.__calendarDebug!.getTask('demo-8'))!);
}

async function prepare(
  page: Page,
  minutes = 90,
  options: { overlap?: string; compact?: boolean; english?: boolean } = {},
) {
  await page.goto('/');
  await expect(page.locator('[data-item-id=demo-8]').first()).toBeVisible();
  await page.evaluate(async (minutes) => {
    const date = new Date();
    date.setHours(18, 0, 0, 0);
    await window.__calendarDebug!.mutateTask!('demo-8', {
      dueWithTime: date.getTime(),
      timeEstimate: minutes * 60_000,
      title: '时间与标题布局验证：' + '这是需要保留第二行的任务标题。'.repeat(15),
    });
  }, minutes);
  if (options.overlap || options.compact || options.english) {
    await page.locator('[data-action=settings]').click();
    if (options.overlap)
      await page.locator('[name=overlap]').selectOption(options.overlap);
    if (options.compact) await page.locator('[name=density]').selectOption('compact');
    if (options.english) await page.locator('[name=language]').selectOption('en');
    await page.locator('#settings-form button[type=submit]').click();
    await expect(page.locator('#settings-dialog')).not.toBeVisible();
  }
  await page.locator('[data-view=day]').click();
  const event = page.locator('[data-item-id=demo-8]:not(.fc-event-mirror)').first();
  await expect(async () => {
    await event.scrollIntoViewIfNeeded();
    await event.evaluate((node) => node.scrollIntoView({ block: 'center' }));
    await expect(event.locator('.event-time-start')).toHaveText('18:00');
  }).toPass();
  return event;
}

async function readableTitle(event: Locator, lines = 2) {
  await expect(async () => {
    const bounds = await event.evaluate((node) => {
      const title = node.querySelector('.event-title')!;
      const label = node.querySelector('.event-label')!;
      const footer = node.querySelector('.event-end-time');
      const rect = title.getBoundingClientRect();
      return {
        height: rect.height,
        line: parseFloat(getComputedStyle(title).lineHeight),
        bottom: rect.bottom,
        limit: label.getBoundingClientRect().bottom,
        footer: footer?.getBoundingClientRect().top,
        atBottom: node.classList.contains('end-at-bottom'),
      };
    });
    expect(bounds.height).toBeGreaterThanOrEqual(bounds.line * lines - 0.5);
    expect(bounds.bottom).toBeLessThanOrEqual(bounds.limit + 0.5);
    if (bounds.atBottom) expect(bounds.bottom).toBeLessThan(bounds.footer!);
  }).toPass();
}

for (const overlap of ['steps', 'columns']) {
  test(`${overlap}: short range at top and tall end at bottom preserve two title lines`, async ({
    page,
  }) => {
    const event = await prepare(page, 30, { overlap });
    await expect(event).not.toHaveClass(/end-at-bottom/);
    await expect(event.locator('.event-time-end')).toHaveText(' - 18:30');
    await readableTitle(event);
    await page.screenshot({ path: `test-results/time-short-${overlap}.png` });
    await page.evaluate(async () => {
      await window.__calendarDebug!.mutateTask!('demo-8', {
        timeEstimate: 90 * 60_000,
      });
    });
    await expect(event).toHaveClass(/end-at-bottom/);
    await expect(event.locator('.event-end-time')).toHaveText('19:30');
    await readableTitle(event);
    await page.screenshot({ path: `test-results/time-tall-${overlap}.png` });
  });
}

test('stepped end label stays in its last visible segment without covering its peer', async ({
  page,
}) => {
  const event = await prepare(page);
  await page.evaluate(async () => {
    const start = (await window.__calendarDebug!.getTask('demo-8'))!.dueWithTime!;
    await window.__calendarDebug!.mutateTask!('demo-9', {
      dueWithTime: start + 45 * 60_000,
      timeEstimate: 90 * 60_000,
    });
  });
  await expect.poll(() => event.evaluate((node) => node.style.clipPath)).toContain('50%');
  await expect(event.locator('.event-end-time')).toBeVisible();
  const footer = (await event.locator('.event-end-time').boundingBox())!;
  const box = (await event.boundingBox())!;
  expect(footer.x + footer.width).toBeLessThanOrEqual(box.x + box.width / 2 + 0.5);
  expect(
    await page.evaluate(
      (point) =>
        document
          .elementFromPoint(point.x, point.y)
          ?.closest<HTMLElement>('[data-item-id]')?.dataset.itemId,
      { x: footer.x + footer.width / 2, y: footer.y + footer.height / 2 },
    ),
  ).toBe('demo-8');
  await readableTitle(event);
  await page.screenshot({ path: 'test-results/time-stepped-end.png' });
});

for (const edge of ['start', 'end'] as const) {
  test(`resize ${edge}: live snapped time matches release and does not write during movement`, async ({
    page,
  }) => {
    const event = await prepare(page, 90, { english: edge === 'start' });
    const before = await task(page);
    await event.hover();
    const handle = (await event.locator(`.fc-event-resizer-${edge}`).boundingBox())!;
    const x = handle.x + handle.width / 2;
    const y = handle.y + handle.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + (edge === 'start' ? -44 : 44), { steps: 12 });
    const hint = page.locator('#resize-time-hint');
    await expect(hint).toBeVisible();
    await expect(hint).toHaveAttribute('data-edge', edge);
    const first = await hint.getAttribute(edge === 'start' ? 'data-start' : 'data-end');
    await page.mouse.move(x, y + (edge === 'start' ? -78 : 78), { steps: 12 });
    await expect(hint).not.toHaveAttribute(
      edge === 'start' ? 'data-start' : 'data-end',
      first!,
    );
    const candidateStart = Number(await hint.getAttribute('data-start'));
    const candidateEnd = Number(await hint.getAttribute('data-end'));
    expect(
      new Date(edge === 'start' ? candidateStart : candidateEnd).getMinutes() % 15,
    ).toBe(0);
    await expect(hint.locator('strong')).toHaveText(
      `${edge === 'start' ? 'Start time' : '预计结束'}: ${clockTime(edge === 'start' ? candidateStart : candidateEnd)}`,
    );
    await expect(hint.locator('span')).toContainText(
      `${Math.round((candidateEnd - candidateStart) / MINUTE)} ${edge === 'start' ? 'minutes' : '分钟'}`,
    );
    expect(await task(page)).toEqual(before);
    await expect(page.locator('.fc-event-mirror .event-time-start').first()).toHaveText(
      clockTime(candidateStart),
    );
    await page.screenshot({ path: `test-results/time-resize-${edge}.png` });
    await page.mouse.up();
    await expect(hint).not.toBeVisible();
    await expect.poll(async () => (await task(page)).dueWithTime).toBe(candidateStart);
    await expect
      .poll(async () => (await task(page)).timeEstimate)
      .toBe(candidateEnd - candidateStart);
    await expect(event.locator('.event-end-time')).toHaveText(clockTime(candidateEnd));
  });
}

test('invalid resize hides the hint and releasing outside leaves the task unchanged', async ({
  page,
}) => {
  const event = await prepare(page);
  const before = await task(page);
  await event.hover();
  const handle = (await event.locator('.fc-event-resizer-end').boundingBox())!;
  const x = handle.x + handle.width / 2;
  const y = handle.y + handle.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 50, { steps: 12 });
  await expect(page.locator('#resize-time-hint')).toBeVisible();
  await page.mouse.move(5, y + 50, { steps: 10 });
  await expect(page.locator('#resize-time-hint')).not.toBeVisible();
  await page.mouse.up();
  await expect(page.locator('#resize-time-hint')).not.toBeVisible();
  await expect(event).toBeVisible();
  expect(await task(page)).toEqual(before);
});

test('unestimated display never labels a fallback end, even after completion', async ({
  page,
}) => {
  const event = await prepare(page, 0);
  await expect(event.locator('.event-time-end,.event-end-time')).toHaveCount(0);
  await expect(event).toHaveAttribute('title', /未设置预计时长/);
  await expect(event.locator('.event-title')).toBeVisible();
  const before = await task(page);
  await event.locator('.event-title').click();
  await page.locator('[data-action=complete]').click();
  await expect(event).toHaveClass(/done-event/);
  await expect(event.locator('.event-time-end,.event-end-time')).toHaveCount(0);
  const after = await task(page);
  expect(after.timeEstimate).toBe(0);
  expect(after.dueWithTime).toBe(before.dueWithTime);
});

test('completed tasks show estimate rather than the actual completion timestamp', async ({
  page,
}) => {
  const event = await prepare(page);
  await page.evaluate(async () => {
    const done = new Date();
    done.setHours(21, 13, 0, 0);
    await window.__calendarDebug!.mutateTask!('demo-8', {
      isDone: true,
      doneOn: done.getTime(),
    });
  });
  await expect(event).toHaveClass(/done-event/);
  await expect(event.locator('.event-end-time')).toHaveText('19:30');
  await expect(event).not.toHaveText(/21:13/);
});

test('compact narrow day retains title and estimated end without overflow', async ({
  page,
}) => {
  const event = await prepare(page, 90, { compact: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await event.scrollIntoViewIfNeeded();
  await expect(event).toHaveClass(/end-at-bottom/);
  await readableTitle(event);
  await page.screenshot({ path: 'test-results/time-narrow-compact.png' });
  await page.evaluate(async () => {
    await window.__calendarDebug!.mutateTask!('demo-8', {
      timeEstimate: 15 * 60_000,
    });
  });
  await expect(event).not.toHaveClass(/end-at-bottom/);
  await expect(event.locator('.event-time-end')).toHaveText(' - 18:15');
  await readableTitle(event, 1);
  expect(
    await event.evaluate((node) => {
      const label = node.querySelector('.event-label')!;
      return label.getBoundingClientRect().right <= node.getBoundingClientRect().right;
    }),
  ).toBe(true);
  await page.screenshot({ path: 'test-results/time-tiny-compact.png' });
});

test('cross-midnight end is marked and only the terminal fragment has a footer', async ({
  page,
}) => {
  const event = await prepare(page, 120);
  const next = await page.evaluate(async () => {
    const date = new Date();
    date.setHours(23, 30, 0, 0);
    await window.__calendarDebug!.mutateTask!('demo-8', {
      dueWithTime: date.getTime(),
    });
    date.setDate(date.getDate() + 1);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  });
  await event.scrollIntoViewIfNeeded();
  await expect(event.locator('.event-time-end')).toHaveText(' - 01:30 (+1)');
  await expect(event.locator('.event-end-time')).toHaveCount(0);
  await page.locator(`[data-day="${next}"]`).click();
  await event.scrollIntoViewIfNeeded();
  await expect(event.locator('.event-end-time')).toHaveText('01:30 (+1)');
  await expect(event).toHaveClass(/end-at-bottom/);
  await page.screenshot({ path: 'test-results/time-cross-midnight.png' });
});

test('month and untimed history do not acquire fabricated end labels', async ({
  page,
}) => {
  const event = await prepare(page);
  const before = await task(page);
  await page.locator('[data-view=month]').click();
  await expect(event.locator('.event-time-start')).toHaveText('18:00');
  await expect(event.locator('.event-time-end,.event-end-time')).toHaveCount(0);
  const history = page.locator('[data-item-id=demo-21]').first();
  await expect(
    history.locator('.event-time-start,.event-time-end,.event-end-time'),
  ).toHaveCount(0);
  expect(await task(page)).toEqual(before);
});

test('unestimated resize uses the configured five-minute snap and only saves on release', async ({
  page,
}) => {
  const event = await prepare(page, 0);
  await page.locator('[data-action=settings]').click();
  await page.locator('[name=snapMinutes]').selectOption('5');
  await page.locator('#settings-form button[type=submit]').click();
  await expect(async () => {
    await event.scrollIntoViewIfNeeded();
    await event.evaluate((node) => node.scrollIntoView({ block: 'center' }));
  }).toPass();
  const before = await task(page);
  await event.hover();
  const handle = (await event.locator('.fc-event-resizer-end').boundingBox())!;
  const x = handle.x + handle.width / 2;
  const y = handle.y + handle.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 43, { steps: 12 });
  const hint = page.locator('#resize-time-hint');
  await expect(hint).toBeVisible();
  const start = Number(await hint.getAttribute('data-start'));
  const end = Number(await hint.getAttribute('data-end'));
  expect(new Date(end).getMinutes() % 5).toBe(0);
  expect(await task(page)).toEqual(before);
  await expect(page.locator('.fc-event-mirror .event-time-end').first()).toHaveText(
    ` - ${clockTime(end)}`,
  );
  await page.mouse.up();
  await expect(hint).not.toBeVisible();
  await expect.poll(async () => (await task(page)).timeEstimate).toBe(end - start);
  await expect(event.locator('.event-time-end')).toHaveText(` - ${clockTime(end)}`);
});

test('a tiny terminal stepped fragment falls back to the top range', async ({ page }) => {
  const event = await prepare(page);
  await page.evaluate(async () => {
    const start = (await window.__calendarDebug!.getTask('demo-8'))!.dueWithTime!;
    await window.__calendarDebug!.mutateTask!('demo-9', {
      dueWithTime: start + 85 * 60_000,
      timeEstimate: 90 * 60_000,
    });
  });
  await expect.poll(() => event.evaluate((node) => node.style.clipPath)).toContain('50%');
  await expect(event).not.toHaveClass(/end-at-bottom/);
  await expect(event.locator('.event-time-end')).toHaveText(' - 19:30');
  await readableTitle(event);
});

test('narrow week clips time text within its own column without losing the title', async ({
  page,
}) => {
  const event = await prepare(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await chooseView(page, 'week');
  await event.scrollIntoViewIfNeeded();
  await readableTitle(event);
  const labelBox = (await event.locator('.event-label').boundingBox())!;
  const eventBox = (await event.boundingBox())!;
  expect(labelBox.x).toBeGreaterThanOrEqual(eventBox.x);
  expect(labelBox.x + labelBox.width).toBeLessThanOrEqual(eventBox.x + eventBox.width);
  const footer = event.locator('.event-end-time');
  if (await footer.isVisible()) {
    expect(
      await footer.evaluate(
        (node) => node.scrollWidth <= node.getBoundingClientRect().width + 0.5,
      ),
    ).toBe(true);
  } else await expect(event.locator('.event-time-end')).toBeVisible();
  await page.screenshot({ path: 'test-results/time-narrow-week.png' });
});
