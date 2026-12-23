export const VIEW_MODE_KEY = 'calendar-workspace:local-view:v1';
export const MOBILE_VIEW_MODE_KEY = 'calendar-workspace:mobile-view:v1';
export const VIEW_TYPES = {
  day: 'timeGridDay',
  threeDay: 'timeGridThreeDay',
  week: 'timeGridWeek',
  month: 'dayGridMonth',
} as const;
export const VIEW_MODES = Object.values(VIEW_TYPES);
export type ViewMode = (typeof VIEW_MODES)[number];

function isViewMode(value: unknown): value is ViewMode {
  return VIEW_MODES.includes(value as ViewMode);
}

export function readViewMode(mobile = false): ViewMode {
  try {
    const value = localStorage.getItem(mobile ? MOBILE_VIEW_MODE_KEY : VIEW_MODE_KEY);
    return isViewMode(value) ? value : mobile ? 'timeGridDay' : 'timeGridWeek';
  } catch {
    return mobile ? 'timeGridDay' : 'timeGridWeek';
  }
}

export function saveViewMode(value: string, mobile = false): void {
  if (!isViewMode(value)) return;
  try {
    localStorage.setItem(mobile ? MOBILE_VIEW_MODE_KEY : VIEW_MODE_KEY, value);
  } catch {
    // A blocked or full local store must not prevent calendar navigation.
  }
}

export function scrollStartMinutes(
  currentMinutes: number,
  viewportHeight: number,
  pixelsPerMinute: number,
): number {
  const offset =
    viewportHeight > 0 && pixelsPerMinute > 0 ? viewportHeight / 3 / pixelsPerMinute : 0;
  return Math.max(0, Math.min(1440, currentMinutes - offset));
}
