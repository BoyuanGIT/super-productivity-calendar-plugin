import * as Recurrence from 'rrule';
import type { Options } from 'rrule';
import {
  addDays,
  atTime,
  ceilToSlot,
  dayKey,
  daysBetween,
  MINUTE,
  minuteOfDay,
  overlaps,
  parseDay,
} from './dates';
import type {
  CalendarItem,
  Interval,
  Placement,
  PluginTaskRepeatCfg,
  ResolvedLayout,
  ScheduleResult,
  Settings,
  StepShape,
  Task,
} from './types';

// rrule publishes ESM for bundlers and a CJS default namespace for Node.
const { RRule } =
  (Reflect.get(Recurrence, 'default') as typeof Recurrence | undefined) || Recurrence;

// These optional read-only fields are present in the host snapshot, but older
// plugin-api versions omit them from their public repeat-config type.
type HostRepeatCfg = PluginTaskRepeatCfg & {
  monthlyLastDay?: boolean;
  monthlyWeekOfMonth?: number;
  monthlyWeekday?: number;
  waitForCompletion?: boolean;
  deletedInstanceDates?: string[];
};

export function effectiveDay(task: Task, tasks: Map<string, Task>): string | null {
  if (task.dueWithTime) return dayKey(task.dueWithTime);
  if (task.dueDay) return task.dueDay;
  return task.parentId ? tasks.get(task.parentId)?.dueDay || null : null;
}

export function displayDuration(task: Pick<Task, 'timeEstimate'>, settings: Settings) {
  return task.timeEstimate > 0 ? task.timeEstimate : settings.fallbackMinutes * MINUTE;
}

export function placementMatches(
  task: Task,
  placement: Placement,
  tasks: Map<string, Task>,
): boolean {
  return (
    (task.dueWithTime || null) === placement.sourceTime &&
    effectiveDay(task, tasks) === placement.sourceDay
  );
}

export function workingIntervals(day: string, settings: Settings): Interval[] {
  const date = parseDay(day);
  if (!settings.weekends && [0, 6].includes(date.getDay())) return [];
  const start = settings.workStart
    ? atTime(day, settings.workStart)
    : parseDay(day).getTime();
  const end = settings.workEnd
    ? atTime(day, settings.workEnd)
    : parseDay(addDays(day, 1)).getTime();
  if (end <= start) return [];
  if (!settings.lunchStart || !settings.lunchEnd) return [{ start, end }];
  const lunchStart = Math.max(start, atTime(day, settings.lunchStart));
  const lunchEnd = Math.min(end, atTime(day, settings.lunchEnd));
  if (lunchEnd <= lunchStart) return [{ start, end }];
  return [
    { start, end: lunchStart },
    { start: lunchEnd, end },
  ].filter((interval) => interval.end > interval.start);
}

export function firstAvailable(
  duration: number,
  windows: Interval[],
  blockers: Interval[],
  earliest: number,
  snapMinutes: number,
): Interval | null {
  const sorted = blockers
    .filter((block) => block.end > block.start)
    .toSorted((a, b) => a.start - b.start || a.end - b.end);
  for (const window of windows) {
    let cursor = ceilToSlot(Math.max(window.start, earliest), snapMinutes);
    for (const blocker of sorted) {
      if (blocker.end <= cursor || blocker.start >= window.end) continue;
      if (cursor + duration <= Math.min(blocker.start, window.end))
        return { start: cursor, end: cursor + duration };
      cursor = ceilToSlot(Math.max(cursor, blocker.end), snapMinutes);
      if (cursor >= window.end) break;
    }
    if (cursor + duration <= window.end) return { start: cursor, end: cursor + duration };
  }
  return null;
}

