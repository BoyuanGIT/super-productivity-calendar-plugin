import type { Calendar } from '@fullcalendar/core';
import {
  addDays,
  atTime,
  clockTime,
  dayKey,
  MINUTE,
  minuteOfDay,
  parseDay,
} from '../core/dates';
import { complementaryShapes, shapePolygon } from '../core/engine';
import { datedTimeRange, layoutEventTimes } from '../core/event-times';
import { readHostSchedule } from '../core/host-settings';
import type { TextKey } from '../core/i18n';
import { boundaryAxisLabels, type GridRow } from '../core/time-grid';
import type { AppSnapshot, Settings } from '../types';
import { element, escapeHTML as esc } from './dom';

export interface ResizeGestureState {
  id: string;
  start: number;
  end: number;
  edge: 'start' | 'end';
  x: number;
}

export interface ShapesDeps {
  getCalendar: () => Calendar;
  getSettings: () => Settings;
  getSnapshot: () => AppSnapshot | undefined;
  getView: () => string;
  isArranging: () => boolean;
  getExtraLabels: () => ReadonlySet<number>;
  t: (key: TextKey) => string;
}

export interface ShapesController {
  readGridRows: () => GridRow[];
  scheduleShapes: () => void;
  clearShapes: () => void;
  applyShapes: () => void;
  startResizeHint: (gesture: Omit<ResizeGestureState, 'edge'>) => void;
  updateResizeHintBounds: (id: string, start: number, end: number) => void;
  updateResizePointerX: (x: number) => void;
  setResizeEdge: (edge: 'start' | 'end') => void;
  getPointerX: () => number;
  setPointerX: (x: number) => void;
  isResizingEvent: (id: string) => boolean;
  stopResizeHint: () => void;
}

