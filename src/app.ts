import { Calendar, type EventInput, type EventApi } from '@fullcalendar/core';
import zhLocale from '@fullcalendar/core/locales/zh-cn';
import dayGrid from '@fullcalendar/daygrid';
import timeGrid from '@fullcalendar/timegrid';
import interaction, { Draggable } from '@fullcalendar/interaction';
import type { PluginTaskRepeatCfgSchedule } from '@super-productivity/plugin-api';
import { createDemoAPI } from './demo';
import {
  addDays,
  atTime,
  clockTime,
  dayKey,
  MINUTE,
  parseDay,
  daysBetween,
  minuteOfDay,
  startOfWeek,
} from './dates';
import {
  buildSchedule,
  complementaryShapes,
  displayDuration,
  effectiveDay,
  placementMatches,
  recurrencePreviews,
  shapePolygon,
} from './engine';
import {
  element,
  escapeHTML as esc,
  hydrateIcons,
  icon,
  iconButton,
  validColor,
} from './dom';
import { text, weekdayLabels, hostLanguage, type TextKey } from './i18n';
import { INBOX_ID, TODAY_ID, readHostSchedule, withHostSchedule } from './host-settings';
import { getActorId, LayoutStore } from './storage';
import {
  datedTimeRange,
  endClock,
  layoutEventTimes,
  shiftedReminder,
  timeRange,
} from './event-times';
import { readViewMode, saveViewMode, VIEW_TYPES } from './view-state';
import {
  compressedMinutes,
  gridMinute,
  gridTop,
  readRestExpanded,
  REST_HEIGHT_RATIO,
  saveRestExpanded,
  transitionLabelMinutes,
  type GridRow,
} from './time-grid';
import type {
  AppSnapshot,
  CalendarItem,
  HostAPI,
  Project,
  Tag,
  Task,
  PluginTaskRepeatCfg,
} from './types';
import './style.css';

