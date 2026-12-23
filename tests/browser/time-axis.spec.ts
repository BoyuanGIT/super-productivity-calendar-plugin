import { test, expect } from '@playwright/test';
import { chooseView, openSettings } from './helpers';

const cases = [
  {
    name: 'day-default',
    view: 'day',
    minutes: 30,
    width: 1,
    density: 'comfortable',
    scale: 1,
  },
  {
    name: 'week-thick',
    view: 'week',
    minutes: 15,
    width: 3,
    density: 'comfortable',
    scale: 1,
  },
  {
    name: 'day-compact',
    view: 'day',
    minutes: 5,
    width: 2,
    density: 'compact',
    scale: 1,
  },
  {
    name: 'week-scaled',
    view: 'week',
    minutes: 10,
    width: 3,
    density: 'compact',
    scale: 1.25,
  },
  {
    name: 'day-hourly',
    view: 'day',
    minutes: 60,
    width: 2,
    density: 'comfortable',
    scale: 1.5,
  },
  {
    name: 'day-narrow',
    view: 'day',
    minutes: 30,
    width: 1,
    density: 'compact',
    scale: 1.5,
    narrow: true,
  },
] as const;

for (const scenario of cases) {
  test.describe(scenario.name, () => {
    test.use({ deviceScaleFactor: scenario.scale });

    test('time glyphs align with the grid and lines never enter the label column', async ({
      page,
    }) => {
      if ('narrow' in scenario) await page.setViewportSize({ width: 390, height: 844 });
      await page.goto('/');
      await expect(page.locator('[data-item-id=demo-8]').first()).toBeVisible();
      const before = await page.evaluate(() => window.__calendarDebug!.snapshot!());
      await openSettings(page);
      await page.locator('[name=gridMinutes]').selectOption(String(scenario.minutes));
      await page.locator('[name=gridWidth]').fill(String(scenario.width));
      await page.locator('[name=density]').selectOption(scenario.density);
      await page.locator('[name=theme]').selectOption('light');
      await page.locator('[name=useGridColor]').check();
      await page.locator('[name=gridColor]').fill('#bd3646');
      await page.locator('#settings-form button[type=submit]').click();
      await chooseView(page, scenario.view);

      const row = page
        .locator('.fc-timegrid-slots tr')
        .filter({ has: page.locator('[data-time="09:00:00"]') })
        .first();
      await row.evaluate((node) => node.scrollIntoView({ block: 'center' }));
      const label = row.locator('.fc-timegrid-slot-label-cushion');
      const lane = row.locator('.fc-timegrid-slot-lane');
      const labelBox = (await label.boundingBox())!;
      const laneBox = (await lane.boundingBox())!;
      expect(Math.abs(labelBox.y + labelBox.height / 2 - laneBox.y)).toBeLessThan(1);
      expect(labelBox.x + labelBox.width).toBeLessThan(laneBox.x);
      expect(
        await page
          .locator('.fc-timegrid-slot-label')
          .evaluateAll((nodes) =>
            nodes.every((node) => getComputedStyle(node).borderTopWidth === '0px'),
          ),
      ).toBe(true);

      // Isolate the full grid stroke from events that paint over half of it.
      await page.addStyleTag({
        content: '.fc-timegrid-col-events { visibility: hidden; }',
      });
      // Inspect rendered pixels, not just the line box surrounding the text.
      const shot = await page.screenshot({
        path: `test-results/time-axis-${scenario.name}.png`,
      });
      const pixels = await page.evaluate(
        async ({ image, label, lane, strokeWidth }) => {
          const bitmap = new Image();
          bitmap.src = `data:image/png;base64,${image}`;
          await bitmap.decode();
          const canvas = document.createElement('canvas');
          canvas.width = bitmap.width;
          canvas.height = bitmap.height;
          const context = canvas.getContext('2d')!;
          context.drawImage(bitmap, 0, 0);
          const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
          const scale = bitmap.width / innerWidth;
          const glyphRows: number[] = [];
          const lineRows: number[] = [];
          let gutterLinePixels = 0;
          for (
            let y = Math.floor((lane.y - 10) * scale);
            y < (lane.y + 10) * scale;
            y++
          ) {
            for (let x = Math.floor(label.x * scale); x < (lane.x + 140) * scale; x++) {
              const index = (y * canvas.width + x) * 4;
              const [r, g, b] = data.slice(index, index + 3);
              const linePixel = r > 150 && g < 100 && b < 120;
              if (linePixel) {
                if (x < (lane.x - 1) * scale) gutterLinePixels++;
                else if (
                  x > (lane.x + 12) * scale &&
                  Math.abs(y / scale - lane.y) <= strokeWidth / 2 + 1
                )
                  lineRows.push(y);
              }
              if (
                x < (label.x + label.width - 3) * scale &&
                y >= Math.floor(label.y * scale) &&
                y < Math.ceil((label.y + label.height) * scale) &&
                r < 190 &&
                g < 190 &&
                b < 190 &&
                Math.abs(r - g) < 25 &&
                Math.abs(g - b) < 25
              )
                glyphRows.push(y);
            }
          }
          const center = (rows: number[]) =>
            rows.length
              ? (Math.min(...rows) + Math.max(...rows) + 1) / (2 * scale)
              : null;
          return {
            glyphCenter: center(glyphRows),
            lineCenter: center(lineRows),
            gutterLinePixels,
          };
        },
        {
          image: shot.toString('base64'),
          label: labelBox,
          lane: laneBox,
          strokeWidth: scenario.width,
        },
      );
      expect(pixels.gutterLinePixels).toBe(0);
      expect(pixels.glyphCenter).not.toBeNull();
      expect(pixels.lineCenter).not.toBeNull();
      expect(
        Math.abs(pixels.glyphCenter! - pixels.lineCenter!),
        JSON.stringify({ pixels, labelBox, laneBox }),
      ).toBeLessThanOrEqual(1);
      const after = await page.evaluate(() => window.__calendarDebug!.snapshot!());
      expect(after.tasks).toEqual(before.tasks);
      expect(after.globalConfig).toEqual(before.globalConfig);
    });
  });
}