export function buildSchedule(
  input: Task[],
  layouts: Map<string, ResolvedLayout>,
  settings: Settings,
  startDay: string,
  endDay: string,
  now = Date.now(),
  archivedIds = new Set<string>(),
): ScheduleResult {
  const tasks = new Map(input.map((task) => [task.id, task]));
  const rangeStart = parseDay(startDay).getTime();
  const rangeEnd = parseDay(endDay).getTime();
  const items: CalendarItem[] = [];
  const unplaced: Task[] = [];
  const proposed = new Map<string, Placement>();
  const pending: Task[] = [];
  const blockers = new Map<string, Interval[]>();
  const skippedParents = new Set(
    input
      .filter(
        (task) =>
          task.subTaskIds.length > 0 &&
          task.subTaskIds.some((id) => {
            const child = tasks.get(id);
            return child && effectiveDay(child, tasks);
          }),
      )
      .map((task) => task.id),
  );
  const toItem = (
    task: Task,
    day: string,
    interval: Interval,
    automatic: boolean,
    allDay = false,
  ): CalendarItem => ({
    ...interval,
    id: task.id,
    taskId: task.id,
    title: task.title,
    projectId: task.projectId,
    done: task.isDone,
    archived: archivedIds.has(task.id),
    preview: false,
    automatic,
    sourceDay: day,
    allDay,
    conflict: layouts.get(task.id)?.conflict || false,
    task,
  });
  const addItem = (item: CalendarItem) => {
    items.push(item);
    if (!item.done && !item.allDay) {
      const firstDay = dayKey(Math.max(item.start, rangeStart));
      const lastDay = addDays(dayKey(Math.min(item.end, rangeEnd) - 1), 1);
      for (const occupiedDay of daysBetween(firstDay, lastDay)) {
        const list = blockers.get(occupiedDay) || [];
        list.push(item);
        blockers.set(occupiedDay, list);
      }
    }
  };
  for (const task of input) {
    if (skippedParents.has(task.id)) continue;
    if (task.isDone && !settings.showCompleted) continue;
    const day = effectiveDay(task, tasks);
    if (!day) {
      if (!task.isDone && !task.parentId) unplaced.push(task);
      continue;
    }
    if (task.dueWithTime) {
      if (
        task.dueWithTime >= rangeEnd ||
        task.dueWithTime + displayDuration(task, settings) <= rangeStart
      )
        continue;
      addItem(
        toItem(
          task,
          day,
          {
            start: task.dueWithTime,
            end: task.dueWithTime + displayDuration(task, settings),
          },
          false,
        ),
      );
      continue;
    }
    if (day < startDay || day >= endDay) continue;
    const saved = layouts.get(task.id)?.placement;
    if (saved && placementMatches(task, saved, tasks)) {
      const end =
        task.timeEstimate > 0
          ? saved.start + task.timeEstimate
          : saved.end > saved.start
            ? saved.end
            : saved.start + settings.fallbackMinutes * MINUTE;
      addItem(toItem(task, day, { start: saved.start, end }, true));
    } else if (task.isDone) {
      // A historic untimed task has a date, but no recoverable former time slot.
      addItem(
        toItem(
          task,
          day,
          { start: parseDay(day).getTime(), end: parseDay(addDays(day, 1)).getTime() },
          false,
          true,
        ),
      );
    } else {
      pending.push(task);
    }
  }
  for (const task of pending.toSorted(
    (a, b) => a.created - b.created || a.id.localeCompare(b.id),
  )) {
    const day = effectiveDay(task, tasks)!;
    const windows = workingIntervals(day, settings);
    const earliest = day === dayKey(now) ? now : parseDay(day).getTime();
    const interval = firstAvailable(
      displayDuration(task, settings),
      windows,
      blockers.get(day) || [],
      earliest,
      settings.snapMinutes,
    );
    if (!interval) {
      unplaced.push(task);
      continue;
    }
    const placement: Placement = {
      ...interval,
      sourceDay: day,
      sourceTime: null,
      mode: 'auto',
    };
    proposed.set(task.id, placement);
    addItem(toItem(task, day, interval, true));
  }
  return { items, unplaced, proposed };
}

function utcDay(day: string): Date {
  const date = parseDay(day);
  return new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
}

function keyFromUTC(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(
    2,
    '0',
  )}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

