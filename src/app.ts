import { Calendar, type EventInput, type EventApi } from '@fullcalendar/core';
import zhLocale from '@fullcalendar/core/locales/zh-cn';
import dayGrid from '@fullcalendar/daygrid';
import timeGrid from '@fullcalendar/timegrid';
import interaction from '@fullcalendar/interaction';
import { createDemoAPI } from './demo';
import {
  atTime,
  clockTime,
  dayKey,
  MINUTE,
  parseDay,
  daysBetween,
  minuteOfDay,
} from './core/dates';
import { buildSchedule, displayDuration, recurrencePreviews } from './core/engine';
import {
  endClock,
  magneticDrop,
  magneticSelection,
  shiftedReminder,
  timeRange,
} from './core/event-times';
import {
  INBOX_ID,
  TODAY_ID,
  readHostSchedule,
  withHostSchedule,
} from './core/host-settings';
import { text, weekdayLabels, hostLanguage, type TextKey } from './core/i18n';
import { SettingsStore } from './core/storage';
import {
  compressedMinutes,
  gridMinute,
  gridTop,
  readRestExpanded,
  REST_HEIGHT_RATIO,
  saveRestExpanded,
  transitionLabelMinutes,
} from './core/time-grid';
import { readViewMode, saveViewMode, VIEW_TYPES } from './core/view-state';
import {
  element,
  escapeHTML as esc,
  hydrateIcons,
  icon,
  iconButton,
  validColor,
} from './ui/dom';
import { createDialogsController } from './ui/dialogs';
import { createMobileController } from './ui/mobile';
import { createShapesController } from './ui/shapes';
import { createSidebarController } from './ui/sidebar';
import type { AppSnapshot, CalendarItem, HostAPI, Project, Tag, Task } from './types';
import './styles/base.css';
import './styles/dialogs.css';
import './styles/mobile.css';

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
  const store = new SettingsStore(host);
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
  let busy = false;
  let started = false;
  let refreshing = false;
  let refreshAgain = false;
  let layoutsDirty = false;
  let arranging = false;
  let externalGesture = false;
  let trackedId: string | null = null;
  let navigationKey = '';
  let positionPending = true;
  let positionFrame = 0;
  let refreshTimer: ReturnType<typeof setTimeout>;
  let toastTimer: ReturnType<typeof setTimeout>;
  let dragBase = '';
  let draggingItem: CalendarItem | undefined;
  let droppedToTray = false;
  let selectedNativeTask: string | null = null;
  let lastOptionsSig = '';
  let lastEventsSig = '';

  const t = (key: TextKey) => text(store.settings, key);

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
    const detail = error instanceof Error ? error.message : String(error);
    toast(`${t('error')}: ${detail}`, true);
    host.log?.err('Calendar Workspace error', { detail });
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
        <div class="drawer-header mobile-only"><strong data-i18n="calendar">${t('calendar')}</strong>${iconButton('close-sidebar', 'x', t('close'))}</div>
        <section class="mini-section">
          <div class="mini-header">
            <button type="button" class="section-toggle" data-action="toggle-mini" aria-expanded="true">${icon('chevron-down')}<strong id="mini-title"></strong></button>
            <div class="mini-nav">${iconButton('mini-prev', 'chevron-left', t('previous'))}${iconButton('mini-next', 'chevron-right', t('next'))}</div>
          </div>
          <div id="mini-calendar" class="mini-calendar"></div>
        </section>
        <div class="sidebar-tabs" role="tablist">
          <button type="button" role="tab" class="sidebar-tab active" data-sidebar-tab="tray" aria-selected="true"><span data-i18n="unplanned">${t('unplanned')}</span><span id="tray-count" class="tab-badge"></span></button>
          <button type="button" role="tab" class="sidebar-tab" data-sidebar-tab="filters" aria-selected="false"><span data-i18n="filters">${t('filters')}</span><span id="filter-dot" class="filter-dot" hidden></span></button>
        </div>
        <div id="sidebar-pane-tray" class="sidebar-pane task-pool" role="tabpanel">
          <label class="search">${icon('search')}<input id="search" type="search" placeholder="${t('search')}" aria-label="${t('search')}" /></label>
          <div id="tray" class="tray"></div>
        </div>
        <div id="sidebar-pane-filters" class="sidebar-pane filter-pane" role="tabpanel" hidden>
          <nav id="primary-filters" class="primary-filters"></nav>
          <details class="catalog-group" open>
            <summary><span data-i18n="projects">${t('projects')}</span>${icon('chevron-down')}</summary>
            <label class="search">${icon('search')}<input id="project-search" type="search" placeholder="${t('searchProjects')}" aria-label="${t('searchProjects')}"/></label>
            <div id="project-list" class="catalog-list"></div>
          </details>
          <details class="catalog-group" open>
            <summary><span data-i18n="tags">${t('tags')}</span>${icon('chevron-down')}</summary>
            <label class="search">${icon('search')}<input id="tag-search" type="search" placeholder="${t('searchTags')}" aria-label="${t('searchTags')}"/></label>
            <div id="tag-list" class="catalog-list"></div>
          </details>
          <div class="sidebar-bottom"><label class="check-row"><input id="show-completed" type="checkbox" ${store.settings.showCompleted ? 'checked' : ''}/>${t('showCompleted')}</label><label class="check-row"><input id="show-previews" type="checkbox" ${store.settings.showPreviews ? 'checked' : ''}/>${t('showPreviews')}</label></div>
        </div>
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

  const shapes = createShapesController({
    getCalendar: () => calendar,
    getSettings: () => store.settings,
    getSnapshot: () => snapshot,
    getView: () => view,
    isArranging: () => arranging,
    getExtraLabels: () => extraLabels,
    t,
  });

  const mobile = createMobileController({
    root,
    getCalendar: () => calendar,
    getSettings: () => store.settings,
    getView: () => view,
    getFocusDay: () => focusDay,
    getToday: () => today,
    getTasks: () => tasks,
    matchTask,
    compactLayout,
    isStarted: () => started,
    isBusy: () => busy,
    isArranging: () => arranging,
    isExternalGesture: () => externalGesture,
    closeSidebar: () => sidebar.closeSidebar(),
    clearMiniMonth: () => sidebar.clearMiniMonth(),
  });

  const sidebar = createSidebarController({
    root,
    getSettings: () => store.settings,
    getProjects: () => projects,
    getTags: () => tags,
    getTray: () => tray,
    getProjectFilter: () => projectFilter,
    getTagFilter: () => tagFilter,
    getProjectQuery: () => projectQuery,
    getTagQuery: () => tagQuery,
    getQuery: () => query,
    getFocusDay: () => focusDay,
    getToday: () => today,
    compactLayout,
    matchTask,
    projectColor,
    projectName,
    t,
    ensureOverlayHistory: () => mobile.ensureOverlayHistory(),
    scheduleOverlayHistoryCleanup: () => mobile.scheduleOverlayHistoryCleanup(),
  });

  const dialogs = createDialogsController({
    host,
    store,
    demo,
    getSnapshot: () => snapshot,
    getTasks: () => tasks,
    getItems: () => items,
    getArchive: () => archive,
    getProjects: () => projects,
    getTags: () => tags,
    getProjectFilter: () => projectFilter,
    getTagFilter: () => tagFilter,
    getView: () => view,
    getToday: () => today,
    getRestExpanded: () => restExpanded,
    getTrackedId: () => trackedId,
    setTrackedId: (id) => {
      trackedId = id;
    },
    setSelectedNativeTask: (id) => {
      selectedNativeTask = id;
    },
    isBusy: () => busy,
    compactLayout,
    hasEstimate,
    matchTask,
    projectColor,
    projectName,
    taskSignature,
    t,
    toast,
    closeSidebar: () => sidebar.closeSidebar(),
    openModal: (dialog) => mobile.openModal(dialog),
  });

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
    selectAllow: () => mobile.allowTouchSelect(),
    select: (info) => {
      if (mobile.isTouchSelectCancelled()) {
        calendar.unselect();
        return;
      }
      if (compactLayout() && view === 'dayGridMonth') {
        calendar.unselect();
        dialogs.openDay(dayKey(info.start));
        return;
      }
      if (!info.allDay && info.end) {
        const day = dayKey(info.start);
        const peers = items.filter((entry) => !entry.allDay && entry.sourceDay === day);
        const snapped = magneticSelection(
          info.start.getTime(),
          info.end.getTime(),
          peers,
          store.settings.snapMinutes,
        );
        dialogs.openTask(undefined, new Date(snapped.start), new Date(snapped.end));
      } else {
        dialogs.openTask(undefined, info.start, undefined);
      }
      calendar.unselect();
    },
    dateClick: (info) => {
      if (compactLayout() && view === 'dayGridMonth') dialogs.openDay(info.dateStr);
    },
    moreLinkClick: (info) => {
      if (compactLayout()) {
        dialogs.openDay(dayKey(info.date));
        return;
      }
      return 'popover';
    },
    eventClick: (info) => {
      info.jsEvent.preventDefault();
      const item = resolveEventItem(info.event);
      if (!item) return;
      if (item.preview) dialogs.openSeries(snapshot.taskRepeatCfgs[item.repeatId!]);
      else dialogs.openTask(resolveItemTask(item));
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
        hasEstimate(item) || (info.isMirror && shapes.isResizingEvent(item.id));
      const grid = info.view.type !== 'dayGridMonth';
      const label = `<div class="event-label"><div class="event-topline"><span class="event-time">${timed ? `<span class="event-time-start">${clockTime(start)}</span>${grid && estimated ? `<span class="event-time-end"> - ${esc(endClock(start, end))}</span>` : ''}` : ''}</span><span class="event-state">${item.preview ? icon('repeat') : item.done ? icon('check') : ''}</span></div><div class="event-title">${esc(item.title)}</div></div>`;
      const footer =
        timed && grid && estimated && info.isEnd
          ? `<div class="event-end-time" aria-label="${esc(`${t('estimatedEnd')}: ${endClock(start, end)}`)}">${esc(endClock(start, end))}</div>`
          : '';
      shapes.scheduleShapes();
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
      shapes.scheduleShapes();
      hydrateIcons();
    },
    eventWillUnmount: () => shapes.scheduleShapes(),
    datesSet: (info) => {
      shapes.stopResizeHint();
      dialogs.closeContextMenu();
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
            shapes.applyShapes();
            applyPositionNow(true);
          });
        } else {
          shapes.applyShapes();
          applyPositionNow(true);
        }
      }
      if (started) void refresh();
      sidebar.renderMini();
    },
    eventAllow: (drop, event) => {
      const item = resolveEventItem(event);
      if (!item) {
        const task = tray.find((entry) => entry.id === event?.extendedProps.taskId);
        return !busy && !!task && !task.isDone && !archive.has(task.id);
      }
      const allowed = !busy && !!item && !item.preview && !item.archived;
      if (allowed && !drop.allDay)
        shapes.updateResizeHintBounds(item.id, drop.start.getTime(), drop.end.getTime());
      return allowed;
    },
    eventDragStart: (info) => {
      arranging = true;
      droppedToTray = false;
      draggingItem = resolveEventItem(info.event);
      const task = resolveItemTask(draggingItem);
      dragBase = task ? taskSignature(task) : '';
      shapes.clearShapes();
    },
    eventDragStop: (info) => {
      const dragged = draggingItem;
      const base = dragBase;
      draggingItem = undefined;
      element('sidebar-pane-tray').classList.remove('tray-drop-active');
      const clientX = info.jsEvent.clientX;
      const clientY = info.jsEvent.clientY;
      const overTray = isOverTray(clientX, clientY);
      const canDropToTray =
        overTray && !!dragged && !dragged.done && !dragged.archived && !dragged.preview;
      arranging = false;
      shapes.scheduleShapes();
      if (canDropToTray) {
        const task = resolveItemTask(dragged);
        if (task) {
          droppedToTray = true;
          void run(async () => {
            await dialogs.performTaskAction(task, 'unschedule', base);
            if (typeof task.remindAt !== 'number') toast(t('saved'));
          });
          return;
        }
      } else if (overTray) {
        droppedToTray = true;
      }
      if (refreshAgain) queueRefresh();
    },
    eventResizeStart: (info) => {
      arranging = true;
      const task = resolveItemTask(resolveEventItem(info.event));
      dragBase = task ? taskSignature(task) : '';
      shapes.clearShapes();
      if (!info.event.allDay && info.event.start && info.event.end) {
        shapes.startResizeHint({
          id: info.event.id,
          start: info.event.start.getTime(),
          end: info.event.end.getTime(),
          x: Number.isFinite(info.jsEvent.clientX)
            ? info.jsEvent.clientX
            : shapes.getPointerX(),
        });
      }
    },
    eventResizeStop: () => {
      shapes.stopResizeHint();
      arranging = false;
      shapes.scheduleShapes();
      if (refreshAgain) queueRefresh();
    },
    eventDrop: (info) => {
      if (droppedToTray) {
        droppedToTray = false;
        info.revert();
        return;
      }
      void run(async () => {
        await commitGesture(info.event, false, info.oldEvent.start, info.revert);
      });
    },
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
        let updates: Partial<Task>;
        if (info.event.allDay) {
          updates = { dueDay: dayKey(start), dueWithTime: null };
        } else {
          const day = dayKey(start);
          const peers = items.filter(
            (entry) =>
              !entry.allDay && entry.sourceDay === day && entry.taskId !== taskId,
          );
          const snapped = magneticDrop(
            start.getTime(),
            displayDuration(task, store.settings),
            peers,
            store.settings.snapMinutes,
          );
          updates = { dueWithTime: snapped, dueDay: null };
        }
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
    const rows = shapes.readGridRows();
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
    sidebar.clearMiniMonth();
    positionPending = true;
    calendar.today();
    schedulePosition();
  }

  function markViewButtons(): void {
    root.querySelectorAll<HTMLButtonElement>('[data-view]').forEach((button) => {
      const active = VIEW_TYPES[button.dataset.view as keyof typeof VIEW_TYPES] === view;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    });
    const mode =
      (Object.keys(VIEW_TYPES) as Array<keyof typeof VIEW_TYPES>).find(
        (key) => VIEW_TYPES[key] === view,
      ) || 'day';
    element('view-mode').textContent = t(mode);
  }

  function updateRangeTitle(): void {
    const title = element('range-title');
    title.title = calendar.view.title;
    title.textContent = calendar.view.title;
    const monthDay =
      view === 'dayGridMonth' ? dayKey(calendar.view.currentStart) : focusDay;
    const mobileTitle = element('mobile-month-title');
    mobileTitle.textContent = mobile.mobileMonthText(monthDay);
    mobileTitle.title = calendar.view.title;
    mobile.renderMobileDateStrip();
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

  function isOverTray(clientX: number, clientY: number): boolean {
    const pane = element('sidebar-pane-tray');
    if (pane.hidden || element('sidebar').getAttribute('aria-hidden') === 'true')
      return false;
    const rect = pane.getBoundingClientRect();
    return (
      rect.width > 0 &&
      rect.height > 0 &&
      clientX >= rect.left &&
      clientX <= rect.right &&
      clientY >= rect.top &&
      clientY <= rect.bottom
    );
  }

  function applySettings(): void {
    const s = store.settings;
    const hostDark = host.cfg?.theme === 'dark';
    document.documentElement.dataset.theme = (
      host.cfg ? hostDark : matchMedia('(prefers-color-scheme: dark)').matches
    )
      ? 'dark'
      : 'light';
    document.documentElement.dataset.density = s.density;
    document.documentElement.classList.toggle('no-rest-shading', !s.restShading);
    document.documentElement.lang = s.language === 'zh' ? 'zh-CN' : 'en';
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
      s.weekendRest,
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
              daysOfWeek: s.weekendRest ? [1, 2, 3, 4, 5] : [0, 1, 2, 3, 4, 5, 6],
              startTime: a,
              endTime: b,
            })),
        );
      });
    }
    localizeShell();
    updateRestControl();
    updateRangeTitle();
    sidebar.syncSidebar();
    element<HTMLInputElement>('show-completed').checked = s.showCompleted;
    element<HTMLInputElement>('show-previews').checked = s.showPreviews;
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
    return daysBetween(start, end)
      .filter(
        (day) => !store.settings.weekendRest || ![0, 6].includes(parseDay(day).getDay()),
      )
      .flatMap((day) =>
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

  function syncCalendarView(syncShapesNow = true): boolean {
    if (!snapshot) return false;
    const settings = withHostSchedule(store.settings, snapshot.globalConfig);
    const start = dayKey(calendar.view.activeStart);
    const end = dayKey(calendar.view.activeEnd);
    const schedule = buildSchedule(tasks, settings, start, end, archive);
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
              ...(item.archived ? ['archive-event'] : []),
            ],
            editable: !item.archived && !item.preview,
            startEditable: !item.archived && !item.preview,
            durationEditable: !item.archived && !item.preview,
          })),
          ...boundaries,
        ]);
      });
      if (syncShapesNow) shapes.applyShapes();
      else shapes.scheduleShapes();
    }
    return layoutChanged;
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
      syncCalendarView(false);
      if (scheduleChanged) positionPending = true;
      sidebar.renderProjects();
      sidebar.renderTray();
      sidebar.renderMini();
      mobile.renderMobileDateStrip();
      if (element<HTMLDialogElement>('day-dialog').open) dialogs.renderDay();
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

  function rebuildTimeGrid(): void {
    if (view === 'dayGridMonth') {
      lastOptionsSig = '';
      lastEventsSig = '';
      applySettings();
      if (snapshot) syncCalendarView(true);
      return;
    }
    const rows = shapes.readGridRows();
    const scroller = element('calendar')
      .querySelector('.fc-timegrid-body')
      ?.closest<HTMLElement>('.fc-scroller');
    const minute = scroller
      ? gridMinute(scroller.scrollTop, rows, store.settings.gridMinutes)
      : 0;
    positionPending = false;
    lastOptionsSig = '';
    lastEventsSig = '';
    applySettings();
    // CSS-only row height changes do not invalidate FullCalendar's cached slot coordinates.
    calendar.destroy();
    calendar.render();
    if (snapshot) syncCalendarView(true);
    const resizedScroller = element('calendar')
      .querySelector('.fc-timegrid-body')
      ?.closest<HTMLElement>('.fc-scroller');
    if (resizedScroller && minute <= 0) resizedScroller.scrollTop = 0;
    else calendar.scrollToTime({ minutes: minute });
    shapes.scheduleShapes();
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
        if (view === 'dayGridMonth' && current.dueWithTime && oldStart) {
          const moved = atTime(dayKey(start), clockTime(current.dueWithTime));
          updates.dueWithTime = moved;
          updates.dueDay = null;
        } else {
          updates.dueDay = dayKey(start);
          updates.dueWithTime = null;
        }
      } else {
        let nextStart = start;
        if (!resized) {
          const day = dayKey(start);
          const peers = items.filter(
            (entry) =>
              !entry.allDay && entry.sourceDay === day && entry.taskId !== current.id,
          );
          nextStart = magneticDrop(
            start,
            displayDuration(current, store.settings),
            peers,
            store.settings.snapMinutes,
          );
        }
        updates.dueWithTime = nextStart;
        updates.dueDay = null;
        if (resized)
          updates.timeEstimate = Math.max(MINUTE, event.end!.getTime() - nextStart);
      }
      const remindAt = shiftedReminder(current, updates.dueWithTime, updates.dueDay);
      if (remindAt !== undefined) updates.remindAt = remindAt;
      await host.updateTask(current.id, updates);
      toast(t('saved'));
    } catch (error) {
      revert();
      throw error;
    }
  }

  root.addEventListener('submit', (event) => {
    event.preventDefault();
    const form = event.target as HTMLFormElement;
    void run(async () => {
      if (form.id === 'task-form') await dialogs.saveTask(form);
      if (form.id === 'series-form') await dialogs.saveSeries(form);
      if (form.id === 'settings-form') {
        const prevDensity = store.settings.density;
        const prevGridMinutes = store.settings.gridMinutes;
        const data = new FormData(form);
        const next = { ...store.settings };
        for (const key of [
          'weekStart',
          'snapMinutes',
          'fallbackMinutes',
          'showCompleted',
          'showPreviews',
          'weekendRest',
          'restShading',
          'overlap',
          'density',
          'gridMinutes',
          'gridWidth',
          'gridStyle',
        ] as const) {
          if (key === 'gridStyle' && !data.has('gridStyle')) continue;
          const value =
            typeof next[key] === 'boolean'
              ? data.has(key)
              : typeof next[key] === 'number'
                ? Number(data.get(key))
                : String(data.get(key) || '');
          Object.assign(next, { [key]: value });
        }
        const rawHex = String(data.get('gridColor') || '').trim();
        next.gridColor = /^#[\da-f]{6}$/i.test(rawHex) ? rawHex : '';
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
        if (next.density !== prevDensity || next.gridMinutes !== prevGridMinutes)
          rebuildTimeGrid();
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
      sidebar.renderProjects();
    }
    if (input.id === 'tag-search') {
      tagQuery = input.value;
      sidebar.renderProjects();
    }
    if (input.name === 'pickerSearch') dialogs.renderProjectPicker();
    const taskForm = input.closest<HTMLFormElement>('#task-form');
    if (taskForm && ['time', 'endTime', 'estimate'].includes(input.name)) {
      const startInput = taskForm.querySelector<HTMLInputElement>('[name=time]')!;
      const endInput = taskForm.querySelector<HTMLInputElement>('[name=endTime]')!;
      const estInput = taskForm.querySelector<HTMLInputElement>('[name=estimate]')!;
      const dateVal =
        taskForm.querySelector<HTMLInputElement>('[name=date]')!.value || today;
      const startVal = startInput.value;
      const endVal = endInput.value;
      const estVal = Number(estInput.value);
      if (input.name === 'time') {
        if (!startVal) {
          endInput.value = '';
        } else if (Number.isFinite(estVal) && estVal > 0) {
          endInput.value = clockTime(atTime(dateVal, startVal) + estVal * MINUTE);
        } else if (endVal) {
          let diff = minuteOfDay(endVal) - minuteOfDay(startVal);
          if (diff <= 0) diff += 1440;
          estInput.value = String(diff);
        }
      } else if (input.name === 'endTime') {
        if (!endVal) {
          if (startVal) estInput.value = '0';
        } else if (startVal) {
          let diff = minuteOfDay(endVal) - minuteOfDay(startVal);
          if (diff <= 0) diff += 1440;
          estInput.value = String(diff);
        }
      } else if (input.name === 'estimate') {
        if (startVal && Number.isFinite(estVal) && estVal > 0) {
          endInput.value = clockTime(atTime(dateVal, startVal) + estVal * MINUTE);
        } else if (!Number.isFinite(estVal) || estVal <= 0) {
          endInput.value = '';
        }
      }
    }
    const settingsForm = input.closest<HTMLFormElement>('#settings-form');
    if (settingsForm && input.name === 'gridColorPicker') {
      const hex = settingsForm.querySelector<HTMLInputElement>('[name=gridColor]')!;
      hex.value = input.value;
      settingsForm.querySelector<HTMLElement>('[data-action=reset-grid-color]')!.hidden =
        false;
    }
    if (settingsForm && input.name === 'gridColor') {
      const value = input.value.trim();
      const picker = settingsForm.querySelector<HTMLInputElement>(
        '[name=gridColorPicker]',
      )!;
      if (/^#[\da-f]{6}$/i.test(value)) picker.value = value;
      settingsForm.querySelector<HTMLElement>('[data-action=reset-grid-color]')!.hidden =
        !value;
    }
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
    if (input.name === 'gridMinutes') {
      const styleSelect =
        element('settings-form').querySelector<HTMLSelectElement>('[name=gridStyle]');
      if (styleSelect) styleSelect.disabled = Number(input.value) >= 60;
    }
  });

  root.addEventListener('click', (event) => {
    const target = (event.target as HTMLElement).closest<HTMLElement>(
      '[data-action],[data-view],[data-sidebar-tab],[data-project],[data-tag],[data-task],[data-day],[data-strip-day],[data-context],[data-choose-project],[data-open-item]',
    );
    if (!target) return;
    if (target.dataset.sidebarTab) {
      sidebar.setSidebarTab(target.dataset.sidebarTab === 'filters' ? 'filters' : 'tray');
      return;
    }
    if (target.dataset.context) {
      const action = target.dataset.context;
      const { item, taskId, base } = dialogs.getContextState();
      const task = tasks.find((entry) => entry.id === taskId);
      dialogs.closeContextMenu();
      element<HTMLDialogElement>('task-actions-dialog').close();
      if (action === 'series' && item?.repeatId)
        dialogs.openSeries(snapshot.taskRepeatCfgs[item.repeatId]);
      else if (task && ['edit', 'project', 'tags', 'time'].includes(action)) {
        if (
          !element<HTMLDialogElement>('task-dialog').open ||
          dialogs.getSelectedTask()?.id !== task.id
        )
          dialogs.openTask(task);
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
      } else if (task) void run(() => dialogs.performTaskAction(task, action, base));
      return;
    }
    dialogs.closeContextMenu();
    if (target.dataset.openItem) {
      const item = itemsById.get(target.dataset.openItem);
      if (!item) return;
      element<HTMLDialogElement>('day-dialog').close();
      if (item.preview) dialogs.openSeries(snapshot.taskRepeatCfgs[item.repeatId!]);
      else dialogs.openTask(resolveItemTask(item));
      return;
    }
    if (target.dataset.chooseProject !== undefined) {
      dialogs.selectProject(target.dataset.chooseProject);
      element('task-form').querySelector<HTMLElement>('.picker-toggle')!.focus();
      return;
    }
    if (target.dataset.tag !== undefined) {
      tagFilter = target.dataset.tag;
      sidebar.closeSidebar();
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
      sidebar.clearMiniMonth();
      sidebar.closeSidebar();
      calendar.gotoDate(target.dataset.day);
      return;
    }
    if (target.dataset.stripDay) {
      sidebar.clearMiniMonth();
      calendar.gotoDate(target.dataset.stripDay);
      return;
    }
    if (target.dataset.project !== undefined) {
      projectFilter = target.dataset.project;
      sidebar.closeSidebar();
      void refresh();
      return;
    }
    if (target.dataset.task) {
      dialogs.openTask(tasksById.get(target.dataset.task));
      return;
    }
    const action = target.dataset.action;
    if (action === 'toggle-mini') {
      sidebar.toggleMini(target);
      return;
    }
    if (action === 'reset-grid-color') {
      const form = element<HTMLFormElement>('settings-form');
      const defaultGridHex =
        document.documentElement.dataset.theme === 'dark' ? '#454b52' : '#d7dce1';
      form.querySelector<HTMLInputElement>('[name=gridColor]')!.value = '';
      form.querySelector<HTMLInputElement>('[name=gridColorPicker]')!.value =
        defaultGridHex;
      target.hidden = true;
      return;
    }
    if (action === 'close-sidebar') {
      sidebar.closeSidebar();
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
    if (action === 'views') dialogs.openViews();
    if (action === 'tools') dialogs.openTools();
    if (action === 'task-actions') dialogs.openTaskActions(target);
    if (target.closest('#tools-dialog'))
      element<HTMLDialogElement>('tools-dialog').close();
    if (action === 'rest-toggle' && view !== 'dayGridMonth' && !arranging) {
      restExpanded = !restExpanded;
      saveRestExpanded(restExpanded);
      rebuildTimeGrid();
    }
    if (action === 'open-day' || action === 'new-day') {
      const dialog = element<HTMLDialogElement>('day-dialog');
      const day = dialog.dataset.day!;
      dialog.close();
      if (action === 'open-day') calendar.changeView('timeGridDay', day);
      else dialogs.openTask(undefined, parseDay(day));
    }
    if (action === 'all-tasks') {
      projectFilter = '';
      tagFilter = '';
      query = '';
      sidebar.closeSidebar();
      element<HTMLInputElement>('search').value = '';
      void refresh();
    }
    if (action === 'toggle-project') {
      const panel = element('task-form').querySelector<HTMLElement>('.picker-panel')!;
      panel.hidden = !panel.hidden;
      target.setAttribute('aria-expanded', String(!panel.hidden));
      dialogs.renderProjectPicker();
      if (!panel.hidden) panel.querySelector<HTMLInputElement>('input')!.focus();
    }
    if (action === 'today' || action === 'today-mobile') backToToday();
    if (action === 'prev' || action === 'prev-mobile') {
      sidebar.clearMiniMonth();
      calendar.prev();
    }
    if (action === 'next' || action === 'next-mobile') {
      sidebar.clearMiniMonth();
      calendar.next();
    }
    if (action === 'sidebar' || action === 'sidebar-mobile') {
      root.classList.toggle('sidebar-hidden');
      sidebar.syncSidebar();
      if (compactLayout() && root.classList.contains('sidebar-hidden'))
        element('sidebar')
          .querySelector<HTMLElement>('[data-action=close-sidebar]')!
          .focus({ preventScroll: true });
      calendar.updateSize();
      shapes.scheduleShapes();
    }
    if (action === 'mini-prev' || action === 'mini-next')
      sidebar.stepMiniMonth(action === 'mini-next' ? 1 : -1);
    if (action === 'refresh') void refresh(true);
    if (action === 'settings') dialogs.openSettings();
    if (action === 'series') {
      const selected = dialogs.getSelectedTask();
      dialogs.openSeries(
        selected?.repeatCfgId ? snapshot.taskRepeatCfgs[selected.repeatCfgId] : undefined,
      );
    }
    if (action === 'reset' && demo)
      void run(async () => {
        await (host as HostAPI & { __reset: () => Promise<void> }).__reset();
        location.reload();
      });
    const selected = dialogs.getSelectedTask();
    if (
      selected &&
      ['complete', 'delete', 'native', 'track', 'unschedule'].includes(action || '')
    ) {
      void run(() =>
        dialogs.performTaskAction(selected, action!, dialogs.getEditorBase()),
      );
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
    dialogs.openContextMenu(task, item, event.clientX, event.clientY, node);
  });

  document.addEventListener('pointerdown', (event) => {
    shapes.setPointerX(event.clientX);
    const resizer = (event.target as Element).closest('.fc-event-resizer');
    shapes.setResizeEdge(
      resizer?.classList.contains('fc-event-resizer-start') ? 'start' : 'end',
    );
    if (!(event.target as Element).closest('#task-context-menu'))
      dialogs.closeContextMenu();
    if (!(event.target as Element).closest('.project-field')) {
      const panel = document.querySelector<HTMLElement>('.picker-panel');
      if (panel) panel.hidden = true;
      document.querySelector('.picker-toggle')?.setAttribute('aria-expanded', 'false');
    }
  });
  document.addEventListener('pointermove', (event) => {
    shapes.updateResizePointerX(event.clientX);
    if (
      draggingItem &&
      !draggingItem.done &&
      !draggingItem.archived &&
      !draggingItem.preview
    ) {
      element('sidebar-pane-tray').classList.toggle(
        'tray-drop-active',
        isOverTray(event.clientX, event.clientY),
      );
    }
  });
  for (const event of ['pointerup', 'mouseup', 'touchend', 'pointercancel'])
    document.addEventListener(event, endExternalGesture, { passive: true });
  window.addEventListener('blur', () => dialogs.closeContextMenu());

  sidebar.bindTooltips();

  document.addEventListener('keydown', (event) => {
    const target = event.target as HTMLElement;
    if (compactLayout() && root.classList.contains('sidebar-hidden')) {
      if (event.key === 'Escape') {
        event.preventDefault();
        sidebar.closeSidebar();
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
        const item = node.dataset.itemId ? itemsById.get(node.dataset.itemId) : undefined;
        dialogs.openContextMenu(
          resolveItemTask(item) ||
            (node.dataset.task ? tasksById.get(node.dataset.task) : undefined),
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
        dialogs.closeContextMenu(true);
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
    if (event.key === 'n') dialogs.openTask(undefined, parseDay(focusDay));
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
    mobile.bindListeners();
    const observer = new ResizeObserver(() => {
      calendar.updateSize();
      mobile.snapStripToFocus(false);
      mobile.positionStripPill(true);
      shapes.scheduleShapes();
    });
    observer.observe(element('calendar'));
    observer.observe(element('mobile-week-scroller'));
    const layoutChanged = () => {
      sidebar.syncSidebar();
      applySettings();
      shapes.scheduleShapes();
    };
    narrowScreen.addEventListener('change', layoutChanged);
    touchScreen.addEventListener('change', layoutChanged);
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
