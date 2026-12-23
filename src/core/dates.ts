export const MINUTE = 60_000;
export const DAY = 86_400_000;

export function dayKey(value: Date | number): string {
  const date = value instanceof Date ? value : new Date(value);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
    date.getDate(),
  ).padStart(2, '0')}`;
}

export function parseDay(day: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) throw new Error(`Invalid calendar date: ${day}`);
  const result = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (dayKey(result) !== day) throw new Error(`Invalid calendar date: ${day}`);
  return result;
}

export function addDays(day: string, amount: number): string {
  const date = parseDay(day);
  date.setDate(date.getDate() + amount);
  return dayKey(date);
}

export function startOfWeek(day: string, weekStart: 0 | 1): string {
  const date = parseDay(day);
  const offset = (date.getDay() - weekStart + 7) % 7;
  date.setDate(date.getDate() - offset);
  return dayKey(date);
}

export function minuteOfDay(time: string): number {
  const match = /^(\d{2}):(\d{2})$/.exec(time);
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59)
    throw new Error(`Invalid clock time: ${time}`);
  return Number(match[1]) * 60 + Number(match[2]);
}

export function atTime(day: string, time: string): number {
  const date = parseDay(day);
  const minutes = minuteOfDay(time);
  date.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0);
  return date.getTime();
}

export function clockTime(value: number): string {
  const date = new Date(value);
  return `${String(date.getHours()).padStart(2, '0')}:${String(
    date.getMinutes(),
  ).padStart(2, '0')}`;
}

export function ceilToSlot(value: number, slotMinutes: number): number {
  const date = new Date(value);
  const minutes = date.getHours() * 60 + date.getMinutes() + date.getSeconds() / 60;
  date.setHours(0, Math.ceil(minutes / slotMinutes) * slotMinutes, 0, 0);
  return date.getTime();
}

export function daysBetween(start: string, endExclusive: string): string[] {
  const days: string[] = [];
  for (let day = start; day < endExclusive; day = addDays(day, 1)) {
    if (days.length >= 370) throw new Error('Calendar query exceeds one year');
    days.push(day);
  }
  return days;
}

export function overlaps(
  a: { start: number; end: number },
  b: {
    start: number;
    end: number;
  },
): boolean {
  return a.start < b.end && b.start < a.end;
}