export function createShapesController(deps: ShapesDeps): ShapesController {
  let shapesFrame = 0;
  let resizeFrame = 0;
  let resizeEdge: 'start' | 'end' = 'end';
  let pointerX = 0;
  let resizeGesture: ResizeGestureState | undefined;

  function readGridRows(): GridRow[] {
    const grid = element('calendar').querySelector('.fc-timegrid-slots');
    if (!grid) return [];
    const origin = grid.getBoundingClientRect().top;
    return [...grid.querySelectorAll<HTMLElement>('.fc-timegrid-slot-lane')].map(
      (node) => {
        const box = node.getBoundingClientRect();
        return {
          minute: minuteOfDay(node.dataset.time!.slice(0, 5)),
          top: box.top - origin,
          height: box.height,
        };
      },
    );
  }

  function hideResizeHint(): void {
    const hint = element('resize-time-hint');
    if (hint.matches(':popover-open')) hint.hidePopover();
  }

  function stopResizeHint(): void {
    cancelAnimationFrame(resizeFrame);
    resizeGesture = undefined;
    hideResizeHint();
  }

  function renderResizeHint(): void {
    if (!resizeGesture) return;
    const gesture = resizeGesture;
    const mirrors = [
      ...document.querySelectorAll<HTMLElement>('.fc-timegrid-event.fc-event-mirror'),
    ].filter((node) => node.dataset.itemId === gesture.id);
    const mirror =
      mirrors.find((node) => {
        const rect = node.getBoundingClientRect();
        return gesture.x >= rect.left && gesture.x <= rect.right;
      }) || mirrors[0];
    if (!mirror) hideResizeHint();
    else {
      layoutEventTimes(mirror);
      const hint = element('resize-time-hint');
      const boundary = gesture.edge === 'start' ? gesture.start : gesture.end;
      const caption = gesture.edge === 'start' ? deps.t('time') : deps.t('estimatedEnd');
      const boundaryText =
        dayKey(gesture.start) === dayKey(boundary)
          ? clockTime(boundary)
          : `${dayKey(boundary)} ${clockTime(boundary)}`;
      const content = `<strong>${caption}: ${boundaryText}</strong><span>${datedTimeRange(gesture.start, gesture.end)} · ${Math.round((gesture.end - gesture.start) / MINUTE)} ${deps.t('minutes')}</span>`;
      if (hint.innerHTML !== content) hint.innerHTML = content;
      hint.dataset.start = String(gesture.start);
      hint.dataset.end = String(gesture.end);
      hint.dataset.edge = gesture.edge;
      if (!hint.matches(':popover-open')) hint.showPopover();
      const box = hint.getBoundingClientRect();
      const eventBox = mirror.getBoundingClientRect();
      const edgeY = gesture.edge === 'start' ? eventBox.top : eventBox.bottom;
      const right = gesture.x + 14;
      const x = right + box.width <= innerWidth - 6 ? right : gesture.x - box.width - 14;
      const y = gesture.edge === 'start' ? edgeY - box.height - 12 : edgeY + 12;
      hint.style.left = `${Math.max(6, Math.min(x, innerWidth - box.width - 6))}px`;
      hint.style.top = `${Math.max(6, Math.min(y, innerHeight - box.height - 6))}px`;
    }
    resizeFrame = requestAnimationFrame(renderResizeHint);
  }

  function clearShapes(): void {
    document.querySelectorAll<HTMLElement>('.fc-timegrid-event').forEach((node) => {
      node.style.clipPath = '';
      node.classList.remove('stepped');
      node.querySelector<HTMLElement>('.event-label')?.removeAttribute('style');
      const footer = node.querySelector<HTMLElement>('.event-end-time');
      footer?.removeAttribute('style');
      if (footer) delete footer.dataset.endSpace;
      node
        .querySelectorAll<HTMLElement>('.fc-event-resizer')
        .forEach((resizer) => resizer.removeAttribute('style'));
      const harness = node.closest<HTMLElement>('.fc-timegrid-event-harness');
      if (harness?.dataset.originalStyle !== undefined) {
        harness.style.cssText = harness.dataset.originalStyle;
        delete harness.dataset.originalStyle;
      }
    });
  }

  function renderBoundaryAxisLabels(): void {
    const snapshot = deps.getSnapshot();
    const axisFrame = element('calendar').querySelector<HTMLElement>(
      '.fc-timegrid-col.fc-timegrid-axis .fc-timegrid-col-frame',
    );
    if (!axisFrame || deps.getView() === 'dayGridMonth' || !snapshot) return;
    let layer = axisFrame.querySelector<HTMLElement>('.cw-axis-boundary-labels');
    if (!layer) {
      layer = document.createElement('div');
      layer.className = 'cw-axis-boundary-labels';
      layer.setAttribute('aria-hidden', 'true');
      axisFrame.appendChild(layer);
    }
    const grid = element('calendar').querySelector('.fc-timegrid-slots');
    if (!grid) {
      layer.innerHTML = '';
      return;
    }
    const origin = axisFrame.getBoundingClientRect().top;
    const rows: GridRow[] = [
      ...grid.querySelectorAll<HTMLElement>('.fc-timegrid-slot-lane'),
    ].map((node) => {
      const box = node.getBoundingClientRect();
      return {
        minute: minuteOfDay(node.dataset.time!.slice(0, 5)),
        top: box.top - origin,
        height: box.height,
      };
    });
    const labels = boundaryAxisLabels(
      readHostSchedule(snapshot.globalConfig),
      rows,
      deps.getSettings().gridMinutes,
      deps.getExtraLabels(),
    );
    layer.innerHTML = labels
      .map(
        (entry) =>
          `<div class="cw-axis-boundary-label" data-boundary-time="${esc(entry.text)}" style="top:${entry.top}px">${esc(entry.text)}</div>`,
      )
      .join('');
  }

  function applyShapes(): void {
    clearShapes();
    if (
      !deps.isArranging() &&
      deps.getSettings().overlap === 'steps' &&
      deps.getView() !== 'dayGridMonth'
    ) {
      const calendar = deps.getCalendar();
      document.querySelectorAll<HTMLElement>('.fc-timegrid-col').forEach((column) => {
        const nodes = [
          ...column.querySelectorAll<HTMLElement>(
            '.fc-timegrid-event:not(.fc-event-mirror)',
          ),
        ];
        const entries = nodes.flatMap((node) => {
          const event = calendar.getEventById(node.dataset.itemId || '');
          if (!event?.start || !event.end) return [];
          const columnDay = column.dataset.date || dayKey(event.start);
          const start = Math.max(event.start.getTime(), atTime(columnDay, '00:00'));
          const end = Math.min(
            event.end.getTime(),
            parseDay(addDays(columnDay, 1)).getTime(),
          );
          return [{ id: event.id, start, end, node }];
        });
        const shapes = complementaryShapes(entries);
        for (const entry of entries) {
          const shape = shapes.get(entry.id);
          if (!shape) continue;
          const node = entry.node;
          const harness = node.closest<HTMLElement>('.fc-timegrid-event-harness');
          if (!harness) continue;
          harness.dataset.originalStyle = harness.style.cssText;
          harness.style.left = '0';
          harness.style.right = '0';
          harness.style.width = 'auto';
          node.classList.add('stepped');
          node.style.clipPath = shapePolygon(shape, entry.start, entry.end);
          const height = node.getBoundingClientRect().height;
          const duration = entry.end - entry.start;
          const segment = [...shape.segments].sort((a, b) => {
            const score = (s: typeof a) =>
              (s.right - s.left) * ((s.end - s.start) / duration) * height;
            return score(b) - score(a);
          })[0];
          const label = node.querySelector<HTMLElement>('.event-label');
          if (label && segment) {
            label.style.left = `calc(${segment.left * 100}% + 7px)`;
            label.style.right = `calc(${(1 - segment.right) * 100}% + 6px)`;
            label.style.top = `${((segment.start - entry.start) / duration) * height + 3}px`;
            const available = ((segment.end - segment.start) / duration) * height;
            label.style.maxHeight = `${Math.max(0, available - 6)}px`;
          }
          const footer = node.querySelector<HTMLElement>('.event-end-time');
          const last = shape.segments.at(-1);
          if (footer && last) {
            footer.style.left = `calc(${last.left * 100}% + 7px)`;
            footer.style.right = `calc(${(1 - last.right) * 100}% + 6px)`;
            footer.dataset.endSpace = String(
              ((last.end - last.start) / duration) * height,
            );
          }
          node.querySelectorAll<HTMLElement>('.fc-event-resizer').forEach((resizer) => {
            const edge = resizer.classList.contains('fc-event-resizer-start')
              ? shape.segments[0]
              : shape.segments.at(-1)!;
            resizer.style.left = `${edge.left * 100}%`;
            resizer.style.right = `${(1 - edge.right) * 100}%`;
            resizer.style.width = 'auto';
          });
        }
      });
    }
    document
      .querySelectorAll<HTMLElement>('.fc-timegrid-event')
      .forEach(layoutEventTimes);
    renderBoundaryAxisLabels();
  }

  function scheduleShapes(): void {
    cancelAnimationFrame(shapesFrame);
    shapesFrame = requestAnimationFrame(applyShapes);
  }

  return {
    readGridRows,
    scheduleShapes,
    clearShapes,
    applyShapes,
    startResizeHint(gesture) {
      resizeGesture = { ...gesture, edge: resizeEdge };
      resizeFrame = requestAnimationFrame(renderResizeHint);
    },
    updateResizeHintBounds(id, start, end) {
      if (resizeGesture?.id === id) {
        resizeGesture.start = start;
        resizeGesture.end = end;
      }
    },
    updateResizePointerX(x) {
      if (resizeGesture) resizeGesture.x = x;
    },
    setResizeEdge(edge) {
      resizeEdge = edge;
    },
    getPointerX: () => pointerX,
    setPointerX(x) {
      pointerX = x;
    },
    isResizingEvent: (id) => resizeGesture?.id === id,
    stopResizeHint,
  };
}
