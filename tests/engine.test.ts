import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  addDays,
  atTime,
  dayKey,
  daysBetween,
  MINUTE,
  parseDay,
  startOfWeek,
} from '../src/dates';
import {
  buildSchedule,
  complementaryShapes,
  displayDuration,
  effectiveDay,
  firstAvailable,
  placementMatches,
  recurrenceDays,
  recurrencePreviews,
  shapePolygon,
  workingIntervals,
} from '../src/engine';
import {
  DEFAULT_SETTINGS,
  type Placement,
  type PluginTaskRepeatCfg,
  type Task,
} from '../src/types';

const day = '2026-12-09';
const s = { ...DEFAULT_SETTINGS };
const task = (id: string, updates: Partial<Task> = {}): Task => ({
  id,
  title: id,
  created: 0,
  projectId: null,
  tagIds: [],
  subTaskIds: [],
  timeEstimate: 0,
  timeSpent: 0,
  isDone: false,
  dueDay: day,
  dueWithTime: null,
  ...updates,
});
const series = (updates: Partial<PluginTaskRepeatCfg> = {}): PluginTaskRepeatCfg => ({
  id: 'series',
  title: 'Read',
  projectId: null,
  tagIds: [],
  isPaused: false,
  repeatCycle: 'DAILY',
  repeatEvery: 1,
  startDate: '2026-12-01',
  ...updates,
});
const schedule = (tasks: Task[], layout?: Placement) =>
  buildSchedule(
    tasks,
    layout
      ? new Map([[tasks[0].id, { placement: layout, conflict: false, alternatives: [] }]])
      : new Map(),
    s,
    day,
    addDays(day, 1),
    atTime(day, '09:00'),
  );