export function recurrenceDays(
  cfg: HostRepeatCfg,
  startDay: string,
  endDay: string,
): string[] {
  if (cfg.isPaused || cfg.repeatFromCompletionDate) return [];
  if (cfg.repeatUntilDay && cfg.repeatUntilDay < startDay) return [];
  const anchorDay = cfg.startDate || cfg.lastTaskCreationDay;
  if (!anchorDay) return [];
  const anchor = utcDay(anchorDay);
  const cycle = {
    DAILY: RRule.DAILY,
    WEEKLY: RRule.WEEKLY,
    MONTHLY: RRule.MONTHLY,
    YEARLY: RRule.YEARLY,
  };
  const options: Partial<Options> = {
    dtstart: anchor,
    freq: cycle[cfg.repeatCycle],
    interval: Math.max(1, cfg.repeatEvery || 1),
    wkst: [RRule.SU, RRule.MO, RRule.TU, RRule.WE, RRule.TH, RRule.FR, RRule.SA][
      anchor.getUTCDay()
    ],
  };
  if (cfg.repeatUntilDay) {
    const until = utcDay(cfg.repeatUntilDay);
    until.setUTCHours(23, 59, 59, 999);
    options.until = until;
  }
  if (cfg.monthlyLastDay) {
    options.bymonthday = -1;
  } else if (cfg.monthlyWeekOfMonth !== undefined && cfg.monthlyWeekday !== undefined) {
    const weekday = [
      RRule.SU,
      RRule.MO,
      RRule.TU,
      RRule.WE,
      RRule.TH,
      RRule.FR,
      RRule.SA,
    ][cfg.monthlyWeekday];
    if (!weekday || ![-1, 1, 2, 3, 4].includes(cfg.monthlyWeekOfMonth)) return [];
    options.byweekday = weekday.nth(cfg.monthlyWeekOfMonth);
  } else if (cfg.repeatCycle === 'MONTHLY' && anchor.getUTCDate() > 28) {
    options.bymonthday = Array.from(
      { length: anchor.getUTCDate() - 27 },
      (_, index) => 28 + index,
    );
    options.bysetpos = -1;
  } else if (
    cfg.repeatCycle === 'YEARLY' &&
    anchor.getUTCMonth() === 1 &&
    anchor.getUTCDate() === 29
  ) {
    options.bymonth = 2;
    options.bymonthday = [28, 29];
    options.bysetpos = -1;
  } else if (cfg.repeatCycle === 'WEEKLY') {
    const days = [
      ['monday', RRule.MO],
      ['tuesday', RRule.TU],
      ['wednesday', RRule.WE],
      ['thursday', RRule.TH],
      ['friday', RRule.FR],
      ['saturday', RRule.SA],
      ['sunday', RRule.SU],
    ] as const;
    const weekdays = days.filter(([key]) => cfg[key]).map(([, weekday]) => weekday);
    if (!weekdays.length) return [];
    options.byweekday = weekdays;
  }
  const rule = new RRule(options);
  return rule
    .between(utcDay(startDay), utcDay(endDay), true)
    .map(keyFromUTC)
    .filter((day) => day >= startDay && day < endDay);
}

export function recurrencePreviews(
  cfgs: HostRepeatCfg[],
  tasks: Task[],
  settings: Settings,
  startDay: string,
  endDay: string,
  today: string,
  startOfNextDayDiffMs = 0,
): CalendarItem[] {
  if (!settings.showPreviews) return [];
  daysBetween(startDay, endDay);
  const existing = new Set(
    tasks
      .filter((task) => task.repeatCfgId)
      .map((task) => {
        const prefix = `rpt_${task.repeatCfgId}_`;
        const suffix = task.id.startsWith(prefix) ? task.id.slice(prefix.length) : '';
        const occurrenceDay = /^\d{4}-\d{2}-\d{2}$/.test(suffix)
          ? suffix
          : dayKey(task.created);
        return `${task.repeatCfgId}:${occurrenceDay}`;
      }),
  );
  const items: CalendarItem[] = [];
  for (const cfg of cfgs) {
    if (
      cfg.waitForCompletion &&
      tasks.some((task) => task.repeatCfgId === cfg.id && !task.isDone)
    )
      continue;
    const queryStart =
      startOfNextDayDiffMs && cfg.startTime ? addDays(startDay, -1) : startDay;
    for (const day of recurrenceDays(
      cfg,
      queryStart < today ? today : queryStart,
      endDay,
    )) {
      if (existing.has(`${cfg.id}:${day}`)) continue;
      if (
        (cfg.lastTaskCreationDay && day <= cfg.lastTaskCreationDay) ||
        cfg.deletedInstanceDates?.includes(day)
      )
        continue;
      const allDay = !cfg.startTime;
      const calendarDay =
        cfg.startTime && minuteOfDay(cfg.startTime) * MINUTE < startOfNextDayDiffMs
          ? addDays(day, 1)
          : day;
      if (calendarDay < startDay || calendarDay >= endDay) continue;
      const start = cfg.startTime
        ? atTime(calendarDay, cfg.startTime)
        : parseDay(day).getTime();
      items.push({
        id: `preview:${cfg.id}:${day}`,
        repeatId: cfg.id,
        title: cfg.title || 'Recurring task',
        projectId: cfg.projectId,
        start,
        end: allDay
          ? parseDay(addDays(day, 1)).getTime()
          : start + (cfg.defaultEstimate || settings.fallbackMinutes * MINUTE),
        done: false,
        archived: false,
        preview: true,
        automatic: false,
        sourceDay: calendarDay,
        allDay,
        conflict: false,
      });
    }
  }
  return items;
}

