import { atTime, clockTime, DAY, dayKey } from './dates';
import type { Task } from './types';

export function shiftedReminder(
  task: Pick<Task, 'dueWithTime' | 'dueDay' | 'remindAt'>,
  nextDueWithTime: number | null | undefined,
  nextDueDay: string | null | undefined,
): number | undefined {
  if (typeof task.remindAt !== 'number' || !Number.isFinite(task.remindAt))
    return undefined;
  if (typeof nextDueWithTime === 'number' && Number.isFinite(nextDueWithTime)) {
    if (typeof task.dueWithTime === 'number' && Number.isFinite(task.dueWithTime)) {
      return nextDueWithTime === task.dueWithTime
        ? undefined
        : task.remindAt + (nextDueWithTime - task.dueWithTime);
    }
    return nextDueWithTime;
  }
  if (nextDueDay) {
    const oldDay =
      typeof task.dueWithTime === 'number' && Number.isFinite(task.dueWithTime)
        ? dayKey(task.dueWithTime)
        : task.dueDay || null;
    if (oldDay && oldDay !== nextDueDay) {
      return task.remindAt + (atTime(nextDueDay, '00:00') - atTime(oldDay, '00:00'));
    }
  }
  return undefined;
}

export function endClock(start: number, end: number): string {
  const calendarDay = (value: number) => {
    const date = new Date(value);
    return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  };
  const days = Math.round((calendarDay(end) - calendarDay(start)) / DAY);
  return `${clockTime(end)}${days > 0 ? ` (+${days})` : ''}`;
}

export function timeRange(start: number, end: number): string {
  return `${clockTime(start)} - ${endClock(start, end)}`;
}

export function datedTimeRange(start: number, end: number): string {
  return dayKey(start) === dayKey(end)
    ? timeRange(start, end)
    : `${dayKey(start)} ${clockTime(start)} - ${dayKey(end)} ${clockTime(end)}`;
}

export function titleLineCount(
  available: number,
  topHeight: number,
  lineHeight: number,
): number {
  return lineHeight > 0
    ? Math.max(0, Math.floor((available - topHeight + 0.1) / lineHeight))
    : 0;
}

// Measure the readable shape segment, not just the full event bounding box.
export function layoutEventTimes(node: HTMLElement): void {
  const label = node.querySelector<HTMLElement>('.event-label');
  const title = node.querySelector<HTMLElement>('.event-title');
  const topline = node.querySelector<HTMLElement>('.event-topline');
  if (!label || !title || !topline) return;
  node.classList.remove('end-at-bottom');
  label.classList.remove('short-label', 'inline-label');
  title.style.removeProperty('-webkit-line-clamp');
  title.style.removeProperty('max-height');
  const box = node.getBoundingClientRect();
  const labelBox = label.getBoundingClientRect();
  let available = Math.min(
    box.bottom - labelBox.top - 4,
    label.style.maxHeight ? parseFloat(label.style.maxHeight) : Infinity,
  );
  const footer = node.querySelector<HTMLElement>('.event-end-time');
  const lineHeight = parseFloat(getComputedStyle(title).lineHeight);
  const topHeight = topline.getBoundingClientRect().height;
  if (footer && box.height >= 80 && Number(footer.dataset.endSpace || 1000) >= 18) {
    node.classList.add('end-at-bottom');
    const bottom = footer.getBoundingClientRect();
    const capacity = Math.min(available, bottom.top - labelBox.top - 3);
    if (
      footer.scrollWidth <= bottom.width + 0.5 &&
      capacity >= topHeight + lineHeight * 2
    )
      available = capacity;
    else node.classList.remove('end-at-bottom');
  }
  label.classList.toggle('short-label', available < topHeight + lineHeight * 2);
  label.classList.toggle('inline-label', available < 28);
  const inline = label.classList.contains('inline-label');
  if (inline)
    available = Math.min(
      available + 4,
      box.bottom - label.getBoundingClientRect().top - 2,
    );
  label.style.maxHeight = `${Math.max(0, available)}px`;
  const actualLineHeight = parseFloat(getComputedStyle(title).lineHeight);
  const lines = titleLineCount(
    available,
    inline ? 0 : topline.getBoundingClientRect().height,
    actualLineHeight,
  );
  title.style.webkitLineClamp = String(Math.max(1, lines));
  title.style.maxHeight = `${(inline ? Math.min(1, lines) : lines) * actualLineHeight}px`;
}