test('valid local day parsing rejects impossible dates', () => {
  assert.equal(dayKey(parseDay(day)), day);
  assert.throws(() => parseDay('2026-02-30'));
  assert.throws(() => parseDay('2026-1-3'));
});
test('calendar day increments cross month and leap year', () => {
  assert.equal(addDays('2024-02-28', 1), '2024-02-29');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(daysBetween(day, '2026-12-12').length, 3);
});
test('unestimated display is 15 minutes without changing the task', () => {
  const source = Object.freeze(task('a'));
  const result = schedule([source]);
  assert.equal(displayDuration(source, s), 15 * MINUTE);
  assert.equal(result.items[0].end - result.items[0].start, 15 * MINUTE);
  assert.equal(source.timeEstimate, 0);
  assert.equal(source.dueWithTime, null);
});
test('positive estimate remains proportional', () => {
  const result = schedule([task('a', { timeEstimate: 40 * MINUTE })]);
  assert.equal(result.items[0].end - result.items[0].start, 40 * MINUTE);
});
test('completed timed task stays at its original time even when now is later', () => {
  const source = task('done', {
    isDone: true,
    dueDay: null,
    dueWithTime: atTime(day, '08:00'),
  });
  const result = schedule([source]);
  assert.equal(result.items[0].start, atTime(day, '08:00'));
  assert.equal(result.items[0].end, atTime(day, '08:15'));
});
test('completed task does not block future automatic capacity', () => {
  const done = task('done', {
    isDone: true,
    dueWithTime: atTime(day, '09:00'),
    timeEstimate: 60 * MINUTE,
  });
  assert.equal(
    schedule([done, task('active')]).items.find((item) => item.id === 'active')?.start,
    atTime(day, '09:00'),
  );
});
test('saved automatic placement survives completion and reload', () => {
  const placement: Placement = {
    start: atTime(day, '09:15'),
    end: atTime(day, '09:30'),
    sourceDay: day,
    sourceTime: null,
    mode: 'completed',
  };
  const result = schedule([task('a', { isDone: true })], placement);
  assert.equal(result.items[0].start, placement.start);
  assert.equal(result.items[0].allDay, false);
});
test('unknown historic completed position is an untimed row, not fake midnight', () => {
  const result = schedule([task('a', { isDone: true })]);
  assert.equal(result.items[0].allDay, true);
  assert.equal(result.proposed.size, 0);
});
test('native due time overrides stale plugin placement', () => {
  const source = task('a', { dueDay: null, dueWithTime: atTime(day, '11:00') });
  const old: Placement = {
    start: atTime(day, '09:00'),
    end: atTime(day, '09:15'),
    sourceDay: day,
    sourceTime: null,
    mode: 'auto',
  };
  assert.equal(schedule([source], old).items[0].start, source.dueWithTime);
  assert.equal(placementMatches(source, old, new Map()), false);
});
test('dated task cannot reuse a placement from a different date', () => {
  const old: Placement = {
    start: atTime('2026-12-08', '09:00'),
    end: atTime('2026-12-08', '09:15'),
    sourceDay: '2026-12-08',
    sourceTime: null,
    mode: 'auto',
  };
  assert.equal(schedule([task('a')], old).items[0].start, atTime(day, '09:00'));
});
test('untimed inbox task stays unplaced without gaining a date', () => {
  const source = task('a', { dueDay: null });
  const result = schedule([source]);
  assert.equal(result.items.length, 0);
  assert.equal(result.unplaced[0].id, 'a');
  assert.equal(result.proposed.size, 0);
});
test('no room late today is reported in tray, not placed at midnight', () => {
  const result = buildSchedule(
    [task('a')],
    new Map(),
    s,
    day,
    addDays(day, 1),
    atTime(day, '19:00'),
  );
  assert.equal(result.unplaced.length, 1);
  assert.equal(result.items.length, 0);
});
test('weekend auto placement is opt-in', () => {
  assert.deepEqual(workingIntervals('2026-12-12', s), []);
  assert.equal(workingIntervals('2026-12-12', { ...s, weekends: true }).length, 2);
});
test('automatic placement respects lunch and fixed blockers', () => {
  const fixed = task('fixed', {
    dueWithTime: atTime(day, '09:00'),
    timeEstimate: 180 * MINUTE,
  });
  const result = schedule([fixed, task('next', { timeEstimate: 60 * MINUTE })]);
  assert.equal(
    result.items.find((item) => item.id === 'next')?.start,
    atTime(day, '13:00'),
  );
});
test('slot snapping happens after blocker end', () => {
  const interval = firstAvailable(
    15 * MINUTE,
    workingIntervals(day, s),
    [{ start: atTime(day, '09:00'), end: atTime(day, '09:07') }],
    atTime(day, '09:00'),
    15,
  );
  assert.equal(interval?.start, atTime(day, '09:15'));
});
test('parent and dated child do not double-book', () => {
  const parent = task('p', { subTaskIds: ['c'], timeEstimate: 60 * MINUTE });
  const child = task('c', { dueDay: null, parentId: 'p', timeEstimate: 30 * MINUTE });
  const result = schedule([parent, child]);
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].id, 'c');
  assert.equal(effectiveDay(child, new Map([['p', parent]])), day);
});
test('completed visibility off hides without mutating data', () => {
  const done = task('done', { isDone: true });
  const result = buildSchedule(
    [done],
    new Map(),
    { ...s, showCompleted: false },
    day,
    addDays(day, 1),
  );
  assert.equal(result.items.length, 0);
  assert.equal(done.isDone, true);
});
test('identical intervals render equal-width peers', () => {
  const shapes = complementaryShapes([
    { id: 'a', start: 0, end: 100 },
    { id: 'b', start: 0, end: 100 },
  ]);
  assert.equal(shapes.get('a')?.segments[0].right, 0.5);
  assert.equal(shapes.get('b')?.segments[0].left, 0.5);
});
test('partial overlap produces complementary stepped polygons', () => {
  const shapes = complementaryShapes([
    { id: 'a', start: 0, end: 100 },
    { id: 'b', start: 50, end: 150 },
  ]);
  assert.deepEqual(
    shapes.get('a')?.segments.map((segment) => [segment.left, segment.right]),
    [
      [0, 1],
      [0, 0.5],
    ],
  );
  assert.deepEqual(
    shapes.get('b')?.segments.map((segment) => [segment.left, segment.right]),
    [
      [0.5, 1],
      [0, 1],
    ],
  );
  assert.ok(shapePolygon(shapes.get('a')!, 0, 100).startsWith('polygon('));
});
test('touching intervals use separate full-width groups', () => {
  const shapes = complementaryShapes([
    { id: 'a', start: 0, end: 50 },
    { id: 'b', start: 50, end: 100 },
  ]);
  assert.equal(shapes.get('b')?.lane, 0);
  assert.equal(shapes.get('b')?.segments[0].right, 1);
});
test('complex overlaps partition each time slice with no gaps or crossings', () => {
  const events = [
    { id: 'a', start: 0, end: 150 },
    { id: 'b', start: 30, end: 80 },
    { id: 'c', start: 50, end: 100 },
    { id: 'd', start: 80, end: 160 },
  ];
  const shapes = complementaryShapes(events);
  for (let time = 1; time < 160; time += 2) {
    const active = [...shapes.values()]
      .flatMap((shape) =>
        shape.segments.filter((segment) => segment.start <= time && segment.end > time),
      )
      .sort((a, b) => a.left - b.left);
    assert.equal(active[0].left, 0);
    assert.equal(active.at(-1)?.right, 1);
    for (let index = 1; index < active.length; index++)
      assert.equal(active[index - 1].right, active[index].left);
  }
});
test('daily recurrence uses library date arithmetic', () => {
  assert.deepEqual(recurrenceDays(series(), day, '2026-12-12'), [
    day,
    '2026-12-10',
    '2026-12-11',
  ]);
});
test('weekday recurrence excludes weekend', () => {
  const cfg = series({
    repeatCycle: 'WEEKLY',
    quickSetting: 'MONDAY_TO_FRIDAY',
    monday: true,
    tuesday: true,
    wednesday: true,
    thursday: true,
    friday: true,
  });
  assert.deepEqual(recurrenceDays(cfg, '2026-12-11', '2026-12-15'), [
    '2026-12-11',
    '2026-12-14',
  ]);
});
test('monthly last-day recurrence handles February', () => {
  assert.deepEqual(
    recurrenceDays(
      {
        ...series({
          startDate: '2026-01-31',
          repeatCycle: 'MONTHLY',
          quickSetting: 'MONTHLY_LAST_DAY',
        }),
        monthlyLastDay: true,
      },
      '2026-02-01',
      '2026-04-01',
    ),
    ['2026-02-28', '2026-03-31'],
  );
});
test('monthly nth weekday recurrence retains the ordinal weekday', () => {
  assert.deepEqual(
    recurrenceDays(
      {
        ...series({
          startDate: '2026-12-09',
          repeatCycle: 'MONTHLY',
          quickSetting: 'MONTHLY_NTH_WEEKDAY',
        }),
        monthlyWeekOfMonth: 2,
        monthlyWeekday: 3,
      },
      '2027-01-01',
      '2027-02-01',
    ),
    ['2027-01-13'],
  );
});
test('paused, exhausted and completion-relative series produce no speculative copies', () => {
  assert.deepEqual(recurrenceDays(series({ isPaused: true }), day, '2026-12-12'), []);
  assert.deepEqual(
    recurrenceDays(series({ repeatFromCompletionDate: true }), day, '2026-12-12'),
    [],
  );
  assert.deepEqual(
    recurrenceDays(series({ repeatUntilDay: '2026-12-08' }), day, '2026-12-12'),
    [],
  );
});
test('existing real recurring instance suppresses duplicate preview', () => {
  const result = recurrencePreviews(
    [series()],
    [task(`rpt_series_${day}`, { repeatCfgId: 'series' })],
    s,
    day,
    '2026-12-11',
    day,
  );
  assert.deepEqual(
    result.map((item) => item.sourceDay),
    ['2026-12-10'],
  );
  assert.equal(result[0].preview, true);
  assert.equal(result[0].taskId, undefined);
});
test('host-style month and leap-year recurrence clamp invalid dates', () => {
  assert.deepEqual(
    recurrenceDays(
      series({ startDate: '2026-01-31', repeatCycle: 'MONTHLY' }),
      '2026-02-01',
      '2026-04-01',
    ),
    ['2026-02-28', '2026-03-31'],
  );
  assert.deepEqual(
    recurrenceDays(
      series({ startDate: '2024-02-29', repeatCycle: 'YEARLY' }),
      '2025-01-01',
      '2026-01-01',
    ),
    ['2025-02-28'],
  );
});
test('biweekly weekday intervals are anchored to the start weekday', () => {
  assert.deepEqual(
    recurrenceDays(
      series({ startDate: day, repeatCycle: 'WEEKLY', repeatEvery: 2, monday: true }),
      day,
      '2026-12-31',
    ),
    ['2026-12-14', '2026-12-28'],
  );
});
test('rescheduled instances retain their original occurrence identity', () => {
  const real = task(`rpt_series_${day}`, { repeatCfgId: 'series', dueDay: '2026-12-10' });
  const result = recurrencePreviews([series()], [real], s, day, '2026-12-11', day);
  assert.deepEqual(
    result.map((item) => item.sourceDay),
    ['2026-12-10'],
  );
});
test('processed, deleted and waiting series do not create preview copies', () => {
  const result = recurrencePreviews(
    [{ ...series({ lastTaskCreationDay: day }), deletedInstanceDates: ['2026-12-10'] }],
    [],
    s,
    day,
    '2026-12-12',
    day,
  );
  assert.deepEqual(
    result.map((item) => item.sourceDay),
    ['2026-12-11'],
  );
  assert.deepEqual(
    recurrencePreviews(
      [{ ...series(), waitForCompletion: true }],
      [task('pending', { repeatCfgId: 'series' })],
      s,
      day,
      '2026-12-12',
      day,
    ),
    [],
  );
});
test('late-night recurrence uses the following calendar day with a logical-day offset', () => {
  const result = recurrencePreviews(
    [series({ startTime: '02:00' })],
    [],
    s,
    '2026-12-10',
    '2026-12-11',
    day,
    4 * 60 * MINUTE,
  );
  assert.equal(result[0].start, atTime('2026-12-10', '02:00'));
  assert.equal(result[0].sourceDay, '2026-12-10');
});
test('a cross-midnight task blocks automatic capacity on the next day', () => {
  const source = task('overnight', {
    dueWithTime: atTime('2026-12-08', '23:00'),
    timeEstimate: 12 * 60 * MINUTE,
  });
  const result = schedule([source, task('next')]);
  assert.equal(
    result.items.find((item) => item.id === 'next')?.start,
    atTime(day, '11:00'),
  );
  assert.ok(result.items.some((item) => item.id === 'overnight'));
});
test('startOfWeek aligns days to Monday or Sunday week starts', () => {
  assert.equal(startOfWeek('2026-12-16', 1), '2026-12-14');
  assert.equal(startOfWeek('2026-12-16', 0), '2026-12-13');
  assert.equal(startOfWeek('2026-12-20', 1), '2026-12-14');
  assert.equal(startOfWeek('2026-12-20', 0), '2026-12-20');
});