export function complementaryShapes(
  events: Array<Interval & { id: string }>,
): Map<string, StepShape> {
  const sorted = events
    .filter((event) => event.end > event.start)
    .toSorted((a, b) => a.start - b.start || b.end - a.end || a.id.localeCompare(b.id));
  const shapes = new Map<string, StepShape>();
  const groups: (typeof sorted)[] = [];
  let lastEnd = -Infinity;
  for (const event of sorted) {
    if (!groups.length || event.start >= lastEnd) {
      groups.push([event]);
      lastEnd = event.end;
    } else {
      groups.at(-1)!.push(event);
      lastEnd = Math.max(lastEnd, event.end);
    }
  }
  for (const group of groups) {
    const laneEnds: number[] = [];
    for (const event of group) {
      let lane = laneEnds.findIndex((end) => end <= event.start);
      if (lane < 0) lane = laneEnds.length;
      laneEnds[lane] = event.end;
      shapes.set(event.id, { id: event.id, lane, segments: [] });
    }
    const width = laneEnds.length;
    const boundaries = [
      ...new Set(group.flatMap((event) => [event.start, event.end])),
    ].toSorted((a, b) => a - b);
    for (let i = 0; i < boundaries.length - 1; i++) {
      const interval = { start: boundaries[i], end: boundaries[i + 1] };
      const active = group
        .filter((event) => overlaps(event, interval))
        .toSorted((a, b) => shapes.get(a.id)!.lane - shapes.get(b.id)!.lane);
      for (let j = 0; j < active.length; j++) {
        const shape = shapes.get(active[j].id)!;
        const previousLane = j ? shapes.get(active[j - 1].id)!.lane : null;
        const nextLane =
          j + 1 < active.length ? shapes.get(active[j + 1].id)!.lane : null;
        const left =
          previousLane === null ? 0 : (previousLane + shape.lane + 1) / (2 * width);
        const right = nextLane === null ? 1 : (shape.lane + nextLane + 1) / (2 * width);
        const previous = shape.segments.at(-1);
        if (
          previous &&
          previous.end === interval.start &&
          previous.left === left &&
          previous.right === right
        ) {
          previous.end = interval.end;
        } else {
          shape.segments.push({ ...interval, left, right });
        }
      }
    }
  }
  return shapes;
}

export function shapePolygon(shape: StepShape, start: number, end: number): string {
  const points: Array<[number, number]> = [];
  const height = end - start;
  for (const segment of shape.segments) {
    points.push(
      [segment.right * 100, ((segment.start - start) / height) * 100],
      [segment.right * 100, ((segment.end - start) / height) * 100],
    );
  }
  for (const segment of shape.segments.toReversed()) {
    points.push(
      [segment.left * 100, ((segment.end - start) / height) * 100],
      [segment.left * 100, ((segment.start - start) / height) * 100],
    );
  }
  return `polygon(${points.map(([x, y]) => `${x}% ${y}%`).join(',')})`;
}