const root = element<HTMLElement>('app');
const demo = window.__CALENDAR_DEMO__ === true;
const api: HostAPI | undefined = window.PluginAPI || (demo ? createDemoAPI() : undefined);
if (!api) {
  root.innerHTML =
    '<div class="fatal">Open this plugin inside Super Productivity, or use the acceptance preview.</div>';
  throw new Error('Plugin API is unavailable; no fallback to real-profile storage');
}
const host = api;
async function main(): Promise<void> {
  const store = new LayoutStore(host, getActorId('view'));
  let snapshot: AppSnapshot;
  let tasks: Task[] = [];
  let tasksById = new Map<string, Task>();
  let archive = new Set<string>();
  let projects: Project[] = [];
  let tags: Tag[] = [];
  let items: CalendarItem[] = [];
  let itemsById = new Map<string, CalendarItem>();
  let tray: Task[] = [];
  let today = dayKey(Date.now());
  let dayOffset = 0;
  let projectFilter = '';
  let tagFilter = '';
  let projectQuery = '';
  let tagQuery = '';
  let nativeLanguage = hostLanguage((await host.getCurrentLanguage?.()) || 'zh');
  let query = '';
  const narrowScreen = matchMedia('(max-width: 780px)');
  const touchScreen = matchMedia('(pointer: coarse)');
  const compactLayout = () => narrowScreen.matches || touchScreen.matches;
  const mobileSession = compactLayout();
  let view: string = readViewMode(mobileSession);
  let restExpanded = readRestExpanded();
  let restSlots = new Set<number>();
  let extraLabels = new Set<number>();
  let focusDay = today;
  let selectedTask: Task | undefined;
  let editorBase = '';
  let busy = false;
  let started = false;
  let refreshing = false;
  let refreshAgain = false;
  let layoutsDirty = false;
  let arranging = false;
  let externalGesture = false;
  let trackedId: string | null = null;
  let shapesFrame = 0;
  let navigationKey = '';
  let positionPending = true;
  let positionFrame = 0;
  let refreshTimer: ReturnType<typeof setTimeout>;
  let toastTimer: ReturnType<typeof setTimeout>;
  let dragBase = '';
  let resizeEdge: 'start' | 'end' = 'end';
  let pointerX = 0;
  let resizeGesture:
    | { id: string; start: number; end: number; edge: 'start' | 'end'; x: number }
    | undefined;
  let resizeFrame = 0;
  let draggable: Draggable;
  let contextItem: CalendarItem | undefined;
  let contextTaskId: string | undefined;
  let contextBase = '';
  let contextFocus: HTMLElement | null = null;
  let selectedNativeTask: string | null = null;
  const STRIP_WEEKS = 15;
  const STRIP_CENTER = 7;
  let stripAnchorWeek = '';
  let stripWeekStart: 0 | 1 | -1 = -1;
  let stripSyncing = false;
  let stripSyncTimer: ReturnType<typeof setTimeout> | undefined;
  let stripScrollTimer: ReturnType<typeof setTimeout> | undefined;
  let lastOptionsSig = '';
  let lastEventsSig = '';
  let touchSelectGesture:
    | {
        x: number;
        y: number;
        cancelled: boolean;
        armed: boolean;
        timer: ReturnType<typeof setTimeout>;
      }
    | undefined;
  const DIALOG_STACK = [
    'confirm-dialog',
    'task-actions-dialog',
    'series-dialog',
    'task-dialog',
    'day-dialog',
    'settings-dialog',
    'tools-dialog',
    'view-dialog',
  ] as const;
  let overlayHistoryActive = false;
  let ignoringPopstate = false;
  let ignoringPopstateTimer: ReturnType<typeof setTimeout> | undefined;
  let overlayHistoryCleanupTimer: ReturnType<typeof setTimeout> | undefined;
  const t = (key: TextKey) => text(store.settings, key);

  function hasOpenOverlay(): boolean {
    if (compactLayout() && root.classList.contains('sidebar-hidden')) return true;
    return DIALOG_STACK.some((id) => {
      const node = document.getElementById(id) as HTMLDialogElement | null;
      return !!node?.open;
    });
  }

  function ensureOverlayHistory(): void {
    clearTimeout(overlayHistoryCleanupTimer);
    if (overlayHistoryActive) return;
    try {
      window.history.pushState({ cwOverlay: true }, '');
      overlayHistoryActive = true;
    } catch {
      // Sandboxed environments that block history stay usable via close buttons.
    }
  }

  function scheduleOverlayHistoryCleanup(): void {
    clearTimeout(overlayHistoryCleanupTimer);
    overlayHistoryCleanupTimer = setTimeout(() => {
      if (hasOpenOverlay() || !overlayHistoryActive) return;
      overlayHistoryActive = false;
      ignoringPopstate = true;
      clearTimeout(ignoringPopstateTimer);
      ignoringPopstateTimer = setTimeout(() => {
        ignoringPopstate = false;
      }, 150);
      try {
        window.history.back();
      } catch {
        ignoringPopstate = false;
      }
    }, 0);
  }

  function openModal(dialog: HTMLDialogElement): void {
    if (!dialog.open) dialog.showModal();
    ensureOverlayHistory();
  }

  function taskSignature(task: Task): string {
    return JSON.stringify([
      task.dueDay ?? null,
      task.dueWithTime ?? null,
      task.remindAt ?? null,
      task.timeEstimate,
      task.isDone,
      task.title,
      task.notes ?? '',
      task.projectId ?? null,
      [...(task.tagIds || [])].sort(),
    ]);
  }

  function resolveEventItem(
    event: EventApi | null | undefined,
  ): CalendarItem | undefined {
    if (!event || event.extendedProps.boundary || event.extendedProps.taskId)
      return undefined;
    return itemsById.get(event.id);
  }

  function resolveItemTask(item: CalendarItem | undefined): Task | undefined {
    return item?.taskId ? tasksById.get(item.taskId) : item?.task;
  }

  function hasEstimate(item: CalendarItem): boolean {
    return (
      (item.task?.timeEstimate || 0) > 0 ||
      (item.preview &&
        (snapshot?.taskRepeatCfgs[item.repeatId!]?.defaultEstimate || 0) > 0)
    );
  }

  function projectColor(id: string | null): string {
    return validColor(projects.find((project) => project.id === id)?.theme.primary);
  }

  function projectName(id: string | null): string {
    if (!id || id === INBOX_ID) return t('noProject');
    return projects.find((project) => project.id === id)?.title || t('noProject');
  }

  function toast(message: string, error = false): void {
    const node = element('toast');
    node.textContent = message;
    node.classList.toggle('error', error);
    node.classList.add('visible');
    if (!node.matches(':popover-open')) node.showPopover();
    clearTimeout(toastTimer);
    toastTimer = setTimeout(
      () => {
        node.classList.remove('visible');
        if (node.matches(':popover-open')) node.hidePopover();
      },
      error ? 8000 : 2800,
    );
  }

  function report(error: unknown): void {
    toast(
      `${t('error')}: ${error instanceof Error ? error.message : String(error)}`,
      true,
    );
  }

  async function run(operation: () => Promise<void>): Promise<void> {
    if (busy) return;
    busy = true;
    root.classList.add('busy');
    document
      .querySelectorAll<HTMLButtonElement>('dialog button[type=submit]')
      .forEach((button) => (button.disabled = true));
    try {
      await operation();
    } catch (error) {
      report(error);
    } finally {
      busy = false;
      root.classList.remove('busy');
      document
        .querySelectorAll<HTMLButtonElement>('dialog button[type=submit]')
        .forEach((button) => (button.disabled = false));
      await refresh();
    }
  }

  function shell(): void {
    root.innerHTML = `
    <header class="topbar">
      <div class="brand desktop-only">${icon('calendar-days')}<span>${t('calendar')}</span>${demo ? `<small>${t('demo')}</small>` : ''}</div>
      <div class="mobile-brand mobile-only">
        ${iconButton('sidebar-mobile', 'calendar-days', t('sidebar'))}
        <div class="mobile-month-bar">
          <span class="mobile-period-nav" hidden>${iconButton('prev-mobile', 'chevron-left', t('previous'))}</span>
          <h1 id="mobile-month-title" class="mobile-month-title"></h1>
          <span class="mobile-period-nav" hidden>${iconButton('next-mobile', 'chevron-right', t('next'))}</span>
        </div>
        ${demo ? `<small class="mobile-demo">${t('demo')}</small>` : ''}
      </div>
      <div class="top-actions"><div class="desktop-actions">${iconButton('refresh', 'refresh-cw', t('refresh'))}${iconButton('settings', 'settings', t('settings'))}</div>
      <button type="button" class="quiet mobile-only view-toggle" data-action="views" aria-label="${t('chooseView')}" aria-haspopup="dialog" aria-controls="view-dialog"><span id="view-mode"></span>${icon('chevron-down')}</button>
      <span class="mobile-only">${iconButton('today-mobile', 'locate-fixed', t('today'))}</span>
      <span class="mobile-only">${iconButton('tools', 'ellipsis', t('tools'), 'aria-haspopup="dialog" aria-controls="tools-dialog"')}</span></div>
    </header>
    <div class="workspace">
      <aside id="sidebar" class="sidebar">
        <div class="drawer-header mobile-only"><strong>${t('search')}</strong>${iconButton('close-sidebar', 'x', t('close'))}</div>
        <div class="mini-header"><strong id="mini-title"></strong>${iconButton('mini-prev', 'chevron-left', t('previous'))}${iconButton('mini-next', 'chevron-right', t('next'))}</div>
        <div id="mini-calendar" class="mini-calendar"></div>
        <nav id="primary-filters" class="primary-filters"></nav>
        <div class="sidebar-section catalog-section"><h2 data-i18n="projects">${t('projects')}</h2>
          <label class="search">${icon('search')}<input id="project-search" type="search" placeholder="${t('searchProjects')}" aria-label="${t('searchProjects')}"/></label>
          <div id="project-list" class="catalog-list"></div></div>
        <div class="sidebar-section catalog-section"><h2 data-i18n="tags">${t('tags')}</h2>
          <label class="search">${icon('search')}<input id="tag-search" type="search" placeholder="${t('searchTags')}" aria-label="${t('searchTags')}"/></label>
          <div id="tag-list" class="catalog-list"></div></div>
        <div class="sidebar-section task-pool">
          <h2><span data-i18n="unplanned">${t('unplanned')}</span><span id="tray-count"></span></h2>
          <label class="search">${icon('search')}<input id="search" type="search" placeholder="${t('search')}" aria-label="${t('search')}" /></label>
          <div id="tray" class="tray"></div>
        </div>
        <div class="sidebar-bottom"><label class="check-row"><input id="show-completed" type="checkbox" ${store.settings.showCompleted ? 'checked' : ''}/>${t('showCompleted')}</label><label class="check-row"><input id="show-previews" type="checkbox" ${store.settings.showPreviews ? 'checked' : ''}/>${t('showPreviews')}</label></div>
      </aside>
      <button type="button" class="sidebar-scrim" data-action="close-sidebar" aria-label="${t('close')}" hidden tabindex="-1"></button>
      <main class="calendar-workspace">
        <div class="calendar-toolbar">
          <div class="date-controls">${iconButton('sidebar', 'panel-left', t('sidebar'))}<button class="quiet today-button" data-action="today">${t('today')}</button>
          ${iconButton('prev', 'chevron-left', t('previous'))}${iconButton('next', 'chevron-right', t('next'))}<h1 id="range-title"></h1></div>
          <div class="view-controls">
          <span class="desktop-actions">${iconButton('rest-toggle', 'unfold-vertical', t('expandRest'))}</span>
          <div class="segmented" role="group" aria-label="${t('calendar')}">${(['day', 'week', 'month'] as const).map((key) => `<button data-view="${key}" type="button">${t(key)}</button>`).join('')}</div></div>
        </div>
        <div id="mobile-date-strip" class="mobile-date-strip" hidden>
          <div id="mobile-weekdays" class="mobile-weekdays" aria-hidden="true"></div>
          <div id="mobile-week-scroller" class="mobile-week-scroller" role="region" aria-label="${t('date')}"></div>
        </div>
        <div id="calendar" class="calendar"></div>
      </main>
    </div>
    <dialog id="task-dialog" class="task-dialog"></dialog>
    <dialog id="settings-dialog" class="settings-dialog"></dialog>
    <dialog id="series-dialog" class="series-dialog"></dialog>
    <dialog id="confirm-dialog" class="confirm-dialog"></dialog>
    <dialog id="view-dialog" class="choice-dialog"></dialog>
    <dialog id="tools-dialog" class="choice-dialog"></dialog>
    <dialog id="task-actions-dialog" class="choice-dialog"></dialog>
    <dialog id="day-dialog" class="day-dialog"></dialog>
    <div id="task-context-menu" class="context-menu" role="menu" hidden></div>
    <div id="control-tooltip" class="control-tooltip" role="tooltip" popover="manual"></div>
    <div id="resize-time-hint" class="resize-time-hint" role="status" aria-live="off" popover="manual"></div>
    <div id="toast" class="toast" role="status" aria-live="polite" popover="manual"></div>`;
    hydrateIcons();
  }

  await store.load();
  if (store.settings.followHostLanguage) store.settings.language = nativeLanguage;
  shell();

  const calendar = new Calendar(element('calendar'), {
    plugins: [dayGrid, timeGrid, interaction],
    initialView: view,
    initialDate: focusDay,
    locales: [zhLocale],
    locale: store.settings.language === 'zh' ? 'zh-cn' : 'en',
    firstDay: store.settings.weekStart,
    headerToolbar: false,
    height: '100%',
    nowIndicator: true,
    allDaySlot: true,
    allDayText: t('historyWithoutPosition'),
    slotMinTime: '00:00:00',
    slotMaxTime: '24:00:00',
    slotDuration: '00:30:00',
    snapDuration: '00:15:00',
    slotLabelInterval: '00:30:00',
    slotLabelFormat: { hour: '2-digit', minute: '2-digit', hour12: false },
    eventTimeFormat: { hour: '2-digit', minute: '2-digit', hour12: false },
    scrollTime: '08:00:00',
    scrollTimeReset: false,
    dayHeaderFormat: { weekday: 'short', day: 'numeric' },
    dayHeaderContent: (info) => {
      const date = info.date;
      const weekday = weekdayLabels(store.settings.language)[(date.getDay() + 6) % 7];
      if (info.view.type === 'dayGridMonth') return { html: esc(weekday) };
      return {
        html: `<span class="header-date">${date.getDate()}</span><span class="header-weekday">${store.settings.language === 'zh' ? '周' : ''}${esc(weekday)}</span>`,
      };
    },
    moreLinkContent: (info) => `+${info.num} ${t('moreEvents')}`,
    views: {
      dayGridMonth: { dayHeaderFormat: { weekday: 'short' } },
      timeGridThreeDay: { type: 'timeGrid', duration: { days: 3 } },
    },
    dayMaxEvents: 4,
    eventMaxStack: 30,
    eventMinHeight: 24,
    eventShortHeight: 36,
    eventOrder: 'start,-duration,title',
    slotEventOverlap: false,
    editable: true,
    eventResizableFromStart: true,
    selectable: true,
    selectMirror: true,
    droppable: true,
    longPressDelay: 350,
    selectLongPressDelay: 400,
    eventDisplay: 'block',
    selectAllow: () => {
      if (touchSelectGesture) {
        if (touchSelectGesture.cancelled) return false;
        touchSelectGesture.armed = true;
      }
      return true;
    },
    select: (info) => {
      if (touchSelectGesture?.cancelled) {
        calendar.unselect();
        return;
      }
      if (compactLayout() && view === 'dayGridMonth') {
        calendar.unselect();
        openDay(dayKey(info.start));
        return;
      }
      openTask(undefined, info.start, info.allDay ? undefined : info.end);
      calendar.unselect();
    },
    dateClick: (info) => {
      if (compactLayout() && view === 'dayGridMonth') openDay(info.dateStr);
    },
    moreLinkClick: (info) => {
      if (compactLayout()) {
        openDay(dayKey(info.date));
        return;
      }
      return 'popover';
    },
    eventClick: (info) => {
      info.jsEvent.preventDefault();
      const item = resolveEventItem(info.event);
      if (!item) return;
      if (item.preview) openSeries(snapshot.taskRepeatCfgs[item.repeatId!]);
      else openTask(resolveItemTask(item), undefined, undefined, item);
    },
    eventContent: (info) => {
      const item = resolveEventItem(info.event);
      if (info.event.display === 'background') return { html: '' };
      if (!item)
        return { html: `<div class="event-label">${esc(info.event.title)}</div>` };
      const start = info.event.start?.getTime() ?? item.start;
      const end = info.event.end?.getTime() ?? item.end;
      const timed = !info.event.allDay;
      const estimated =
        hasEstimate(item) || (info.isMirror && resizeGesture?.id === item.id);
      const grid = info.view.type !== 'dayGridMonth';
      const label = `<div class="event-label"><div class="event-topline"><span class="event-time">${timed ? `<span class="event-time-start">${clockTime(start)}</span>${grid && estimated ? `<span class="event-time-end"> - ${esc(endClock(start, end))}</span>` : ''}` : ''}</span><span class="event-state">${item.preview ? icon('repeat') : item.done ? icon('check') : item.automatic ? '<span class="auto-dot"></span>' : ''}${item.conflict ? icon('triangle-alert') : ''}</span></div><div class="event-title">${esc(item.title)}</div></div>`;
      const footer =
        timed && grid && estimated && info.isEnd
          ? `<div class="event-end-time" aria-label="${esc(`${t('estimatedEnd')}: ${endClock(start, end)}`)}">${esc(endClock(start, end))}</div>`
          : '';
      scheduleShapes();
      // Stable markup keeps the touch-start target attached when selection changes.
      return { html: label + footer };
    },
    eventDidMount: (info) => {
      const item = resolveEventItem(info.event);
      if (!item) {
        if (info.isMirror && info.event.extendedProps.taskId) {
          externalGesture = true;
          arranging = true;
        }
        if (info.event.extendedProps.boundary) {
          info.el.title = info.event.title;
          info.el.dataset.boundary = info.event.extendedProps.boundary;
        }
        return;
      }
      info.el.dataset.itemId = item.id;
      const estimated = hasEstimate(item);
      info.el.title = `${item.title}\n${item.allDay ? t('historyWithoutPosition') : estimated ? timeRange(item.start, item.end) : `${clockTime(item.start)} (${t('unestimated')})`}`;
      info.el.setAttribute(
        'aria-label',
        `${item.title}, ${item.done ? t('completed') : t('planned')}, ${info.el.title.split('\n')[1]}`,
      );
      info.el.tabIndex = 0;
      info.el.style.setProperty('--event-color', projectColor(item.projectId));
      scheduleShapes();
      hydrateIcons();
    },
    eventWillUnmount: () => scheduleShapes(),
    datesSet: (info) => {
      stopResizeHint();
      closeContextMenu();
      view = info.view.type;
      focusDay = dayKey(calendar.getDate());
      const key = `${view}:${focusDay}`;
      if (key !== navigationKey) {
        navigationKey = key;
        positionPending = true;
        saveViewMode(view, mobileSession);
      }
      updateRangeTitle();
      markViewButtons();
      if (started && snapshot) {
        const layoutChanged = syncCalendarView(false);
        if (layoutChanged) {
          void Promise.resolve().then(() => {
            applyShapes();
            applyPositionNow(true);
          });
        } else {
          applyShapes();
          applyPositionNow(true);
        }
      }
      if (started) void refresh();
      renderMini();
    },
    eventAllow: (drop, event) => {
      const item = resolveEventItem(event);
      if (!item) {
        const task = tray.find((entry) => entry.id === event?.extendedProps.taskId);
        return !busy && !!task && !task.isDone && !archive.has(task.id);
      }
      const allowed = !busy && !!item && !item.preview && !item.archived && !item.done;
      if (allowed && resizeGesture?.id === item.id && !drop.allDay) {
        resizeGesture.start = drop.start.getTime();
        resizeGesture.end = drop.end.getTime();
      }
      return allowed;
    },
    eventDragStart: (info) => {
      arranging = true;
      const task = resolveItemTask(resolveEventItem(info.event));
      dragBase = task ? taskSignature(task) : '';
      clearShapes();
    },
    eventDragStop: () => {
      arranging = false;
      scheduleShapes();
      if (refreshAgain) queueRefresh();
    },
    eventResizeStart: (info) => {
      arranging = true;
      const task = resolveItemTask(resolveEventItem(info.event));
      dragBase = task ? taskSignature(task) : '';
      clearShapes();
      if (!info.event.allDay && info.event.start && info.event.end) {
        resizeGesture = {
          id: info.event.id,
          start: info.event.start.getTime(),
          end: info.event.end.getTime(),
          edge: resizeEdge,
          x: Number.isFinite(info.jsEvent.clientX) ? info.jsEvent.clientX : pointerX,
        };
        resizeFrame = requestAnimationFrame(renderResizeHint);
      }
    },
    eventResizeStop: () => {
      stopResizeHint();
      arranging = false;
      scheduleShapes();
      if (refreshAgain) queueRefresh();
    },
    eventDrop: (info) =>
      void run(async () => {
        await commitGesture(info.event, false, info.oldEvent.start, info.revert);
      }),
    eventResize: (info) =>
      void run(async () => {
        await commitGesture(info.event, true, info.oldEvent.start, info.revert);
      }),
    eventReceive: (info) =>
      void run(async () => {
        endExternalGesture();
        const taskId = info.event.extendedProps.taskId as string;
        const task = tasks.find((entry) => entry.id === taskId);
        info.event.remove();
        if (!task) return;
        const start = info.event.start!;
        const updates: Partial<Task> = info.event.allDay
          ? { dueDay: dayKey(start), dueWithTime: null }
          : { dueWithTime: start.getTime(), dueDay: null };
        const remindAt = shiftedReminder(task, updates.dueWithTime, updates.dueDay);
        if (remindAt !== undefined) updates.remindAt = remindAt;
        await host.updateTask(taskId, updates);
        toast(t('saved'));
      }),
  });

  function applyPositionNow(consume = true): boolean {
    if (!positionPending || arranging) return false;
    if (view === 'dayGridMonth') {
      if (consume) positionPending = false;
      return true;
    }
    const grid = element('calendar').querySelector<HTMLElement>('.fc-timegrid-slots');
    const body = element('calendar').querySelector('.fc-timegrid-body');
    const scroller = body?.closest<HTMLElement>('.fc-scroller');
    const slots = element('calendar').querySelectorAll('.fc-timegrid-slot-lane');
    if (!grid || !scroller || scroller.clientHeight <= 0 || slots.length < 2)
      return false;
    const now = new Date();
    const naturalToday = dayKey(now);
    const containsToday =
      naturalToday >= dayKey(calendar.view.currentStart) &&
      naturalToday < dayKey(calendar.view.currentEnd);
    const schedule = readHostSchedule(snapshot?.globalConfig);
    const rows = readGridRows();
    const gridOffsetInScroller =
      grid.getBoundingClientRect().top -
      scroller.getBoundingClientRect().top +
      scroller.scrollTop;
    let targetTop = 0;
    if (containsToday) {
      const nowMinutes = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
      const y = gridTop(nowMinutes, rows, store.settings.gridMinutes);
      targetTop = gridOffsetInScroller + y - scroller.clientHeight / 3;
    } else if (schedule.workEnabled) {
      const y = gridTop(
        minuteOfDay(schedule.workStart),
        rows,
        store.settings.gridMinutes,
      );
      targetTop = gridOffsetInScroller + y;
    }
    if (consume) positionPending = false;
    scroller.scrollTop = Math.max(0, targetTop);
    return true;
  }

  function schedulePosition(): void {
    if (!positionPending || refreshing || arranging || refreshAgain) return;
    cancelAnimationFrame(positionFrame);
    // Let event rendering, the all-day row and grid sizing settle before measuring.
    positionFrame = requestAnimationFrame(() => {
      positionFrame = requestAnimationFrame(() => {
        if (!positionPending || refreshing || arranging || refreshAgain) return;
        applyPositionNow(true);
      });
    });
  }

  function backToToday(): void {
    miniMonth = undefined;
    positionPending = true;
    calendar.gotoDate(today);
    schedulePosition();
  }

  function markViewButtons(): void {
    document.querySelectorAll<HTMLButtonElement>('[data-view]').forEach((button) => {
      const active = view === VIEW_TYPES[button.dataset.view as keyof typeof VIEW_TYPES];
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
      if (button.getAttribute('role') === 'radio')
        button.setAttribute('aria-checked', String(active));
    });
    const mode =
      (Object.keys(VIEW_TYPES) as Array<keyof typeof VIEW_TYPES>).find(
        (key) => VIEW_TYPES[key] === view,
      ) || 'day';
    element('view-mode').textContent = t(mode);
  }

  function mobileMonthText(day: string): string {
    const date = parseDay(day);
    const language = store.settings.language === 'zh' ? 'zh-CN' : 'en-US';
    const sameYear = day.slice(0, 4) === today.slice(0, 4);
    return new Intl.DateTimeFormat(
      language,
      sameYear ? { month: 'long' } : { year: 'numeric', month: 'short' },
    ).format(date);
  }

  function stripBusyDays(): Set<string> {
    const busyDays = new Set<string>();
    if (!tasks.length) return busyDays;
    const map = new Map(tasks.map((task) => [task.id, task]));
    for (const task of tasks) {
      if (task.isDone && !store.settings.showCompleted) continue;
      if (!matchTask(task)) continue;
      const day = effectiveDay(task, map);
      if (day) busyDays.add(day);
    }
    return busyDays;
  }

  function positionStripPill(instant: boolean): void {
    const scroller = element('mobile-week-scroller');
    const pill = document.getElementById('mobile-strip-pill');
    if (!pill || element('mobile-date-strip').hidden || scroller.clientWidth <= 0) return;
    const active = scroller.querySelector<HTMLElement>('.mobile-strip-day.active');
    if (!active) return;
    const page = active.closest<HTMLElement>('.mobile-week-page');
    const num = active.querySelector<HTMLElement>('.strip-day-num');
    const pillSize = pill.offsetWidth || 30;
    const x =
      (page?.offsetLeft ?? 0) + active.offsetLeft + (active.offsetWidth - pillSize) / 2;
    const y = num ? active.offsetTop + num.offsetTop : 2;
    pill.classList.toggle('instant', instant);
    pill.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    if (instant) void pill.offsetWidth;
  }

  function snapStripToFocus(smooth = false): void {
    const scroller = element('mobile-week-scroller');
    if (element('mobile-date-strip').hidden || scroller.clientWidth <= 0) return;
    const week = startOfWeek(focusDay, store.settings.weekStart);
    const page = scroller.querySelector<HTMLElement>(
      `.mobile-week-page[data-week-start="${week}"]`,
    );
    if (!page) return;
    const targetLeft = page.offsetLeft;
    if (Math.abs(scroller.scrollLeft - targetLeft) <= 1) return;
    stripSyncing = true;
    clearTimeout(stripSyncTimer);
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (smooth && !reduced && typeof scroller.scrollTo === 'function') {
      scroller.scrollTo({ left: targetLeft, behavior: 'smooth' });
      stripSyncTimer = setTimeout(() => {
        stripSyncing = false;
      }, 360);
    } else {
      scroller.scrollLeft = targetLeft;
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          stripSyncing = false;
        }),
      );
    }
  }

  function renderMobileDateStrip(): void {
    const strip = element('mobile-date-strip');
    const showStrip = view === 'timeGridDay' || view === 'timeGridThreeDay';
    const visibilityChanged = strip.hidden === showStrip;
    strip.hidden = !showStrip;
    for (const nav of root.querySelectorAll<HTMLElement>('.mobile-period-nav'))
      nav.hidden = showStrip;
    if (visibilityChanged && started) calendar.updateSize();
    if (!showStrip) return;

    const weekStart = store.settings.weekStart;
    const labels = weekdayLabels(store.settings.language);
    if (weekStart === 0) labels.unshift(labels.pop()!);
    element('mobile-weekdays').innerHTML = labels
      .map((label) => `<span class="mobile-weekday">${esc(label)}</span>`)
      .join('');

    const focusWeek = startOfWeek(focusDay, weekStart);
    const scroller = element('mobile-week-scroller');
    const existingPages = [
      ...scroller.querySelectorAll<HTMLElement>('.mobile-week-page'),
    ];
    const focusIndex = existingPages.findIndex(
      (page) => page.dataset.weekStart === focusWeek,
    );
    const needsRebuild =
      !stripAnchorWeek ||
      stripWeekStart !== weekStart ||
      focusIndex < 2 ||
      focusIndex > existingPages.length - 3;

    if (needsRebuild) {
      stripAnchorWeek = focusWeek;
      stripWeekStart = weekStart;
      const firstWeek = addDays(focusWeek, -STRIP_CENTER * 7);
      scroller.innerHTML =
        '<span id="mobile-strip-pill" class="strip-pill instant" aria-hidden="true"></span>' +
        Array.from({ length: STRIP_WEEKS }, (_, weekIndex) => {
          const pageWeek = addDays(firstWeek, weekIndex * 7);
          const days = Array.from({ length: 7 }, (_, dayIndex) => {
            const day = addDays(pageWeek, dayIndex);
            const num = parseDay(day).getDate();
            return `<button type="button" class="mobile-strip-day" data-strip-day="${day}" aria-label="${day}"><span class="strip-day-num">${num}</span><span class="strip-dot" aria-hidden="true"></span></button>`;
          }).join('');
          return `<div class="mobile-week-page" data-week-start="${pageWeek}">${days}</div>`;
        }).join('');
    }

    const rangeDays =
      view === 'timeGridThreeDay'
        ? new Set([focusDay, addDays(focusDay, 1), addDays(focusDay, 2)])
        : new Set([focusDay]);
    const busyDays = stripBusyDays();
    for (const button of scroller.querySelectorAll<HTMLButtonElement>(
      '.mobile-strip-day',
    )) {
      const day = button.dataset.stripDay!;
      const active = day === focusDay;
      button.classList.toggle('active', active);
      button.classList.toggle('in-range', !active && rangeDays.has(day));
      button.classList.toggle('is-today', day === today);
      button.classList.toggle('has-tasks', busyDays.has(day));
      if (active) button.setAttribute('aria-current', 'date');
      else button.removeAttribute('aria-current');
    }
    const instant = needsRebuild || visibilityChanged;
    positionStripPill(instant);
    snapStripToFocus(!instant);
    if (visibilityChanged)
      requestAnimationFrame(() => {
        positionStripPill(true);
        snapStripToFocus(false);
      });
  }

  function updateRangeTitle(): void {
    const title = element('range-title');
    title.title = calendar.view.title;
    title.textContent = calendar.view.title;
    const monthDay =
      view === 'dayGridMonth' ? dayKey(calendar.view.currentStart) : focusDay;
    const mobileTitle = element('mobile-month-title');
    mobileTitle.textContent = mobileMonthText(monthDay);
    mobileTitle.title = calendar.view.title;
    renderMobileDateStrip();
  }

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

  function syncSidebar(): void {
    const open = compactLayout() && root.classList.contains('sidebar-hidden');
    root.querySelector<HTMLElement>('.calendar-workspace')!.inert = open;
    root.querySelector<HTMLElement>('.topbar')!.inert = open;
    root.querySelector<HTMLElement>('.sidebar-scrim')!.hidden = !open;
    for (const button of root.querySelectorAll(
      '[data-action=sidebar],[data-action=sidebar-mobile]',
    )) {
      button.setAttribute('aria-controls', 'sidebar');
      button.setAttribute(
        'aria-expanded',
        String(compactLayout() ? open : !root.classList.contains('sidebar-hidden')),
      );
    }
    element('sidebar').setAttribute(
      'aria-hidden',
      String(compactLayout() ? !open : root.classList.contains('sidebar-hidden')),
    );
    if (open) ensureOverlayHistory();
    else scheduleOverlayHistoryCleanup();
  }

  function closeSidebar(): void {
    if (!compactLayout()) return;
    root.classList.remove('sidebar-hidden');
    syncSidebar();
  }

  function openChoices(id: string, title: string, content: string): void {
    closeSidebar();
    closeContextMenu();
    const dialog = element<HTMLDialogElement>(`${id}-dialog`);
    dialog.innerHTML = `<header class="dialog-header"><h2 id="${id}-title">${esc(title)}</h2>${iconButton(`close-${id}`, 'x', t('close'))}</header><div class="choice-list">${content}</div>`;
    dialog.setAttribute('aria-labelledby', `${id}-title`);
    hydrateIcons();
    openModal(dialog);
  }

  function openViews(): void {
    openChoices(
      'view',
      t('chooseView'),
      `<div role="radiogroup" aria-label="${t('chooseView')}">${(Object.keys(VIEW_TYPES) as Array<keyof typeof VIEW_TYPES>).map((key) => `<button type="button" role="radio" data-view="${key}" aria-checked="${view === VIEW_TYPES[key]}">${icon('calendar-days')}<span>${t(key)}</span><span class="selection-mark">${view === VIEW_TYPES[key] ? icon('check') : ''}</span></button>`).join('')}</div>`,
    );
  }

  function openTools(): void {
    const command = (action: string, name: string, key: TextKey, extra = '') =>
      `<button type="button" data-action="${action}" ${extra}>${icon(name)}<span>${t(key)}</span></button>`;
    openChoices(
      'tools',
      t('tools'),
      command(
        'rest-toggle',
        restExpanded ? 'fold-vertical' : 'unfold-vertical',
        restExpanded ? 'compressRest' : 'expandRest',
        view === 'dayGridMonth' ? 'disabled' : '',
      ) +
        command('refresh', 'refresh-cw', 'refresh') +
        command('settings', 'settings', 'settings'),
    );
  }

  function updateRestControl(): void {
    const button = root.querySelector<HTMLButtonElement>(
      '.view-controls [data-action=rest-toggle]',
    )!;
    const key = restExpanded ? 'compressRest' : 'expandRest';
    button.innerHTML = icon(restExpanded ? 'fold-vertical' : 'unfold-vertical');
    button.setAttribute('aria-label', t(key));
    button.setAttribute('aria-pressed', String(restExpanded));
    button.dataset.tooltip = t(key);
    button.disabled = view === 'dayGridMonth';
  }

  function openDay(day: string): void {
    closeSidebar();
    const dialog = element<HTMLDialogElement>('day-dialog');
    dialog.dataset.day = day;
    renderDay();
    openModal(dialog);
  }

  function renderDay(): void {
    const dialog = element<HTMLDialogElement>('day-dialog');
    const day = dialog.dataset.day;
    if (!day) return;
    const start = atTime(day, '00:00');
    const end = parseDay(addDays(day, 1)).getTime();
    const visible = items
      .filter(matchTask)
      .filter((item) =>
        item.allDay ? item.sourceDay === day : item.start < end && item.end > start,
      )
      .sort(
        (a, b) =>
          Number(b.allDay) - Number(a.allDay) ||
          a.start - b.start ||
          a.title.localeCompare(b.title),
      );
    const scroll = dialog.querySelector('.day-task-list')?.scrollTop || 0;
    dialog.setAttribute('aria-labelledby', 'day-title');
    dialog.innerHTML = `<header class="dialog-header"><h2 id="day-title">${parseDay(day).toLocaleDateString(store.settings.language === 'zh' ? 'zh-CN' : 'en-US', { month: 'long', day: 'numeric', weekday: 'short' })}</h2>${iconButton('close-day', 'x', t('close'))}</header>
      <div class="day-task-list">${visible.map((item) => `<button type="button" class="day-task ${item.done ? 'done-event' : ''}" data-open-item="${esc(item.id)}" style="--event-color:${esc(projectColor(item.projectId))}"><span class="day-task-symbol">${icon(item.preview ? 'repeat' : item.done ? 'circle-check' : item.archived ? 'archive' : 'circle')}</span><span class="day-task-text"><strong class="event-title">${esc(item.title)}</strong><small>${esc(item.allDay ? t('historyWithoutPosition') : hasEstimate(item) ? timeRange(item.start, item.end) : `${clockTime(item.start)} · ${t('unestimated')}`)} · ${esc(projectName(item.projectId))}</small></span></button>`).join('') || `<p class="day-empty">${t('noTasks')}</p>`}</div>
      <footer class="dialog-footer"><button type="button" class="quiet" data-action="open-day">${icon('calendar-days')}${t('openDay')}</button><button type="button" class="primary" data-action="new-day">${icon('plus')}${t('addTask')}</button></footer>`;
    dialog.querySelector('.day-task-list')!.scrollTop = scroll;
    hydrateIcons();
  }

  function applySettings(): void {
    const s = store.settings;
    const hostDark = host.cfg?.theme === 'dark';
    document.documentElement.dataset.theme =
      s.theme === 'system'
        ? (host.cfg ? hostDark : matchMedia('(prefers-color-scheme: dark)').matches)
          ? 'dark'
          : 'light'
        : s.theme;
    document.documentElement.dataset.density = s.density;
    document.documentElement.lang = s.language === 'zh' ? 'zh-CN' : 'en';
    document.title = t('calendar');
    document.title = t('calendar');
    const style = document.documentElement.style;
    style.setProperty('--cw-rest-ratio', String(REST_HEIGHT_RATIO));
    style.setProperty('--cw-grid-color', s.gridColor || 'var(--cw-grid-default)');
    style.setProperty('--cw-grid-width', `${s.gridWidth}px`);
    style.setProperty('--cw-grid-style', s.gridStyle);
    const slotHeightPx = (s.gridMinutes / 30) * (s.density === 'compact' ? 44 : 64);
    style.setProperty('--cw-slot-height', `${slotHeightPx}px`);
    extraLabels = restExpanded
      ? new Set()
      : transitionLabelMinutes(restSlots, s.gridMinutes, slotHeightPx);
    const schedule = snapshot
      ? readHostSchedule(snapshot.globalConfig)
      : readHostSchedule(undefined);
    const start = schedule.workEnabled ? schedule.workStart : '00:00';
    const end = schedule.workEnabled ? schedule.workEnd : '24:00';
    const lunchStart = schedule.lunchStart > start ? schedule.lunchStart : start;
    const lunchEnd = schedule.lunchEnd < end ? schedule.lunchEnd : end;
    const windows =
      schedule.lunchEnabled && lunchEnd > lunchStart
        ? [
            [start, lunchStart],
            [lunchEnd, end],
          ]
        : [[start, end]];
    const restSig = restExpanded
      ? 'expanded'
      : [...restSlots].sort((a, b) => a - b).join(',');
    const extraSig = [...extraLabels].sort((a, b) => a - b).join(',');
    const optionsSig = JSON.stringify([
      restSig,
      extraSig,
      compactLayout(),
      view === 'dayGridMonth',
      s.weekStart,
      s.language,
      s.snapMinutes,
      s.gridMinutes,
      windows,
    ]);
    if (optionsSig !== lastOptionsSig) {
      lastOptionsSig = optionsSig;
      calendar.batchRendering(() => {
        const slotLaneClasses = ({ time }: { time?: { milliseconds: number } }) => {
          if (!time) return [];
          const minute = time.milliseconds / MINUTE;
          const classes: string[] = [];
          if (minute % 60 !== 0) classes.push('fc-timegrid-slot-minor');
          if (!restExpanded && restSlots.has(minute)) classes.push('cw-compressed-slot');
          return classes;
        };
        const slotLabelClasses = ({ time }: { time?: { milliseconds: number } }) => {
          if (!time) return [];
          const minute = time.milliseconds / MINUTE;
          const classes: string[] = [];
          if (minute % 60 !== 0 && !extraLabels.has(minute))
            classes.push('fc-timegrid-slot-minor');
          if (!restExpanded && restSlots.has(minute)) classes.push('cw-compressed-slot');
          return classes;
        };
        calendar.setOption('slotLaneClassNames', slotLaneClasses);
        calendar.setOption('slotLabelClassNames', slotLabelClasses);
        calendar.setOption(
          'slotLabelContent',
          ({ time, text }: { time?: { milliseconds: number }; text: string }) => {
            if (!time) return text;
            const minute = time.milliseconds / MINUTE;
            return minute % 60 === 0 || extraLabels.has(minute) ? text : '';
          },
        );
        calendar.setOption('dayMaxEvents', compactLayout() ? 2 : 4);
        calendar.setOption('selectable', !(compactLayout() && view === 'dayGridMonth'));
        calendar.setOption('firstDay', s.weekStart);
        calendar.setOption('locale', s.language === 'zh' ? 'zh-cn' : 'en');
        calendar.setOption('snapDuration', { minutes: s.snapMinutes });
        calendar.setOption('slotDuration', { minutes: s.gridMinutes });
        calendar.setOption('slotLabelInterval', { minutes: s.gridMinutes });
        calendar.setOption('allDayText', t('historyWithoutPosition'));
        calendar.setOption(
          'businessHours',
          windows
            .filter(([a, b]) => b > a)
            .map(([a, b]) => ({
              // Backgrounds follow the same hours every day; weekend placement is separate.
              daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
              startTime: a,
              endTime: b,
            })),
        );
      });
    }
    localizeShell();
    updateRestControl();
    updateRangeTitle();
    syncSidebar();
    element<HTMLInputElement>('show-completed').checked = s.showCompleted;
    element<HTMLInputElement>('show-previews').checked = s.showPreviews;
  }

  function syncCalendarView(syncShapesNow = true): boolean {
    if (!snapshot) return false;
    const settings = withHostSchedule(store.settings, snapshot.globalConfig);
    const start = dayKey(calendar.view.activeStart);
    const end = dayKey(calendar.view.activeEnd);
    const schedule = buildSchedule(
      tasks,
      store.resolved(),
      settings,
      start,
      end,
      Date.now(),
      archive,
    );
    items = [
      ...schedule.items,
      ...recurrencePreviews(
        Object.values(snapshot.taskRepeatCfgs),
        tasks,
        settings,
        start,
        end,
        today,
        dayOffset,
      ),
    ];
    itemsById = new Map(items.map((entry) => [entry.id, entry]));
    restSlots = compressedMinutes(
      items,
      readHostSchedule(snapshot.globalConfig),
      start,
      end,
      store.settings.gridMinutes,
    );
    tray = schedule.unplaced;
    const prevOptionsSig = lastOptionsSig;
    applySettings();
    const visible = items.filter(matchTask);
    const boundaries = workBoundaries(start, end);
    const eventsSig = JSON.stringify([
      view,
      start,
      end,
      lastOptionsSig,
      store.settings.overlap,
      store.settings.density,
      store.settings.language,
      visible.map((item) => [
        item.id,
        item.title,
        item.start,
        item.end,
        item.allDay,
        item.done,
        item.archived,
        item.preview,
        item.automatic,
        item.conflict,
        item.projectId,
        projectColor(item.projectId),
        hasEstimate(item),
      ]),
      boundaries.map((b) => [b.id, b.title, b.start]),
    ]);
    const layoutChanged = prevOptionsSig !== lastOptionsSig;
    if (eventsSig !== lastEventsSig || layoutChanged) {
      lastEventsSig = eventsSig;
      calendar.batchRendering(() => {
        calendar.removeAllEvents();
        calendar.setOption(
          'allDaySlot',
          visible.some((item) => item.allDay),
        );
        calendar.addEventSource([
          ...visible.map((item): EventInput => ({
            id: item.id,
            title: item.title,
            start: item.start,
            end: item.end,
            allDay: item.allDay,
            classNames: [
              ...(item.done ? ['done-event'] : []),
              ...(item.preview ? ['preview-event'] : []),
              ...(item.automatic ? ['auto-event'] : []),
              ...(item.archived ? ['archive-event'] : []),
            ],
            editable: !item.done && !item.archived && !item.preview,
            startEditable: !item.done && !item.archived && !item.preview,
            durationEditable: !item.done && !item.archived && !item.preview,
          })),
          ...boundaries,
        ]);
      });
      if (syncShapesNow) applyShapes();
      else scheduleShapes();
    }
    return layoutChanged;
  }

  function matchTask(
    task: Pick<Task, 'title' | 'projectId'> & {
      tagIds?: string[];
      task?: Task;
      repeatId?: string;
    },
  ): boolean {
    const taskTags =
      task.tagIds ||
      task.task?.tagIds ||
      (task.repeatId ? snapshot.taskRepeatCfgs[task.repeatId]?.tagIds : []) ||
      [];
    return (
      (!projectFilter ||
        task.projectId === projectFilter ||
        (projectFilter === INBOX_ID && !task.projectId)) &&
      (!tagFilter || taskTags.includes(tagFilter)) &&
      (!query || task.title.toLocaleLowerCase().includes(query.toLocaleLowerCase()))
    );
  }

  async function refresh(reloadLayouts = false): Promise<void> {
    if (!started) return;
    if (reloadLayouts) layoutsDirty = true;
    if (refreshing || arranging) {
      refreshAgain = true;
      return;
    }
    refreshing = true;
    try {
      const hadSnapshot = !!snapshot;
      if (layoutsDirty) {
        layoutsDirty = false;
        await store.load();
      }
      if (store.settings.followHostLanguage) store.settings.language = nativeLanguage;
      const [state, archived, dayContext] = await Promise.all([
        host.getAppState(),
        host.getArchivedTasks(),
        host.getDayContext
          ? host.getDayContext()
          : Promise.resolve({ todayStr: dayKey(Date.now()), startOfNextDayDiffMs: 0 }),
      ]);
      const prevSchedule = snapshot ? readHostSchedule(snapshot.globalConfig) : null;
      snapshot = state;
      today = dayContext.todayStr;
      dayOffset = dayContext.startOfNextDayDiffMs;
      archive = new Set(archived.map((task) => task.id));
      const all = new Map(archived.map((task) => [task.id, task]));
      Object.values(state.tasks).forEach((task) => {
        all.set(task.id, task);
        archive.delete(task.id);
      });
      tasks = [...all.values()];
      tasksById = all;
      projects = Object.values(state.projects);
      tags = Object.values(state.tags).filter((tag) => tag.id !== TODAY_ID);
      const nextSchedule = readHostSchedule(state.globalConfig);
      const scheduleChanged =
        !!prevSchedule &&
        (prevSchedule.workEnabled !== nextSchedule.workEnabled ||
          prevSchedule.workStart !== nextSchedule.workStart ||
          prevSchedule.workEnd !== nextSchedule.workEnd ||
          prevSchedule.lunchEnabled !== nextSchedule.lunchEnabled ||
          prevSchedule.lunchStart !== nextSchedule.lunchStart ||
          prevSchedule.lunchEnd !== nextSchedule.lunchEnd);
      const layoutChanged = syncCalendarView(false);
      if (scheduleChanged) positionPending = true;
      else if (hadSnapshot && !layoutChanged) positionPending = false;
      renderProjects();
      renderTray();
      renderMini();
      renderMobileDateStrip();
      if (element<HTMLDialogElement>('day-dialog').open) renderDay();
      if (refreshAgain) {
        refreshAgain = false;
        queueRefresh();
      }
    } catch (error) {
      report(error);
    } finally {
      refreshing = false;
      schedulePosition();
    }
  }

  function queueRefresh(reloadLayouts = false): void {
    if (reloadLayouts) layoutsDirty = true;
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => void refresh(), 120);
  }

  function endExternalGesture(): void {
    if (!externalGesture) return;
    externalGesture = false;
    arranging = false;
    if (refreshAgain) queueRefresh();
  }

  function localizeShell(): void {
    element('app')
      .querySelectorAll<HTMLElement>('[data-i18n]')
      .forEach((node) => {
        node.textContent = t(node.dataset.i18n as TextKey);
      });
    root.querySelector('.brand > span')!.textContent = t('calendar');
    root.querySelector('.brand small')?.replaceChildren(t('demo'));
    root.querySelector('.mobile-demo')?.replaceChildren(t('demo'));
    root.querySelector('.today-button')!.textContent = t('today');
    const top = root.querySelector('.top-actions')!;
    const commands = [
      ['refresh', 'refresh-cw', 'refresh'],
      ['settings', 'settings', 'settings'],
    ] as const;
    for (const [action, name, key] of commands)
      top.querySelector(`.desktop-actions [data-action="${action}"]`)!.outerHTML =
        iconButton(action, name, t(key));
    for (const [id, key] of [
      ['search', 'search'],
      ['project-search', 'searchProjects'],
      ['tag-search', 'searchTags'],
    ] as const) {
      const input = element<HTMLInputElement>(id);
      input.placeholder = t(key);
      input.setAttribute('aria-label', t(key));
    }
    for (const key of ['day', 'week', 'month'] as const)
      root.querySelector(`.segmented [data-view="${key}"]`)!.textContent = t(key);
    root.querySelector('.view-toggle')!.setAttribute('aria-label', t('chooseView'));
    element('mobile-week-scroller').setAttribute('aria-label', t('date'));
    markViewButtons();
    root.querySelector('.sidebar-bottom')!.innerHTML = `
      <label class="check-row"><input id="show-completed" type="checkbox" ${store.settings.showCompleted ? 'checked' : ''}/>${t('showCompleted')}</label>
      <label class="check-row"><input id="show-previews" type="checkbox" ${store.settings.showPreviews ? 'checked' : ''}/>${t('showPreviews')}</label>`;
    for (const [action, key] of [
      ['prev', 'previous'],
      ['next', 'next'],
      ['prev-mobile', 'previous'],
      ['next-mobile', 'next'],
      ['mini-prev', 'previous'],
      ['mini-next', 'next'],
      ['sidebar', 'sidebar'],
      ['sidebar-mobile', 'sidebar'],
      ['today-mobile', 'today'],
      ['tools', 'tools'],
    ] as const) {
      const button = root.querySelector<HTMLElement>(`[data-action="${action}"]`)!;
      button.setAttribute('aria-label', t(key));
      button.dataset.tooltip = t(key);
    }
    hydrateIcons();
  }

  function workBoundaries(start: string, end: string): EventInput[] {
    if (view === 'dayGridMonth') return [];
    const schedule = readHostSchedule(snapshot.globalConfig);
    const boundaries: Array<[TextKey, string]> = [];
    if (schedule.workEnabled)
      boundaries.push(['workStart', schedule.workStart], ['workEnd', schedule.workEnd]);
    if (schedule.lunchEnabled)
      boundaries.push(
        ['lunchStart', schedule.lunchStart],
        ['lunchEnd', schedule.lunchEnd],
      );
    return daysBetween(start, end).flatMap((day) =>
      boundaries.map(([key, time]) => ({
        id: `boundary:${day}:${key}`,
        title: `${t(key)} ${time}`,
        start: atTime(day, time),
        end: atTime(day, time) + MINUTE,
        display: 'background',
        classNames: ['work-boundary'],
        editable: false,
        extendedProps: { boundary: key },
      })),
    );
  }

  function filterRow(
    label: string,
    attribute: string,
    value: string,
    selected: boolean,
    symbol: string,
  ): string {
    return `<button class="project-row ${selected ? 'selected' : ''}" ${attribute}="${esc(value)}" aria-pressed="${selected}">
      ${symbol}<span class="row-name">${esc(label)}</span><span class="selection-mark">${selected ? icon('check') : ''}</span></button>`;
  }

  function renderProjects(): void {
    element('primary-filters').innerHTML =
      filterRow(
        t('allTasks'),
        'data-action',
        'all-tasks',
        !projectFilter && !tagFilter,
        icon('list-filter'),
      ) +
      filterRow(
        t('noProject'),
        'data-project',
        INBOX_ID,
        projectFilter === INBOX_ID,
        icon('inbox'),
      );
    element('project-list').innerHTML =
      filterRow(
        t('allProjects'),
        'data-project',
        '',
        !projectFilter,
        icon('list-filter'),
      ) +
      projects
        .filter(
          (p) =>
            !p.isArchived &&
            p.id !== INBOX_ID &&
            p.title.toLocaleLowerCase().includes(projectQuery.toLocaleLowerCase()),
        )
        .map((project) =>
          filterRow(
            project.title,
            'data-project',
            project.id,
            projectFilter === project.id,
            `<span class="project-swatch" style="background:${esc(projectColor(project.id))}"></span>`,
          ),
        )
        .join('');
    element('tag-list').innerHTML =
      filterRow(t('allTags'), 'data-tag', '', !tagFilter, icon('tags')) +
      tags
        .filter((tag) =>
          tag.title.toLocaleLowerCase().includes(tagQuery.toLocaleLowerCase()),
        )
        .map((tag) =>
          filterRow(
            tag.title,
            'data-tag',
            tag.id,
            tagFilter === tag.id,
            `<span class="project-swatch" style="background:${esc(validColor(tag.color))}"></span>`,
          ),
        )
        .join('');
    hydrateIcons();
  }

  function renderTray(): void {
    const visible = tray.filter(matchTask);
    element('tray-count').textContent = visible.length ? String(visible.length) : '';
    const markup = (
      task: Task,
    ) => `<div class="tray-task" draggable="false" tabindex="0" role="button" data-task="${esc(task.id)}" data-estimate="${displayDuration(task, store.settings) / MINUTE}">
    <span class="tray-grip">${icon('grip-vertical')}</span><div><span class="tray-title">${esc(task.title)}</span><span class="tray-meta">${esc(projectName(task.projectId))}${task.timeEstimate ? ` · ${Math.round(task.timeEstimate / MINUTE)} ${t('minutes')}` : ''}${task.dueDay ? ` · ${t('overflow')}` : ''}</span></div></div>`;
    element('tray').innerHTML = visible.length
      ? visible.map(markup).join('')
      : `<div class="empty-tray">${icon('inbox')}<span>${query ? t('emptySearch') : t('noTasks')}</span></div>`;
    draggable?.destroy();
    draggable = new Draggable(element('tray'), {
      itemSelector: '.tray-task',
      longPressDelay: 350,
      eventData: (node) => ({
        title: node.querySelector('.tray-title')?.textContent || '',
        duration: { minutes: Number(node.dataset.estimate) || 15 },
        extendedProps: { taskId: node.dataset.task },
        create: true,
      }),
    });
    hydrateIcons();
  }

  let miniMonth: string | undefined;
  function renderMini(): void {
    const anchor = parseDay(miniMonth || focusDay);
    anchor.setDate(1);
    const first = dayKey(anchor);
    element('mini-title').textContent = anchor.toLocaleDateString(
      store.settings.language === 'zh' ? 'zh-CN' : 'en-US',
      { month: 'long', year: 'numeric' },
    );
    const offset = (anchor.getDay() - store.settings.weekStart + 7) % 7;
    const labels = weekdayLabels(store.settings.language);
    if (store.settings.weekStart === 0) labels.unshift(labels.pop()!);
    const start = addDays(first, -offset);
    element('mini-calendar').innerHTML =
      labels.map((label) => `<span class="mini-weekday">${esc(label)}</span>`).join('') +
      Array.from({ length: 42 }, (_, index) => {
        const day = addDays(start, index);
        const date = parseDay(day);
        const inMonth = date.getMonth() === anchor.getMonth();
        const selected = day === focusDay;
        return `<button class="mini-day ${!inMonth ? 'outside' : ''} ${day === today ? 'today' : ''} ${selected ? 'selected' : ''}" data-day="${day}" aria-label="${day}" ${selected ? 'aria-current="date"' : ''}>${date.getDate()}</button>`;
      }).join('');
  }

  async function commitGesture(
    event: EventApi,
    resized: boolean,
    oldStart: Date | null,
    revert: () => void,
  ): Promise<void> {
    const item = resolveEventItem(event);
    try {
      if (!item?.taskId) throw new Error(t('dragConflict'));
      const current = (await host.getTasks()).find((task) => task.id === item.taskId);
      if (!current || taskSignature(current) !== dragBase)
        throw new Error(t('dragConflict'));
      const start = event.start!.getTime();
      const updates: Partial<Task> = {};
      if (event.allDay) {
        if (current.dueWithTime && oldStart) {
          const moved = atTime(dayKey(start), clockTime(current.dueWithTime));
          updates.dueWithTime = moved;
          updates.dueDay = null;
        } else {
          updates.dueDay = dayKey(start);
          updates.dueWithTime = null;
        }
      } else {
        updates.dueWithTime = start;
        updates.dueDay = null;
        if (resized)
          updates.timeEstimate = Math.max(MINUTE, event.end!.getTime() - start);
      }
      const remindAt = shiftedReminder(current, updates.dueWithTime, updates.dueDay);
      if (remindAt !== undefined) updates.remindAt = remindAt;
      await host.updateTask(current.id, updates);
      // Canonical task fields win; the layout record is supplementary, not a transaction.
      await store.load();
      const updated = (await host.getTasks()).find((task) => task.id === current.id);
      if (updated?.dueWithTime) {
        await store.write(updated.id, {
          start: updated.dueWithTime,
          end: updated.dueWithTime + displayDuration(updated, store.settings),
          sourceDay: dayKey(updated.dueWithTime),
          sourceTime: updated.dueWithTime,
          mode: 'manual',
        });
      }
      toast(t('saved'));
    } catch (error) {
      revert();
      throw error;
    }
  }

  function scheduleShapes(): void {
    cancelAnimationFrame(shapesFrame);
    shapesFrame = requestAnimationFrame(applyShapes);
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
      const caption = gesture.edge === 'start' ? t('time') : t('estimatedEnd');
      const boundaryText =
        dayKey(gesture.start) === dayKey(boundary)
          ? clockTime(boundary)
          : `${dayKey(boundary)} ${clockTime(boundary)}`;
      const content = `<strong>${caption}: ${boundaryText}</strong><span>${datedTimeRange(gesture.start, gesture.end)} · ${Math.round((gesture.end - gesture.start) / MINUTE)} ${t('minutes')}</span>`;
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

  function applyShapes(): void {
    clearShapes();
    if (!arranging && store.settings.overlap === 'steps' && view !== 'dayGridMonth')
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
    document
      .querySelectorAll<HTMLElement>('.fc-timegrid-event')
      .forEach(layoutEventTimes);
  }

  function options<T extends string>(
    values: readonly T[],
    current: string,
    label: (value: T) => string,
  ): string {
    return values
      .map(
        (value) =>
          `<option value="${esc(value)}" ${current === value ? 'selected' : ''}>${esc(label(value))}</option>`,
      )
      .join('');
  }

  function field(label: string, html: string): string {
    return `<label class="field"><span>${esc(label)}</span>${html}</label>`;
  }

  function defaultProjectId(): string {
    if (
      projectFilter &&
      (projectFilter === INBOX_ID ||
        projects.some((p) => p.id === projectFilter && !p.isArchived))
    )
      return projectFilter;
    const config = snapshot.globalConfig.tasks;
    const id =
      config && typeof config === 'object'
        ? Reflect.get(config, 'defaultProjectId')
        : null;
    return typeof id === 'string' && projects.some((p) => p.id === id && !p.isArchived)
      ? id
      : INBOX_ID;
  }

  function projectPicker(id: string, disabled: boolean): string {
    return `<div class="field project-field"><span>${t('project')}</span>
      <input type="hidden" name="projectId" value="${esc(id)}"/>
      <button type="button" class="picker-toggle" data-action="toggle-project" aria-haspopup="listbox" aria-expanded="false" ${disabled ? 'disabled' : ''}>
        <span class="picker-symbol">${id === INBOX_ID ? icon('inbox') : `<span class="project-swatch" style="background:${esc(projectColor(id))}"></span>`}</span>
        <span class="picker-name">${esc(id === INBOX_ID ? t('unassignedProject') : projectName(id))}</span>${icon('chevron-right')}</button>
      <div class="picker-panel" hidden>
        <label class="search">${icon('search')}<input name="pickerSearch" type="search" aria-label="${t('searchProjects')}" placeholder="${t('searchProjects')}"/></label>
        <div class="picker-options" role="listbox" aria-label="${t('project')}"></div>
      </div></div>`;
  }

  function renderProjectPicker(): void {
    const form = element<HTMLFormElement>('task-form');
    const id = form.querySelector<HTMLInputElement>('[name=projectId]')!.value;
    const search = form
      .querySelector<HTMLInputElement>('[name=pickerSearch]')!
      .value.toLocaleLowerCase();
    const choices = [
      { id: INBOX_ID, title: t('unassignedProject') },
      ...projects.filter((p) => p.id !== INBOX_ID && (!p.isArchived || p.id === id)),
    ];
    form.querySelector('.picker-options')!.innerHTML = choices
      .filter((p) => p.title.toLocaleLowerCase().includes(search))
      .map(
        (
          p,
        ) => `<button type="button" role="option" aria-selected="${p.id === id}" class="picker-option ${p.id === INBOX_ID ? 'unassigned-project' : ''}" data-choose-project="${esc(p.id)}">
        ${p.id === INBOX_ID ? icon('inbox') : `<span class="project-swatch" style="background:${esc(projectColor(p.id))}"></span>`}
        <span class="picker-name">${esc(p.title)}</span><span class="selection-mark">${p.id === id ? icon('check') : ''}</span></button>`,
      )
      .join('');
    const toggle = form.querySelector('.picker-toggle')!;
    toggle.querySelector('.picker-name')!.textContent =
      id === INBOX_ID ? t('unassignedProject') : projectName(id);
    toggle.querySelector('.picker-symbol')!.innerHTML =
      id === INBOX_ID
        ? icon('inbox')
        : `<span class="project-swatch" style="background:${esc(projectColor(id))}"></span>`;
    hydrateIcons();
  }

  function selectProject(id: string): void {
    const form = element<HTMLFormElement>('task-form');
    form.querySelector<HTMLInputElement>('[name=projectId]')!.value = id;
    form.querySelector<HTMLElement>('.picker-panel')!.hidden = true;
    form.querySelector('.picker-toggle')!.setAttribute('aria-expanded', 'false');
    renderProjectPicker();
  }

  function tagFields(selected: string[], readonly: boolean): string {
    return `<div class="field tag-field"><span>${t('tags')}</span>
      <div class="tag-choices">${
        tags.map((tag) => tagChoice(tag, selected.includes(tag.id), readonly)).join('') ||
        `<span class="muted">${t('noTags')}</span>`
      }</div></div>`;
  }

  function tagChoice(tag: Tag, checked: boolean, readonly: boolean): string {
    return `<label class="tag-choice"><input type="checkbox" name="tagIds" value="${esc(tag.id)}" ${checked ? 'checked' : ''} ${readonly ? 'disabled' : ''}/>
      <span class="project-swatch" style="background:${esc(validColor(tag.color))}"></span><span>${esc(tag.title)}</span></label>`;
  }

  function openTask(task?: Task, start?: Date, end?: Date, item?: CalendarItem): void {
    closeSidebar();
    closeContextMenu();
    selectedTask = task;
    editorBase = task ? taskSignature(task) : '';
    const readonly = !!task && archive.has(task.id);
    const date = task
      ? effectiveDay(task, new Map(tasks.map((entry) => [entry.id, entry]))) || ''
      : start
        ? dayKey(start)
        : '';
    const time = task?.dueWithTime
      ? clockTime(task.dueWithTime)
      : task
        ? ''
        : end && start
          ? clockTime(start.getTime())
          : '';
    const estimate = task
      ? Math.round(task.timeEstimate / MINUTE)
      : end && start
        ? Math.round((end.getTime() - start.getTime()) / MINUTE)
        : 0;
    const modal = element<HTMLDialogElement>('task-dialog');
    modal.innerHTML = `<form id="task-form">
    <header class="dialog-header"><div><h2>${readonly ? t('readonly') : task ? t('task') : t('addTask')}</h2>${item?.automatic ? `<small>${t('automatic')} · ${clockTime(item.start)}–${clockTime(item.end)}</small>` : ''}</div><div class="dialog-header-actions">${task ? `<span class="mobile-only">${iconButton('task-actions', 'ellipsis', t('taskActions'), 'aria-haspopup="dialog" aria-controls="task-actions-dialog"')}</span>` : ''}${iconButton('close-task', 'x', t('close'))}</div></header>
    <div class="dialog-body">
      ${field(t('title'), `<input name="title" required maxlength="2000" value="${esc(task?.title || '')}" ${readonly ? 'readonly' : ''}/>`)}
      ${projectPicker(task?.projectId || defaultProjectId(), readonly || !!task?.parentId)}
      ${tagFields(task?.tagIds || (tagFilter ? [tagFilter] : []), readonly)}
      <div class="form-grid">${field(t('date'), `<input type="date" name="date" value="${date}" ${readonly ? 'readonly' : ''}/>`)}${field(t('time'), `<input type="time" name="time" value="${time}" ${readonly ? 'readonly' : ''}/>`)}
      ${field(t('estimate'), `<input type="number" name="estimate" min="0" max="525600" value="${estimate}" ${readonly ? 'readonly' : ''}/>`)}
      ${field(t('repeat'), `<button type="button" class="quiet series-command" data-action="series" ${readonly || !task || task.parentId ? 'disabled' : ''}>${icon('repeat')}${task?.repeatCfgId ? t('editSeries') : t('none')}</button>`)}</div>
      ${field(t('notes'), `<textarea name="notes" rows="4" maxlength="100000" ${readonly ? 'readonly' : ''}>${esc(task?.notes || '')}</textarea>`)}
      <div id="layout-conflicts"></div>
    </div>
    <footer class="dialog-footer"><div class="task-commands">${task && !readonly ? iconButton('delete', 'trash-2', t('delete')) + iconButton('unschedule', 'calendar-off', t('unschedule')) : ''}${task ? iconButton('native', 'external-link', t('openNative')) : ''}</div>
    <div class="dialog-primary">${task && !readonly ? `<button class="quiet" type="button" data-action="complete">${icon(task.isDone ? 'circle' : 'circle-check')}<span>${task.isDone ? t('reopen') : t('markDone')}</span></button>${!task.isDone ? iconButton('track', trackedId === task.id ? 'square' : 'play', trackedId === task.id ? t('stopTracking') : t('startTracking')) : ''}` : !readonly ? `<button class="quiet" type="button" data-action="cancel-task">${t('cancel')}</button>` : ''}${!readonly ? `<button type="submit" class="primary">${t('save')}</button>` : ''}</div></footer>
  </form>`;
    renderConflicts(task);
    renderProjectPicker();
    hydrateIcons();
    openModal(modal);
    if (!compactLayout() || !task)
      setTimeout(
        () => modal.querySelector<HTMLInputElement>('input[name=title]')?.focus(),
        0,
      );
  }

  function renderConflicts(task?: Task): void {
    if (!task) return;
    const resolved = store.resolved().get(task.id);
    if (!resolved?.conflict) return;
    const container = element('layout-conflicts');
    container.innerHTML = `<section class="conflict-section"><h3>${icon('triangle-alert')}${t('choosePosition')}</h3>${resolved.alternatives.map((branch, index) => `<button type="button" class="conflict-choice" data-branch="${index}" ${archive.has(task.id) ? 'disabled' : ''}><span>${branch.actor === store.actor ? t('thisDevice') : t('otherDevice')} · ${new Date(branch.writtenAt).toLocaleString()}</span><strong>${branch.placement ? `${dayKey(branch.placement.start)} ${clockTime(branch.placement.start)}–${clockTime(branch.placement.end)}` : t('cleared')}</strong>${icon('check')}</button>`).join('')}</section>`;
  }

  async function confirm(label: string): Promise<boolean> {
    const dialog = element<HTMLDialogElement>('confirm-dialog');
    dialog.innerHTML = `<h2>${esc(label)}</h2><div class="confirm-actions"><button class="quiet" data-confirm="no">${t('cancel')}</button><button class="danger" data-confirm="yes">${t('delete')}</button></div>`;
    openModal(dialog);
    return new Promise((resolve) => {
      dialog.addEventListener('close', () => resolve(dialog.returnValue === 'yes'), {
        once: true,
      });
      dialog.querySelectorAll<HTMLButtonElement>('[data-confirm]').forEach((button) => {
        button.onclick = () => dialog.close(button.dataset.confirm);
      });
    });
  }

  async function ensureCurrent(task: Task, base = editorBase): Promise<Task> {
    const current = (await host.getTasks()).find((entry) => entry.id === task.id);
    if (!current || taskSignature(current) !== base) throw new Error(t('dragConflict'));
    return current;
  }

  async function saveTask(form: HTMLFormElement): Promise<void> {
    const data = new FormData(form);
    const title = String(data.get('title') || '').trim();
    if (!title) throw new Error(t('requiredTitle'));
    const estimate = Number(data.get('estimate'));
    if (!Number.isFinite(estimate) || estimate < 0) throw new Error(t('invalidEstimate'));
    const date = String(data.get('date') || '');
    const time = String(data.get('time') || '');
    if (time && !date) throw new Error(t('invalidTime'));
    const timestamp = date && time ? atTime(date, time) : null;
    if (timestamp && clockTime(timestamp) !== time) throw new Error(t('invalidTime'));
    const notes = String(data.get('notes') || '');
    const projectId = selectedTask?.parentId
      ? selectedTask.projectId
      : String(data.get('projectId') || '') || null;
    const tagIds = [
      ...new Set([
        ...data.getAll('tagIds').map(String),
        ...(selectedTask?.tagIds.includes(TODAY_ID) ? [TODAY_ID] : []),
      ]),
    ];
    let reminderStays = false;
    if (selectedTask) {
      const current = await ensureCurrent(selectedTask);
      const nextDueDay = timestamp ? null : date || null;
      const updates: Partial<Task> = {
        title,
        notes,
        timeEstimate: estimate * MINUTE,
        dueDay: nextDueDay,
        dueWithTime: timestamp,
        tagIds,
      };
      if (!current.parentId) updates.projectId = projectId;
      const remindAt = shiftedReminder(current, timestamp, nextDueDay);
      if (remindAt !== undefined) updates.remindAt = remindAt;
      reminderStays = !timestamp && !nextDueDay && typeof current.remindAt === 'number';
      await host.updateTask(current.id, updates, { isIgnoreShortSyntax: true });
    } else {
      const id = await host.addTask({
        title,
        notes,
        projectId,
        tagIds,
        timeEstimate: estimate * MINUTE,
        dueDay: date || null,
        isIgnoreShortSyntax: true,
      });
      if (timestamp) await host.updateTask(id, { dueWithTime: timestamp, dueDay: null });
      if (date && !timestamp) {
        await refresh();
        const task = (await host.getTasks()).find((entry) => entry.id === id);
        if (task) await captureVisible(task);
      }
    }
    element<HTMLDialogElement>('task-dialog').close();
    toast(t(reminderStays ? 'savedReminderStays' : 'saved'));
  }

  async function captureVisible(task: Task): Promise<void> {
    await store.load();
    if (store.resolved().get(task.id)?.conflict) return;
    const item = items.find((entry) => entry.taskId === task.id && !entry.allDay);
    if (!item) return;
    await store.write(task.id, {
      start: item.start,
      end: item.end,
      sourceDay: effectiveDay(task, new Map(tasks.map((entry) => [entry.id, entry]))),
      sourceTime: task.dueWithTime || null,
      mode: task.isDone ? 'completed' : item.automatic ? 'auto' : 'manual',
    });
  }

  function openSettings(): void {
    closeSidebar();
    const s = store.settings;
    const dialog = element<HTMLDialogElement>('settings-dialog');
    const select = <T extends string>(
      name: string,
      choices: readonly T[],
      current: string,
      label: (key: T) => string,
    ) => `<select name="${name}">${options(choices, current, label)}</select>`;
    const schedule = readHostSchedule(snapshot.globalConfig);
    dialog.innerHTML = `<form id="settings-form"><header class="dialog-header"><h2>${t('settings')}</h2>${iconButton('close-settings', 'x', t('close'))}</header>
    <div class="dialog-body"><section><h3>${t('workHours')}<span class="settings-source">${t('hostSettingsPath')}</span></h3>
      <dl class="host-schedule"><div><dt>${t('workHours')}</dt><dd>${schedule.available ? (schedule.workEnabled ? `${schedule.workStart}–${schedule.workEnd}` : t('disabled')) : t('hostHoursUnavailable')}</dd></div>
      <div><dt>${t('lunch')}</dt><dd>${schedule.lunchEnabled ? `${schedule.lunchStart}–${schedule.lunchEnd}` : t('disabled')}</dd></div></dl>
      <label class="check-row"><input name="weekends" type="checkbox" ${s.weekends ? 'checked' : ''}/>${t('weekends')}</label></section>
    <section><h3>${t('grid')}</h3><div class="form-grid">
      ${field(
        t('gridInterval'),
        select(
          'gridMinutes',
          ['5', '10', '15', '30', '60'],
          String(s.gridMinutes),
          (value) => `${value} ${t('minutes')}`,
        ),
      )}
      ${field(t('gridStyle'), select('gridStyle', ['solid', 'dashed'], s.gridStyle, t))}
      ${field(t('gridWidth'), `<input type="number" name="gridWidth" min="1" max="3" step="1" required value="${s.gridWidth}"/>`)}
      <div class="field"><span>${t('gridColor')}</span><label class="check-row"><input type="checkbox" name="useGridColor" ${s.gridColor ? 'checked' : ''}/>${t('customColor')}</label>
      <input type="color" name="gridColor" aria-label="${t('gridColor')}" value="${s.gridColor || '#d7dce1'}" ${s.gridColor ? '' : 'hidden'}/></div>
    </div></section>
    <section><h3>${t('display')}</h3><div class="form-grid">${field(t('weekStart'), `<select name="weekStart"><option value="1" ${s.weekStart === 1 ? 'selected' : ''}>${t('monday')}</option><option value="0" ${s.weekStart === 0 ? 'selected' : ''}>${t('sunday')}</option></select>`)}
      ${field(
        t('snap'),
        select(
          'snapMinutes',
          ['5', '10', '15', '30', '60'],
          String(s.snapMinutes),
          (value) => `${value} ${t('minutes')}`,
        ),
      )}
      ${field(
        t('fallback'),
        select(
          'fallbackMinutes',
          ['15', '20', '30', '45', '60'],
          String(s.fallbackMinutes),
          (value) => `${value} ${t('minutes')}`,
        ),
      )}
      ${field(t('overlap'), select('overlap', ['steps', 'columns'], s.overlap, t))}</div>
      <label class="check-row"><input name="showCompleted" type="checkbox" ${s.showCompleted ? 'checked' : ''}/>${t('showCompleted')}</label>
      <label class="check-row"><input name="showPreviews" type="checkbox" ${s.showPreviews ? 'checked' : ''}/>${t('showPreviews')}</label></section>
    <section><h3>${t('appearance')}</h3><div class="form-grid">${field(t('theme'), select('theme', ['system', 'light', 'dark'], s.theme, t))}${field(t('density'), select('density', ['comfortable', 'compact'], s.density, t))}
      ${field(
        t('language'),
        select(
          'language',
          ['system', 'zh', 'en'],
          s.followHostLanguage ? 'system' : s.language,
          (value) =>
            value === 'system'
              ? t('followHostLanguage')
              : value === 'zh'
                ? '中文'
                : 'English',
        ),
      )}</div></section>
    ${demo ? `<button type="button" class="quiet" data-action="reset">${icon('refresh-cw')}${t('resetDemo')}</button>` : ''}</div>
    <footer class="dialog-footer"><button type="button" class="quiet" data-action="close-settings">${t('cancel')}</button><button class="primary" type="submit">${t('save')}</button></footer></form>`;
    hydrateIcons();
    openModal(dialog);
  }

  function openSeries(cfg?: PluginTaskRepeatCfg): void {
    const dialog = element<HTMLDialogElement>('series-dialog');
    const current = cfg?.quickSetting || (cfg ? 'CUSTOM' : 'DAILY');
    const presets = [
      'DAILY',
      'MONDAY_TO_FRIDAY',
      'WEEKLY_CURRENT_WEEKDAY',
      'MONTHLY_CURRENT_DATE',
      'YEARLY_CURRENT_DATE',
      'CUSTOM',
    ] as const;
    const names: Record<string, TextKey> = {
      DAILY: 'daily',
      MONDAY_TO_FRIDAY: 'weekdays',
      WEEKLY_CURRENT_WEEKDAY: 'weekly',
      MONTHLY_CURRENT_DATE: 'monthly',
      YEARLY_CURRENT_DATE: 'yearly',
      CUSTOM: 'custom',
    };
    dialog.dataset.repeatId = cfg?.id || '';
    dialog.innerHTML = `<form id="series-form"><header class="dialog-header"><div><h2>${t('editSeries')}</h2><small>${esc(cfg?.title || selectedTask?.title || '')}</small></div>${iconButton('close-series', 'x', t('close'))}</header>
  <div class="dialog-body">${field(t('repeat'), `<select name="quickSetting">${!presets.includes(current as (typeof presets)[number]) ? `<option value="${esc(current)}" selected>${esc(current)}</option>` : ''}${options(presets, current, (value) => t(names[value]))}</select>`)}
  <div class="form-grid">${field(t('from'), `<input name="startDate" required type="date" value="${cfg?.startDate || selectedTask?.dueDay || today}"/>`)}
  ${field(t('until'), `<input name="repeatUntilDay" type="date" value="${cfg?.repeatUntilDay || ''}"/>`)}</div>
  <div class="custom-series" ${current !== 'CUSTOM' ? 'hidden' : ''}><div class="form-grid">${field(t('cycle'), `<select name="repeatCycle">${options(['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'], cfg?.repeatCycle || 'DAILY', (value) => t(names[value + '_CURRENT_DATE'] || ({ DAILY: 'daily', WEEKLY: 'weekly', MONTHLY: 'monthly', YEARLY: 'yearly' }[value] as TextKey)))}</select>`)}${field(t('every'), `<input name="repeatEvery" type="number" min="1" max="1000" value="${cfg?.repeatEvery || 1}"/>`)}</div>
  <div class="weekday-checks">${(['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] as const).map((key, index) => `<label><input name="${key}" type="checkbox" ${cfg?.[key] || (!cfg && index < 5) ? 'checked' : ''}/>${weekdayLabels(store.settings.language)[index]}</label>`).join('')}</div>
  <label class="check-row"><input name="repeatFromCompletionDate" type="checkbox" ${cfg?.repeatFromCompletionDate ? 'checked' : ''}/>${t('completionRelative')}</label></div>
  <label class="check-row"><input name="isPaused" type="checkbox" ${cfg?.isPaused ? 'checked' : ''}/>${t('pause')}</label></div>
  <footer class="dialog-footer"><button type="button" class="quiet" data-action="close-series">${t('cancel')}</button><button class="primary" type="submit">${t('save')}</button></footer></form>`;
    hydrateIcons();
    openModal(dialog);
  }

  async function saveSeries(form: HTMLFormElement): Promise<void> {
    const data = new FormData(form);
    const dialog = element<HTMLDialogElement>('series-dialog');
    const quickSetting = String(
      data.get('quickSetting'),
    ) as PluginTaskRepeatCfgSchedule['quickSetting'];
    const schedule: Parameters<HostAPI['updateTaskRepeatCfg']>[1] = {
      quickSetting,
      startDate: String(data.get('startDate')),
      repeatUntilDay: String(data.get('repeatUntilDay') || '') || null,
      isPaused: data.has('isPaused'),
    };
    if (quickSetting === 'CUSTOM') {
      schedule.repeatCycle = String(data.get('repeatCycle')) as
        'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';
      schedule.repeatEvery = Number(data.get('repeatEvery'));
      schedule.repeatFromCompletionDate = data.has('repeatFromCompletionDate');
      for (const key of [
        'monday',
        'tuesday',
        'wednesday',
        'thursday',
        'friday',
        'saturday',
        'sunday',
      ] as const)
        schedule[key] = data.has(key);
    }
    const id = dialog.dataset.repeatId;
    if (id) {
      if (typeof host.updateTaskRepeatCfg !== 'function')
        throw new Error(t('repeatUnavailable'));
      await host.updateTaskRepeatCfg(id, schedule);
    } else if (selectedTask) {
      if (typeof host.addTaskRepeatCfg !== 'function')
        throw new Error(t('repeatUnavailable'));
      await ensureCurrent(selectedTask);
      await host.addTaskRepeatCfg(selectedTask.id, schedule);
      element<HTMLDialogElement>('task-dialog').close();
    }
    dialog.close();
    toast(t('saved'));
  }

  function closeContextMenu(restoreFocus = false): void {
    const menu = document.getElementById('task-context-menu');
    if (menu) menu.hidden = true;
    if (restoreFocus) contextFocus?.focus();
  }

  function contextCommands(
    task: Task | undefined,
    item: CalendarItem | undefined,
  ): string {
    const command = (action: string, name: string, label: TextKey, disabled = false) =>
      `<button type="button" role="menuitem" data-context="${action}" ${disabled ? 'disabled' : ''}>${icon(name)}<span>${t(label)}</span></button>`;
    const readonly = item?.archived || (task && archive.has(task.id));
    return item?.preview
      ? command('series', 'repeat', 'editSeries')
      : readonly
        ? command('edit', 'archive', 'task') +
          command('native', 'external-link', 'openNative')
        : command('edit', 'pencil', 'editTask') +
          command(
            'complete',
            task?.isDone ? 'circle' : 'circle-check',
            task?.isDone ? 'reopen' : 'markDone',
          ) +
          (!task?.isDone
            ? command(
                'track',
                trackedId === task?.id ? 'square' : 'play',
                trackedId === task?.id ? 'stopTracking' : 'startTracking',
              )
            : '') +
          '<div class="menu-separator" role="separator"></div>' +
          command('project', 'folder-input', 'moveProject', !!task?.parentId) +
          command('tags', 'tags', 'editTags') +
          command('time', 'calendar-days', 'editTime') +
          command('unschedule', 'calendar-off', 'unschedule') +
          command('native', 'external-link', 'openNative') +
          '<div class="menu-separator" role="separator"></div>' +
          command('delete', 'trash-2', 'delete');
  }

  function openTaskActions(focus: HTMLElement): void {
    const task = selectedTask;
    if (!task) return;
    contextItem = items.find((item) => item.taskId === task.id);
    contextTaskId = task.id;
    contextBase = editorBase;
    contextFocus = focus;
    openChoices(
      'task-actions',
      task.title,
      `<div role="menu">${contextCommands(task, contextItem)}</div>`,
    );
  }

  function openContextMenu(
    task: Task | undefined,
    item: CalendarItem | undefined,
    x: number,
    y: number,
    focus: HTMLElement,
  ): void {
    if (busy || document.querySelector('dialog[open]')) return;
    contextItem = item;
    contextTaskId = task?.id;
    contextBase = task ? taskSignature(task) : '';
    contextFocus = focus;
    const menu = element('task-context-menu');
    menu.innerHTML =
      `<div class="menu-title">${esc(item?.title || task?.title || '')}</div>` +
      contextCommands(task, item);
    menu.hidden = false;
    hydrateIcons();
    const box = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(x, innerWidth - box.width - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(y, innerHeight - box.height - 8))}px`;
    menu
      .querySelector<HTMLButtonElement>('button:not(:disabled)')
      ?.focus({ preventScroll: true });
  }

  async function performTaskAction(
    task: Task,
    action: string,
    base: string,
  ): Promise<void> {
    if (action === 'native') {
      await host.selectTask(task.id);
      selectedNativeTask = task.id;
      element<HTMLDialogElement>('task-dialog').close();
      return;
    }
    if (archive.has(task.id)) return;
    const current = await ensureCurrent(task, base);
    if (action === 'complete') {
      if (!task.isDone) await captureVisible(task);
      await host.updateTask(task.id, { isDone: !task.isDone });
    }
    if (action === 'delete') {
      if (!(await confirm(t('deleteConfirm')))) return;
      // Confirmation can remain open while a remote task update arrives.
      await ensureCurrent(task, base);
      await host.deleteTask(task.id);
      await store.write(task.id, null);
    }
    if (action === 'unschedule') {
      await host.updateTask(task.id, { dueDay: null, dueWithTime: null });
      await store.write(task.id, null);
      if (typeof current.remindAt === 'number') toast(t('unscheduledReminderStays'));
    }
    if (action === 'track') {
      if (trackedId === task.id) {
        if (typeof host.stopTracking !== 'function')
          throw new Error(t('catalogUnavailable'));
        await host.stopTracking();
        trackedId = null;
      } else {
        if (typeof host.startTracking !== 'function')
          throw new Error(t('catalogUnavailable'));
        await host.startTracking(task.id);
        trackedId = task.id;
      }
    }
    element<HTMLDialogElement>('task-dialog').close();
  }

  root.addEventListener('submit', (event) => {
    event.preventDefault();
    const form = event.target as HTMLFormElement;
    void run(async () => {
      if (form.id === 'task-form') await saveTask(form);
      if (form.id === 'series-form') await saveSeries(form);
      if (form.id === 'settings-form') {
        const data = new FormData(form);
        const next = { ...store.settings };
        for (const key of [
          'weekends',
          'weekStart',
          'snapMinutes',
          'fallbackMinutes',
          'showCompleted',
          'showPreviews',
          'overlap',
          'theme',
          'density',
          'gridMinutes',
          'gridWidth',
          'gridStyle',
        ] as const) {
          const value =
            typeof next[key] === 'boolean'
              ? data.has(key)
              : typeof next[key] === 'number'
                ? Number(data.get(key))
                : String(data.get(key) || '');
          Object.assign(next, { [key]: value });
        }
        next.gridColor = data.has('useGridColor') ? String(data.get('gridColor')) : '';
        next.followHostLanguage = data.get('language') === 'system';
        next.language = next.followHostLanguage
          ? nativeLanguage
          : data.get('language') === 'en'
            ? 'en'
            : 'zh';
        await store.saveSettings(next);
        if (!next.followHostLanguage)
          await host.persistDataSynced(JSON.stringify(next.language), 'setting:language');
        element<HTMLDialogElement>('settings-dialog').close();
        toast(t('saved'));
      }
    });
  });

  root.addEventListener('input', (event) => {
    if ((event.target as HTMLElement).id === 'search') {
      query = (event.target as HTMLInputElement).value;
      queueRefresh();
    }
    const input = event.target as HTMLInputElement;
    if (input.id === 'project-search') {
      projectQuery = input.value;
      renderProjects();
    }
    if (input.id === 'tag-search') {
      tagQuery = input.value;
      renderProjects();
    }
    if (input.name === 'pickerSearch') renderProjectPicker();
  });

  root.addEventListener('change', (event) => {
    const input = event.target as HTMLInputElement;
    if (input.id === 'show-completed' || input.id === 'show-previews') {
      void run(() =>
        store.saveSettings({
          ...store.settings,
          [input.id === 'show-completed' ? 'showCompleted' : 'showPreviews']:
            input.checked,
        }),
      );
    }
    if (input.name === 'quickSetting')
      element('series-form').querySelector<HTMLElement>('.custom-series')!.hidden =
        input.value !== 'CUSTOM';
    if (input.name === 'useGridColor')
      element('settings-form').querySelector<HTMLElement>('[name=gridColor]')!.hidden =
        !input.checked;
  });

  root.addEventListener('click', (event) => {
    const target = (event.target as HTMLElement).closest<HTMLElement>(
      '[data-action],[data-view],[data-project],[data-tag],[data-task],[data-day],[data-strip-day],[data-branch],[data-context],[data-choose-project],[data-open-item]',
    );
    if (!target) return;
    if (target.dataset.context) {
      const action = target.dataset.context;
      const item = contextItem;
      const task = tasks.find((entry) => entry.id === contextTaskId);
      const base = contextBase;
      closeContextMenu();
      element<HTMLDialogElement>('task-actions-dialog').close();
      if (action === 'series' && item?.repeatId)
        openSeries(snapshot.taskRepeatCfgs[item.repeatId]);
      else if (task && ['edit', 'project', 'tags', 'time'].includes(action)) {
        if (
          !element<HTMLDialogElement>('task-dialog').open ||
          selectedTask?.id !== task.id
        )
          openTask(task, undefined, undefined, item);
        if (action === 'project') {
          const panel = element('task-form').querySelector<HTMLElement>('.picker-panel')!;
          panel.hidden = false;
          element('task-form')
            .querySelector('.picker-toggle')!
            .setAttribute('aria-expanded', 'true');
        }
        setTimeout(
          () =>
            element('task-form')
              .querySelector<HTMLElement>(
                action === 'project'
                  ? '[name=pickerSearch]'
                  : action === 'tags'
                    ? '.tag-choice input'
                    : action === 'time'
                      ? '[name=date]'
                      : '[name=title]',
              )
              ?.focus(),
          1,
        );
      } else if (task) void run(() => performTaskAction(task, action, base));
      return;
    }
    closeContextMenu();
    if (target.dataset.openItem) {
      const item = itemsById.get(target.dataset.openItem);
      if (!item) return;
      element<HTMLDialogElement>('day-dialog').close();
      if (item.preview) openSeries(snapshot.taskRepeatCfgs[item.repeatId!]);
      else openTask(resolveItemTask(item), undefined, undefined, item);
      return;
    }
    if (target.dataset.chooseProject !== undefined) {
      selectProject(target.dataset.chooseProject);
      element('task-form').querySelector<HTMLElement>('.picker-toggle')!.focus();
      return;
    }
    if (target.dataset.tag !== undefined) {
      tagFilter = target.dataset.tag;
      closeSidebar();
      void refresh();
      return;
    }
    if (target.dataset.view) {
      const type = VIEW_TYPES[target.dataset.view as keyof typeof VIEW_TYPES];
      if (type) {
        element<HTMLDialogElement>('view-dialog').close();
        calendar.changeView(type);
      }
      return;
    }
    if (target.dataset.day) {
      miniMonth = undefined;
      closeSidebar();
      calendar.gotoDate(target.dataset.day);
      return;
    }
    if (target.dataset.stripDay) {
      miniMonth = undefined;
      calendar.gotoDate(target.dataset.stripDay);
      return;
    }
    if (target.dataset.project !== undefined) {
      projectFilter = target.dataset.project;
      closeSidebar();
      void refresh();
      return;
    }
    if (target.dataset.task) {
      openTask(tasksById.get(target.dataset.task));
      return;
    }
    if (target.dataset.branch !== undefined && selectedTask) {
      const task = selectedTask;
      const branch = store.resolved().get(task.id)?.alternatives[
        Number(target.dataset.branch)
      ];
      if (!branch) return;
      void run(async () => {
        await ensureCurrent(task);
        await store.load();
        if (
          branch.placement &&
          !placementMatches(
            task,
            branch.placement,
            new Map(tasks.map((entry) => [entry.id, entry])),
          )
        )
          throw new Error(t('dragConflict'));
        await store.write(task.id, branch.placement);
        element<HTMLDialogElement>('task-dialog').close();
        toast(t('saved'));
      });
      return;
    }
    const action = target.dataset.action;
    if (action === 'close-sidebar') {
      closeSidebar();
      root
        .querySelector<HTMLElement>(
          compactLayout() ? '[data-action=sidebar-mobile]' : '[data-action=sidebar]',
        )!
        .focus({ preventScroll: true });
      return;
    }
    if (action === 'cancel-task') {
      element<HTMLDialogElement>('task-dialog').close();
      return;
    }
    if (action?.startsWith('close-')) {
      element<HTMLDialogElement>(`${action.slice(6)}-dialog`).close();
      return;
    }
    if (action === 'views') openViews();
    if (action === 'tools') openTools();
    if (action === 'task-actions') openTaskActions(target);
    if (target.closest('#tools-dialog'))
      element<HTMLDialogElement>('tools-dialog').close();
    if (action === 'rest-toggle' && view !== 'dayGridMonth' && !arranging) {
      const rows = readGridRows();
      const scroller = element('calendar')
        .querySelector('.fc-timegrid-body')
        ?.closest<HTMLElement>('.fc-scroller');
      const minute = scroller
        ? gridMinute(scroller.scrollTop, rows, store.settings.gridMinutes)
        : 0;
      restExpanded = !restExpanded;
      saveRestExpanded(restExpanded);
      positionPending = false;
      lastOptionsSig = '';
      lastEventsSig = '';
      applySettings();
      // CSS-only row changes do not invalidate FullCalendar's cached slot coordinates.
      calendar.destroy();
      calendar.render();
      if (snapshot) syncCalendarView(true);
      const resizedScroller = element('calendar')
        .querySelector('.fc-timegrid-body')
        ?.closest<HTMLElement>('.fc-scroller');
      if (resizedScroller && minute <= 0) resizedScroller.scrollTop = 0;
      else calendar.scrollToTime({ minutes: minute });
      scheduleShapes();
    }
    if (action === 'open-day' || action === 'new-day') {
      const dialog = element<HTMLDialogElement>('day-dialog');
      const day = dialog.dataset.day!;
      dialog.close();
      if (action === 'open-day') calendar.changeView('timeGridDay', day);
      else openTask(undefined, parseDay(day));
    }
    if (action === 'all-tasks') {
      projectFilter = '';
      tagFilter = '';
      query = '';
      closeSidebar();
      element<HTMLInputElement>('search').value = '';
      void refresh();
    }
    if (action === 'toggle-project') {
      const panel = element('task-form').querySelector<HTMLElement>('.picker-panel')!;
      panel.hidden = !panel.hidden;
      target.setAttribute('aria-expanded', String(!panel.hidden));
      renderProjectPicker();
      if (!panel.hidden) panel.querySelector<HTMLInputElement>('input')!.focus();
    }
    if (action === 'today' || action === 'today-mobile') backToToday();
    if (action === 'prev' || action === 'prev-mobile') {
      miniMonth = undefined;
      calendar.prev();
    }
    if (action === 'next' || action === 'next-mobile') {
      miniMonth = undefined;
      calendar.next();
    }
    if (action === 'sidebar' || action === 'sidebar-mobile') {
      root.classList.toggle('sidebar-hidden');
      syncSidebar();
      if (compactLayout() && root.classList.contains('sidebar-hidden'))
        element('sidebar')
          .querySelector<HTMLElement>('[data-action=close-sidebar]')!
          .focus({ preventScroll: true });
      calendar.updateSize();
      scheduleShapes();
    }
    if (action === 'mini-prev' || action === 'mini-next') {
      const date = parseDay(miniMonth || focusDay);
      date.setDate(1);
      date.setMonth(date.getMonth() + (action === 'mini-next' ? 1 : -1));
      miniMonth = dayKey(date);
      renderMini();
    }
    if (action === 'refresh') void refresh(true);
    if (action === 'settings') openSettings();
    if (action === 'series')
      openSeries(
        selectedTask?.repeatCfgId
          ? snapshot.taskRepeatCfgs[selectedTask.repeatCfgId]
          : undefined,
      );
    if (action === 'reset' && demo)
      void run(async () => {
        await (host as HostAPI & { __reset: () => Promise<void> }).__reset();
        location.reload();
      });
    if (
      selectedTask &&
      ['complete', 'delete', 'native', 'track', 'unschedule'].includes(action || '')
    ) {
      const task = selectedTask;
      void run(() => performTaskAction(task, action!, editorBase));
    }
  });

  root.addEventListener('contextmenu', (event) => {
    const node = (event.target as Element).closest<HTMLElement>(
      '[data-item-id],[data-task]',
    );
    if (!node || document.querySelector('dialog[open]')) return;
    event.preventDefault();
    if (touchScreen.matches) return;
    const item = node.dataset.itemId ? itemsById.get(node.dataset.itemId) : undefined;
    const task =
      resolveItemTask(item) ||
      (node.dataset.task ? tasksById.get(node.dataset.task) : undefined);
    openContextMenu(task, item, event.clientX, event.clientY, node);
  });

  document.addEventListener('pointerdown', (event) => {
    pointerX = event.clientX;
    const resizer = (event.target as Element).closest('.fc-event-resizer');
    resizeEdge = resizer?.classList.contains('fc-event-resizer-start') ? 'start' : 'end';
    if (!(event.target as Element).closest('#task-context-menu')) closeContextMenu();
    if (!(event.target as Element).closest('.project-field')) {
      const panel = document.querySelector<HTMLElement>('.picker-panel');
      if (panel) panel.hidden = true;
      document.querySelector('.picker-toggle')?.setAttribute('aria-expanded', 'false');
    }
  });
  document.addEventListener('pointermove', (event) => {
    if (resizeGesture) resizeGesture.x = event.clientX;
  });
  for (const event of ['pointerup', 'mouseup', 'touchend', 'pointercancel'])
    document.addEventListener(event, endExternalGesture, { passive: true });
  window.addEventListener('blur', () => closeContextMenu());

  const tooltip = element<HTMLElement>('control-tooltip');
  let tooltipOwner: HTMLElement | null = null;
  function hideTooltip(): void {
    if (tooltip.matches(':popover-open')) tooltip.hidePopover();
    tooltipOwner?.removeAttribute('aria-describedby');
    tooltipOwner = null;
  }
  function showTooltip(node: HTMLElement): void {
    hideTooltip();
    if (!node.dataset.tooltip) return;
    tooltipOwner = node;
    tooltip.textContent = node.dataset.tooltip;
    tooltip.showPopover();
    const button = node.getBoundingClientRect();
    const box = tooltip.getBoundingClientRect();
    const above = button.top - box.height - 7;
    tooltip.style.top = `${Math.max(6, Math.min(above >= 6 ? above : button.bottom + 7, innerHeight - box.height - 6))}px`;
    tooltip.style.left = `${Math.max(6, Math.min(button.left + button.width / 2 - box.width / 2, innerWidth - box.width - 6))}px`;
    node.setAttribute('aria-describedby', 'control-tooltip');
  }
  root.addEventListener('mouseover', (event) => {
    const node = (event.target as Element).closest<HTMLElement>('[data-tooltip]');
    if (node && node !== tooltipOwner) showTooltip(node);
  });
  root.addEventListener('mouseout', (event) => {
    if (tooltipOwner && !tooltipOwner.contains(event.relatedTarget as Node | null))
      hideTooltip();
  });
  root.addEventListener('focusin', (event) => {
    const node = (event.target as Element).closest<HTMLElement>('[data-tooltip]');
    if (node) showTooltip(node);
  });
  root.addEventListener('focusout', hideTooltip);
  root.addEventListener('click', hideTooltip);
  document.addEventListener('scroll', hideTooltip, true);

  document.addEventListener('keydown', (event) => {
    const target = event.target as HTMLElement;
    if (compactLayout() && root.classList.contains('sidebar-hidden')) {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeSidebar();
        root
          .querySelector<HTMLElement>('[data-action=sidebar]')!
          .focus({ preventScroll: true });
        return;
      }
      if (event.key === 'Tab') {
        const controls = [
          ...element('sidebar').querySelectorAll<HTMLElement>(
            'button:not(:disabled), input, [tabindex="0"]',
          ),
        ].filter((node) => node.getClientRects().length > 0);
        const index = controls.indexOf(document.activeElement as HTMLElement);
        if (event.shiftKey && index <= 0) {
          event.preventDefault();
          controls.at(-1)?.focus();
        } else if (!event.shiftKey && index === controls.length - 1) {
          event.preventDefault();
          controls[0]?.focus();
        }
        return;
      }
    }
    if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      const node = target.closest<HTMLElement>('[data-item-id],[data-task]');
      if (node) {
        event.preventDefault();
        const box = node.getBoundingClientRect();
        const item = items.find((entry) => entry.id === node.dataset.itemId);
        openContextMenu(
          item?.task || tasks.find((entry) => entry.id === node.dataset.task),
          item,
          box.left + 12,
          box.top + 12,
          node,
        );
        return;
      }
    }
    const menu = element('task-context-menu');
    if (!menu.hidden) {
      if (event.key === 'Escape' || event.key === 'Tab') {
        if (event.key === 'Escape') event.preventDefault();
        closeContextMenu(true);
        return;
      }
      const buttons = [
        ...menu.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'),
      ];
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const next =
        event.key === 'ArrowDown'
          ? (index + 1) % buttons.length
          : event.key === 'ArrowUp'
            ? (index - 1 + buttons.length) % buttons.length
            : event.key === 'Home'
              ? 0
              : event.key === 'End'
                ? buttons.length - 1
                : -1;
      if (next >= 0) {
        event.preventDefault();
        buttons[next]?.focus();
        return;
      }
      if (event.key !== 'Enter' && event.key !== ' ') return;
    }
    const picker = document.querySelector<HTMLElement>('.picker-panel:not([hidden])');
    if (picker && target.closest('.project-field')) {
      if (event.key === 'Escape') {
        event.preventDefault();
        picker.hidden = true;
        const toggle = document.querySelector<HTMLElement>('.picker-toggle')!;
        toggle.setAttribute('aria-expanded', 'false');
        toggle.focus();
        return;
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const choices = [...picker.querySelectorAll<HTMLButtonElement>('[role=option]')];
        const index = choices.indexOf(document.activeElement as HTMLButtonElement);
        const next =
          event.key === 'ArrowDown'
            ? (index + 1) % choices.length
            : (index - 1 + choices.length) % choices.length;
        choices[next]?.focus();
        return;
      }
    }
    if (
      event.key === 'Enter' &&
      (event.target as HTMLElement).matches('.fc-event,.tray-task')
    ) {
      (event.target as HTMLElement).click();
      return;
    }
    if (
      event.target instanceof HTMLInputElement ||
      event.target instanceof HTMLTextAreaElement ||
      event.target instanceof HTMLSelectElement ||
      document.querySelector('dialog[open]')
    )
      return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 't') backToToday();
    if (event.key === 'n') openTask(undefined, parseDay(focusDay));
    if (event.key === '1') calendar.changeView('timeGridDay');
    if (event.key === '2') calendar.changeView('timeGridWeek');
    if (event.key === '3') calendar.changeView('dayGridMonth');
    if (event.key === 'ArrowLeft') calendar.prev();
    if (event.key === 'ArrowRight') calendar.next();
  });

  async function init(): Promise<void> {
    calendar.render();
    started = true;
    await refresh();
    for (const hook of [host.Hooks.DATA_CHANGED, host.Hooks.DAY_CHANGE])
      host.registerHook(hook, () => queueRefresh(false));
    host.registerHook(host.Hooks.PERSISTED_DATA_CHANGED, () => queueRefresh(true));
    host.registerHook(host.Hooks.LANGUAGE_CHANGE, (payload) => {
      nativeLanguage = hostLanguage(payload.newLanguage || payload.code);
      queueRefresh(false);
    });
    host.registerHook(host.Hooks.PROJECT_LIST_UPDATE, () => queueRefresh(false));
    host.registerHook(host.Hooks.CURRENT_TASK_CHANGE, ({ current }) => {
      trackedId = current?.id || null;
    });
    const weekScroller = element('mobile-week-scroller');
    weekScroller.addEventListener(
      'scroll',
      () => {
        if (stripSyncing || element('mobile-date-strip').hidden) return;
        const width = weekScroller.clientWidth;
        if (width <= 0) return;
        const pages = [
          ...weekScroller.querySelectorAll<HTMLElement>('.mobile-week-page'),
        ];
        const index = Math.max(
          0,
          Math.min(pages.length - 1, Math.round(weekScroller.scrollLeft / width)),
        );
        const pageWeek = pages[index]?.dataset.weekStart;
        if (!pageWeek) return;
        const offset = (parseDay(focusDay).getDay() - store.settings.weekStart + 7) % 7;
        element('mobile-month-title').textContent = mobileMonthText(
          addDays(pageWeek, offset),
        );
        clearTimeout(stripScrollTimer);
        stripScrollTimer = setTimeout(() => {
          if (stripSyncing || element('mobile-date-strip').hidden) return;
          const settledWidth = weekScroller.clientWidth;
          if (settledWidth <= 0) return;
          const settledIndex = Math.max(
            0,
            Math.min(
              pages.length - 1,
              Math.round(weekScroller.scrollLeft / settledWidth),
            ),
          );
          const settledWeek = pages[settledIndex]?.dataset.weekStart;
          if (
            !settledWeek ||
            settledWeek === startOfWeek(focusDay, store.settings.weekStart)
          )
            return;
          const currentOffset =
            (parseDay(focusDay).getDay() - store.settings.weekStart + 7) % 7;
          miniMonth = undefined;
          calendar.gotoDate(parseDay(addDays(settledWeek, currentOffset)));
        }, 120);
      },
      { passive: true },
    );
    const observer = new ResizeObserver(() => {
      calendar.updateSize();
      snapStripToFocus(false);
      positionStripPill(true);
      scheduleShapes();
    });
    observer.observe(element('calendar'));
    observer.observe(weekScroller);
    const layoutChanged = () => {
      syncSidebar();
      applySettings();
      scheduleShapes();
    };
    narrowScreen.addEventListener('change', layoutChanged);
    touchScreen.addEventListener('change', layoutChanged);
    function resizeVisibleArea(): void {
      document.documentElement.style.setProperty(
        '--cw-visible-height',
        `${window.visualViewport?.height || innerHeight}px`,
      );
    }
    resizeVisibleArea();
    window.visualViewport?.addEventListener('resize', resizeVisibleArea);
    for (const id of DIALOG_STACK)
      element<HTMLDialogElement>(id).addEventListener(
        'close',
        scheduleOverlayHistoryCleanup,
      );
    window.addEventListener('popstate', () => {
      if (ignoringPopstate) {
        ignoringPopstate = false;
        clearTimeout(ignoringPopstateTimer);
        return;
      }
      if (!hasOpenOverlay()) {
        overlayHistoryActive = false;
        return;
      }
      overlayHistoryActive = false;
      const topId = DIALOG_STACK.find((id) => element<HTMLDialogElement>(id).open);
      if (topId) element<HTMLDialogElement>(topId).close();
      else if (compactLayout() && root.classList.contains('sidebar-hidden'))
        closeSidebar();
      if (hasOpenOverlay()) ensureOverlayHistory();
    });
    const calendarEl = element('calendar');
    let swipeAnimTimer: ReturnType<typeof setTimeout> | undefined;
    const clearHarnessTransform = () => {
      const harness = calendarEl.querySelector<HTMLElement>('.fc-view-harness');
      if (!harness) return;
      harness.style.transition = '';
      harness.style.transform = '';
      harness.style.opacity = '';
    };
    const animateSwipe = (direction: 'next' | 'prev') => {
      const harness = calendarEl.querySelector<HTMLElement>('.fc-view-harness');
      if (!harness) return;
      clearTimeout(swipeAnimTimer);
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
        clearHarnessTransform();
        return;
      }
      const startOffset = direction === 'next' ? '28%' : '-28%';
      harness.style.transition = 'none';
      harness.style.transform = `translate3d(${startOffset}, 0, 0)`;
      harness.style.opacity = '0.55';
      void harness.offsetWidth;
      harness.style.transition =
        'transform 220ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease-out';
      harness.style.transform = 'translate3d(0, 0, 0)';
      harness.style.opacity = '1';
      swipeAnimTimer = setTimeout(clearHarnessTransform, 250);
    };
    const resetSwipeDrag = (animate: boolean) => {
      const harness = calendarEl.querySelector<HTMLElement>('.fc-view-harness');
      if (!harness || !harness.style.transform) return;
      clearTimeout(swipeAnimTimer);
      if (!animate || matchMedia('(prefers-reduced-motion: reduce)').matches) {
        clearHarnessTransform();
        return;
      }
      harness.style.transition = 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1)';
      harness.style.transform = 'translate3d(0, 0, 0)';
      swipeAnimTimer = setTimeout(clearHarnessTransform, 200);
    };
    let calendarSwipe:
      | {
          x: number;
          y: number;
          lastX: number;
          lastY: number;
          time: number;
          scroller: HTMLElement | null;
          scrollTop: number;
          dragging: boolean;
          cancelled: boolean;
        }
      | undefined;
    const cancelTouchSelect = () => {
      if (!touchSelectGesture) return;
      clearTimeout(touchSelectGesture.timer);
      touchSelectGesture.cancelled = true;
    };
    calendarEl.addEventListener(
      'touchstart',
      (event) => {
        if (event.touches.length !== 1) {
          cancelTouchSelect();
          if (calendarSwipe) {
            if (calendarSwipe.dragging) resetSwipeDrag(true);
            calendarSwipe.cancelled = true;
          }
          return;
        }
        const target = event.target as Element | null;
        const touch = event.touches[0];
        if (
          compactLayout() &&
          !busy &&
          !arranging &&
          !externalGesture &&
          !hasOpenOverlay() &&
          touch.clientX >= 28 &&
          touch.clientX <= innerWidth - 28 &&
          !target?.closest('.fc-event-resizer')
        ) {
          clearTimeout(swipeAnimTimer);
          clearHarnessTransform();
          const scroller =
            target?.closest<HTMLElement>('.fc-scroller') ||
            calendarEl.querySelector<HTMLElement>('.fc-scroller');
          calendarSwipe = {
            x: touch.clientX,
            y: touch.clientY,
            lastX: touch.clientX,
            lastY: touch.clientY,
            time: performance.now(),
            scroller,
            scrollTop: scroller?.scrollTop ?? 0,
            dragging: false,
            cancelled: false,
          };
        } else {
          calendarSwipe = undefined;
        }
        if (target?.closest('.fc-event')) {
          if (touchSelectGesture) clearTimeout(touchSelectGesture.timer);
          touchSelectGesture = undefined;
          return;
        }
        if (touchSelectGesture) clearTimeout(touchSelectGesture.timer);
        const gesture = {
          x: touch.clientX,
          y: touch.clientY,
          cancelled: false,
          armed: false,
          timer: setTimeout(() => {
            if (!gesture.cancelled) gesture.armed = true;
          }, 380),
        };
        touchSelectGesture = gesture;
      },
      { capture: true, passive: true },
    );
    document.addEventListener(
      'touchmove',
      (event) => {
        if (calendarSwipe && !calendarSwipe.cancelled) {
          if (
            event.touches.length !== 1 ||
            arranging ||
            externalGesture ||
            touchSelectGesture?.armed ||
            hasOpenOverlay()
          ) {
            if (calendarSwipe.dragging) resetSwipeDrag(true);
            calendarSwipe.cancelled = true;
          } else {
            const touch = event.touches[0];
            calendarSwipe.lastX = touch.clientX;
            calendarSwipe.lastY = touch.clientY;
            const dx = touch.clientX - calendarSwipe.x;
            const dy = touch.clientY - calendarSwipe.y;
            if (
              calendarSwipe.scroller &&
              Math.abs(calendarSwipe.scroller.scrollTop - calendarSwipe.scrollTop) > 15
            ) {
              if (calendarSwipe.dragging) resetSwipeDrag(true);
              calendarSwipe.cancelled = true;
            } else if (!calendarSwipe.dragging) {
              if (Math.abs(dy) > 14 && Math.abs(dy) >= Math.abs(dx)) {
                calendarSwipe.cancelled = true;
              } else if (Math.abs(dx) > 14 && Math.abs(dx) > Math.abs(dy) * 1.4) {
                calendarSwipe.dragging = true;
              }
            }
            if (calendarSwipe.dragging && !calendarSwipe.cancelled) {
              const harness = calendarEl.querySelector<HTMLElement>('.fc-view-harness');
              if (harness && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
                const damped = Math.max(-120, Math.min(120, dx * 0.42));
                harness.style.transition = 'none';
                harness.style.transform = `translate3d(${damped}px, 0, 0)`;
              }
            }
          }
        }
        if (!touchSelectGesture || touchSelectGesture.armed) return;
        if (event.touches.length !== 1) {
          cancelTouchSelect();
          return;
        }
        const touch = event.touches[0];
        if (
          Math.hypot(
            touch.clientX - touchSelectGesture.x,
            touch.clientY - touchSelectGesture.y,
          ) > 10
        )
          cancelTouchSelect();
      },
      { capture: true, passive: true },
    );
    calendarEl.addEventListener(
      'scroll',
      () => {
        if (touchSelectGesture && !touchSelectGesture.armed) cancelTouchSelect();
        if (
          calendarSwipe &&
          calendarSwipe.scroller &&
          Math.abs(calendarSwipe.scroller.scrollTop - calendarSwipe.scrollTop) > 15
        ) {
          if (calendarSwipe.dragging) resetSwipeDrag(true);
          calendarSwipe.cancelled = true;
        }
      },
      { capture: true, passive: true },
    );
    for (const eventName of ['touchend', 'touchcancel'])
      document.addEventListener(
        eventName,
        () => {
          const swipe = calendarSwipe;
          calendarSwipe = undefined;
          let navigated = false;
          if (
            eventName === 'touchend' &&
            swipe &&
            !swipe.cancelled &&
            !busy &&
            !arranging &&
            !externalGesture &&
            !touchSelectGesture?.armed &&
            !hasOpenOverlay()
          ) {
            const dx = swipe.lastX - swipe.x;
            const dy = swipe.lastY - swipe.y;
            const elapsed = performance.now() - swipe.time;
            const scrolled = swipe.scroller
              ? Math.abs(swipe.scroller.scrollTop - swipe.scrollTop) > 15
              : false;
            if (
              !scrolled &&
              elapsed < 700 &&
              Math.abs(dx) >= 56 &&
              Math.abs(dx) > Math.abs(dy) * 1.5
            ) {
              navigated = true;
              miniMonth = undefined;
              if (dx < 0) {
                calendar.next();
                animateSwipe('next');
              } else {
                calendar.prev();
                animateSwipe('prev');
              }
            }
          }
          if (!navigated && swipe?.dragging) resetSwipeDrag(true);
          const gesture = touchSelectGesture;
          if (gesture) clearTimeout(gesture.timer);
          setTimeout(() => {
            if (touchSelectGesture === gesture) touchSelectGesture = undefined;
          }, 0);
        },
        { passive: true },
      );
    for (const id of ['view', 'tools', 'task-actions', 'day']) {
      const dialog = element<HTMLDialogElement>(`${id}-dialog`);
      dialog.addEventListener('click', (event) => {
        if (event.target !== dialog) return;
        const box = dialog.getBoundingClientRect();
        if (
          event.clientX < box.left ||
          event.clientX > box.right ||
          event.clientY < box.top ||
          event.clientY > box.bottom
        )
          dialog.close();
      });
    }
    for (const event of ['wheel', 'touchmove'])
      element('calendar').addEventListener(
        event,
        () => {
          positionPending = false;
          cancelAnimationFrame(positionFrame);
        },
        { passive: true },
      );
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () =>
      applySettings(),
    );
    if (demo) {
      window.__calendarDebug = {
        items: () => items,
        getTask: async (id) => (await host.getTasks()).find((task) => task.id === id),
        layouts: () => store.allBranches(),
        injectBranch: (
          host as HostAPI & {
            __injectBranch: (
              branch: Parameters<
                NonNullable<NonNullable<Window['__calendarDebug']>['injectBranch']>
              >[0],
            ) => Promise<void>;
          }
        ).__injectBranch,
        reset: (host as HostAPI & { __reset: () => Promise<void> }).__reset,
        snapshot: () => host.getAppState(),
        updateConfig: (
          host as HostAPI & {
            __updateConfig: (config: Record<string, unknown>) => Promise<void>;
          }
        ).__updateConfig,
        selectedTask: () => selectedNativeTask,
        mutateTask: (id, updates) => host.updateTask(id, updates),
        addTask: (input) => host.addTask(input),
        syncReads: (host as HostAPI & { __syncReads: () => number }).__syncReads,
      };
    }
  }

  await init();
}
void main().catch((error: unknown) => {
  root.textContent = `Calendar Workspace: ${error instanceof Error ? error.message : String(error)}`;
});
