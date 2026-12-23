import type { PluginTaskRepeatCfgSchedule } from '@super-productivity/plugin-api';
import { addDays, atTime, clockTime, dayKey, MINUTE, parseDay } from '../core/dates';
import { effectiveDay } from '../core/engine';
import { shiftedReminder, timeRange } from '../core/event-times';
import { INBOX_ID, readHostSchedule, TODAY_ID } from '../core/host-settings';
import { weekdayLabels, type TextKey } from '../core/i18n';
import type { SettingsStore } from '../core/storage';
import { VIEW_TYPES } from '../core/view-state';
import type {
  AppSnapshot,
  CalendarItem,
  HostAPI,
  PluginTaskRepeatCfg,
  Project,
  Tag,
  Task,
} from '../types';
import {
  element,
  escapeHTML as esc,
  hydrateIcons,
  icon,
  iconButton,
  validColor,
} from './dom';

export interface DialogsDeps {
  host: HostAPI;
  store: SettingsStore;
  demo: boolean;
  getSnapshot: () => AppSnapshot;
  getTasks: () => Task[];
  getItems: () => CalendarItem[];
  getArchive: () => ReadonlySet<string>;
  getProjects: () => Project[];
  getTags: () => Tag[];
  getProjectFilter: () => string;
  getTagFilter: () => string;
  getView: () => string;
  getToday: () => string;
  getRestExpanded: () => boolean;
  getTrackedId: () => string | null;
  setTrackedId: (id: string | null) => void;
  setSelectedNativeTask: (id: string | null) => void;
  isBusy: () => boolean;
  compactLayout: () => boolean;
  hasEstimate: (item: CalendarItem) => boolean;
  matchTask: (item: CalendarItem) => boolean;
  projectColor: (id: string | null) => string;
  projectName: (id: string | null) => string;
  taskSignature: (task: Task) => string;
  t: (key: TextKey) => string;
  toast: (message: string, error?: boolean) => void;
  closeSidebar: () => void;
  openModal: (dialog: HTMLDialogElement) => void;
}

export interface DialogsController {
  getSelectedTask: () => Task | undefined;
  getEditorBase: () => string;
  getContextState: () => {
    item: CalendarItem | undefined;
    taskId: string | undefined;
    base: string;
  };
  openViews: () => void;
  openTools: () => void;
  openDay: (day: string) => void;
  renderDay: () => void;
  renderProjectPicker: () => void;
  selectProject: (id: string) => void;
  openTask: (task?: Task, start?: Date, end?: Date) => void;
  saveTask: (form: HTMLFormElement) => Promise<void>;
  openSettings: () => void;
  openSeries: (cfg?: PluginTaskRepeatCfg) => void;
  saveSeries: (form: HTMLFormElement) => Promise<void>;
  closeContextMenu: (restoreFocus?: boolean) => void;
  openTaskActions: (focus: HTMLElement) => void;
  openContextMenu: (
    task: Task | undefined,
    item: CalendarItem | undefined,
    x: number,
    y: number,
    focus: HTMLElement,
  ) => void;
  performTaskAction: (task: Task, action: string, base: string) => Promise<void>;
}

export function createDialogsController(deps: DialogsDeps): DialogsController {
  let selectedTask: Task | undefined;
  let editorBase = '';
  let contextItem: CalendarItem | undefined;
  let contextTaskId: string | undefined;
  let contextBase = '';
  let contextFocus: HTMLElement | null = null;

  const t = deps.t;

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

  function closeContextMenu(restoreFocus = false): void {
    const menu = document.getElementById('task-context-menu');
    if (menu) menu.hidden = true;
    if (restoreFocus) contextFocus?.focus();
  }

  function openChoices(id: string, title: string, content: string): void {
    deps.closeSidebar();
    closeContextMenu();
    const dialog = element<HTMLDialogElement>(`${id}-dialog`);
    dialog.innerHTML = `<header class="dialog-header"><h2 id="${id}-title">${esc(title)}</h2>${iconButton(`close-${id}`, 'x', t('close'))}</header><div class="choice-list">${content}</div>`;
    dialog.setAttribute('aria-labelledby', `${id}-title`);
    hydrateIcons();
    deps.openModal(dialog);
  }

  function openViews(): void {
    const view = deps.getView();
    openChoices(
      'view',
      t('chooseView'),
      `<div role="radiogroup" aria-label="${t('chooseView')}">${(Object.keys(VIEW_TYPES) as Array<keyof typeof VIEW_TYPES>).map((key) => `<button type="button" role="radio" data-view="${key}" aria-checked="${view === VIEW_TYPES[key]}">${icon('calendar-days')}<span>${t(key)}</span><span class="selection-mark">${view === VIEW_TYPES[key] ? icon('check') : ''}</span></button>`).join('')}</div>`,
    );
  }

  function openTools(): void {
    const restExpanded = deps.getRestExpanded();
    const command = (action: string, name: string, key: TextKey, extra = '') =>
      `<button type="button" data-action="${action}" ${extra}>${icon(name)}<span>${t(key)}</span></button>`;
    openChoices(
      'tools',
      t('tools'),
      command(
        'rest-toggle',
        restExpanded ? 'fold-vertical' : 'unfold-vertical',
        restExpanded ? 'compressRest' : 'expandRest',
        deps.getView() === 'dayGridMonth' ? 'disabled' : '',
      ) +
        command('refresh', 'refresh-cw', 'refresh') +
        command('settings', 'settings', 'settings'),
    );
  }

  function renderDay(): void {
    const dialog = element<HTMLDialogElement>('day-dialog');
    const day = dialog.dataset.day;
    if (!day) return;
    const start = atTime(day, '00:00');
    const end = parseDay(addDays(day, 1)).getTime();
    const visible = deps
      .getItems()
      .filter(deps.matchTask)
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
    dialog.innerHTML = `<header class="dialog-header"><h2 id="day-title">${parseDay(day).toLocaleDateString(deps.store.settings.language === 'zh' ? 'zh-CN' : 'en-US', { month: 'long', day: 'numeric', weekday: 'short' })}</h2>${iconButton('close-day', 'x', t('close'))}</header>
      <div class="day-task-list">${visible.map((item) => `<button type="button" class="day-task ${item.done ? 'done-event' : ''}" data-open-item="${esc(item.id)}" style="--event-color:${esc(deps.projectColor(item.projectId))}"><span class="day-task-symbol">${icon(item.preview ? 'repeat' : item.done ? 'circle-check' : item.archived ? 'archive' : 'circle')}</span><span class="day-task-text"><strong class="event-title">${esc(item.title)}</strong><small>${esc(item.allDay ? t('historyWithoutPosition') : deps.hasEstimate(item) ? timeRange(item.start, item.end) : `${clockTime(item.start)} · ${t('unestimated')}`)} · ${esc(deps.projectName(item.projectId))}</small></span></button>`).join('') || `<p class="day-empty">${t('noTasks')}</p>`}</div>
      <footer class="dialog-footer"><button type="button" class="quiet" data-action="open-day">${icon('calendar-days')}${t('openDay')}</button><button type="button" class="primary" data-action="new-day">${icon('plus')}${t('addTask')}</button></footer>`;
    dialog.querySelector('.day-task-list')!.scrollTop = scroll;
    hydrateIcons();
  }

  function openDay(day: string): void {
    deps.closeSidebar();
    const dialog = element<HTMLDialogElement>('day-dialog');
    dialog.dataset.day = day;
    renderDay();
    deps.openModal(dialog);
  }

  function defaultProjectId(): string {
    const projects = deps.getProjects();
    const projectFilter = deps.getProjectFilter();
    if (
      projectFilter &&
      (projectFilter === INBOX_ID ||
        projects.some((p) => p.id === projectFilter && !p.isArchived))
    )
      return projectFilter;
    const config = Reflect.get(deps.getSnapshot().globalConfig || {}, 'tasks');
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
        <span class="picker-symbol">${id === INBOX_ID ? icon('inbox') : `<span class="project-swatch" style="background:${esc(deps.projectColor(id))}"></span>`}</span>
        <span class="picker-name">${esc(id === INBOX_ID ? t('unassignedProject') : deps.projectName(id))}</span>${icon('chevron-right')}</button>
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
      ...deps
        .getProjects()
        .filter((p) => p.id !== INBOX_ID && (!p.isArchived || p.id === id)),
    ];
    form.querySelector('.picker-options')!.innerHTML = choices
      .filter((p) => p.title.toLocaleLowerCase().includes(search))
      .map(
        (
          p,
        ) => `<button type="button" role="option" aria-selected="${p.id === id}" class="picker-option ${p.id === INBOX_ID ? 'unassigned-project' : ''}" data-choose-project="${esc(p.id)}">
        ${p.id === INBOX_ID ? icon('inbox') : `<span class="project-swatch" style="background:${esc(deps.projectColor(p.id))}"></span>`}
        <span class="picker-name">${esc(p.title)}</span><span class="selection-mark">${p.id === id ? icon('check') : ''}</span></button>`,
      )
      .join('');
    const toggle = form.querySelector('.picker-toggle')!;
    toggle.querySelector('.picker-name')!.textContent =
      id === INBOX_ID ? t('unassignedProject') : deps.projectName(id);
    toggle.querySelector('.picker-symbol')!.innerHTML =
      id === INBOX_ID
        ? icon('inbox')
        : `<span class="project-swatch" style="background:${esc(deps.projectColor(id))}"></span>`;
    hydrateIcons();
  }

  function selectProject(id: string): void {
    const form = element<HTMLFormElement>('task-form');
    form.querySelector<HTMLInputElement>('[name=projectId]')!.value = id;
    form.querySelector<HTMLElement>('.picker-panel')!.hidden = true;
    form.querySelector('.picker-toggle')!.setAttribute('aria-expanded', 'false');
    renderProjectPicker();
  }

  function tagChoice(tag: Tag, checked: boolean, readonly: boolean): string {
    return `<label class="tag-choice"><input type="checkbox" name="tagIds" value="${esc(tag.id)}" ${checked ? 'checked' : ''} ${readonly ? 'disabled' : ''}/>
      <span class="project-swatch" style="background:${esc(validColor(tag.color))}"></span><span>${esc(tag.title)}</span></label>`;
  }

  function tagFields(selected: string[], readonly: boolean): string {
    return `<div class="field tag-field"><span>${t('tags')}</span>
      <div class="tag-choices">${
        deps
          .getTags()
          .map((tag) => tagChoice(tag, selected.includes(tag.id), readonly))
          .join('') || `<span class="muted">${t('noTags')}</span>`
      }</div></div>`;
  }

  function openTask(task?: Task, start?: Date, end?: Date): void {
    deps.closeSidebar();
    closeContextMenu();
    selectedTask = task;
    editorBase = task ? deps.taskSignature(task) : '';
    const readonly = !!task && deps.getArchive().has(task.id);
    const today = deps.getToday();
    const date = task
      ? effectiveDay(task, new Map(deps.getTasks().map((entry) => [entry.id, entry]))) ||
        ''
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
    const endTime =
      time && estimate > 0
        ? clockTime(atTime(date || today, time) + estimate * MINUTE)
        : '';
    const trackedId = deps.getTrackedId();
    const tagFilter = deps.getTagFilter();
    const modal = element<HTMLDialogElement>('task-dialog');
    modal.innerHTML = `<form id="task-form">
    <header class="dialog-header"><div><h2>${readonly ? t('readonly') : task ? t('task') : t('addTask')}</h2></div><div class="dialog-header-actions">${task ? `<span class="mobile-only">${iconButton('task-actions', 'ellipsis', t('taskActions'), 'aria-haspopup="dialog" aria-controls="task-actions-dialog"')}</span>` : ''}${iconButton('close-task', 'x', t('close'))}</div></header>
    <div class="dialog-body">
      ${field(t('title'), `<input name="title" required maxlength="2000" value="${esc(task?.title || '')}" ${readonly ? 'readonly' : ''}/>`)}
      ${projectPicker(task?.projectId || defaultProjectId(), readonly || !!task?.parentId)}
      ${tagFields(task?.tagIds || (tagFilter ? [tagFilter] : []), readonly)}
      <div class="form-grid">${field(t('date'), `<input type="date" name="date" value="${date}" ${readonly ? 'readonly' : ''}/>`)}${field(t('estimate'), `<input type="number" name="estimate" min="0" max="525600" value="${estimate}" ${readonly ? 'readonly' : ''}/>`)}
      ${field(t('time'), `<input type="time" name="time" value="${time}" ${readonly ? 'readonly' : ''}/>`)}${field(t('endTime'), `<input type="time" name="endTime" value="${endTime}" ${readonly ? 'readonly' : ''}/>`)}</div>
      ${task && !task.parentId ? field(t('repeat'), `<button type="button" class="quiet series-command" data-action="series" ${readonly ? 'disabled' : ''}>${icon('repeat')}${task.repeatCfgId ? t('editSeries') : t('none')}</button>`) : ''}
      ${field(t('notes'), `<textarea name="notes" rows="4" maxlength="100000" ${readonly ? 'readonly' : ''}>${esc(task?.notes || '')}</textarea>`)}
    </div>
    <footer class="dialog-footer"><div class="task-commands">${task && !readonly ? iconButton('delete', 'trash-2', t('delete')) + iconButton('unschedule', 'calendar-off', t('unschedule')) : ''}${task ? `<button type="button" class="quiet detail-command" data-action="native" aria-label="${esc(t('openNative'))}">${icon('external-link')}<span>${t('taskDetails')}</span></button>` : ''}</div>
    <div class="dialog-primary">${task && !readonly ? `<button class="quiet" type="button" data-action="complete">${icon(task.isDone ? 'circle' : 'circle-check')}<span>${task.isDone ? t('reopen') : t('markDone')}</span></button>${!task.isDone ? iconButton('track', trackedId === task.id ? 'square' : 'play', trackedId === task.id ? t('stopTracking') : t('startTracking')) : ''}` : !readonly ? `<button class="quiet" type="button" data-action="cancel-task">${t('cancel')}</button>` : ''}${!readonly ? `<button type="submit" class="primary">${t('save')}</button>` : ''}</div></footer>
  </form>`;
    renderProjectPicker();
    hydrateIcons();
    deps.openModal(modal);
    if (!deps.compactLayout() || !task)
      setTimeout(
        () => modal.querySelector<HTMLInputElement>('input[name=title]')?.focus(),
        0,
      );
  }

  async function confirm(label: string): Promise<boolean> {
    const dialog = element<HTMLDialogElement>('confirm-dialog');
    dialog.innerHTML = `<h2>${esc(label)}</h2><div class="confirm-actions"><button class="quiet" data-confirm="no">${t('cancel')}</button><button class="danger" data-confirm="yes">${t('delete')}</button></div>`;
    deps.openModal(dialog);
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
    const current = (await deps.host.getTasks()).find((entry) => entry.id === task.id);
    if (!current || deps.taskSignature(current) !== base)
      throw new Error(t('dragConflict'));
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
    const endTime = String(data.get('endTime') || '');
    if ((time || endTime) && !date) throw new Error(t('invalidTime'));
    if (endTime && !time) throw new Error(t('invalidTime'));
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
      await deps.host.updateTask(current.id, updates, { isIgnoreShortSyntax: true });
    } else {
      const id = await deps.host.addTask({
        title,
        notes,
        projectId,
        tagIds,
        timeEstimate: estimate * MINUTE,
        dueDay: date || null,
        isIgnoreShortSyntax: true,
      });
      if (timestamp)
        await deps.host.updateTask(id, { dueWithTime: timestamp, dueDay: null });
    }
    element<HTMLDialogElement>('task-dialog').close();
    deps.toast(t(reminderStays ? 'savedReminderStays' : 'saved'));
  }

  function openSettings(): void {
    deps.closeSidebar();
    const s = deps.store.settings;
    const dialog = element<HTMLDialogElement>('settings-dialog');
    const select = <T extends string>(
      name: string,
      choices: readonly T[],
      current: string,
      label: (key: T) => string,
      extra = '',
    ) => `<select name="${name}" ${extra}>${options(choices, current, label)}</select>`;
    const schedule = readHostSchedule(deps.getSnapshot().globalConfig);
    const defaultGridHex =
      document.documentElement.dataset.theme === 'dark' ? '#454b52' : '#d7dce1';
    dialog.innerHTML = `<form id="settings-form"><header class="dialog-header"><h2>${t('settings')}</h2>${iconButton('close-settings', 'x', t('close'))}</header>
    <div class="dialog-body"><section><h3>${t('workHours')}<span class="settings-source">${t('hostSettingsPath')}</span></h3>
      <dl class="host-schedule"><div><dt>${t('workHours')}</dt><dd>${schedule.available ? (schedule.workEnabled ? `${schedule.workStart}–${schedule.workEnd}` : t('disabled')) : t('hostHoursUnavailable')}</dd></div>
      <div><dt>${t('lunch')}</dt><dd>${schedule.lunchEnabled ? `${schedule.lunchStart}–${schedule.lunchEnd}` : t('disabled')}</dd></div></dl>
      <div class="form-grid check-grid"><label class="check-row"><input name="weekendRest" type="checkbox" ${s.weekendRest ? 'checked' : ''}/>${t('weekendRest')}</label>
      <label class="check-row"><input name="restShading" type="checkbox" ${s.restShading ? 'checked' : ''}/>${t('restShading')}</label></div></section>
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
      ${field(
        t('gridStyle'),
        select(
          'gridStyle',
          ['dashed', 'solid', 'none'],
          s.gridStyle,
          (value) => t(value === 'none' ? 'gridNone' : value),
          s.gridMinutes >= 60 ? 'disabled' : '',
        ),
      )}
      ${field(t('gridWidth'), `<input type="number" name="gridWidth" min="1" max="3" step="1" required value="${s.gridWidth}"/>`)}
      ${field(
        t('gridColor'),
        `<div class="color-combo"><input type="color" name="gridColorPicker" class="color-swatch-input" value="${esc(s.gridColor || defaultGridHex)}" aria-label="${esc(t('gridColor'))}"/><div class="color-hex-wrap"><input type="text" name="gridColor" class="color-hex-input" value="${esc(s.gridColor)}" placeholder="${defaultGridHex}" maxlength="7" spellcheck="false" autocomplete="off" aria-label="${esc(t('gridColor'))}"/><button type="button" class="color-reset" data-action="reset-grid-color" data-tooltip="${esc(t('resetColor'))}" aria-label="${esc(t('resetColor'))}" ${s.gridColor ? '' : 'hidden'}>${icon('rotate-ccw')}</button></div></div>`,
      )}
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
      <div class="form-grid check-grid"><label class="check-row"><input name="showCompleted" type="checkbox" ${s.showCompleted ? 'checked' : ''}/>${t('showCompleted')}</label>
      <label class="check-row"><input name="showPreviews" type="checkbox" ${s.showPreviews ? 'checked' : ''}/>${t('showPreviews')}</label></div></section>
    <section><h3>${t('appearance')}</h3><div class="form-grid">${field(t('density'), select('density', ['comfortable', 'compact'], s.density, t))}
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
    ${deps.demo ? `<button type="button" class="quiet" data-action="reset">${icon('refresh-cw')}${t('resetDemo')}</button>` : ''}</div>
    <footer class="dialog-footer"><button type="button" class="quiet" data-action="close-settings">${t('cancel')}</button><button class="primary" type="submit">${t('save')}</button></footer></form>`;
    hydrateIcons();
    deps.openModal(dialog);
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
  <div class="form-grid">${field(t('from'), `<input name="startDate" required type="date" value="${cfg?.startDate || selectedTask?.dueDay || deps.getToday()}"/>`)}
  ${field(t('until'), `<input name="repeatUntilDay" type="date" value="${cfg?.repeatUntilDay || ''}"/>`)}</div>
  <div class="custom-series" ${current !== 'CUSTOM' ? 'hidden' : ''}><div class="form-grid">${field(t('cycle'), `<select name="repeatCycle">${options(['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'], cfg?.repeatCycle || 'DAILY', (value) => t(names[value + '_CURRENT_DATE'] || ({ DAILY: 'daily', WEEKLY: 'weekly', MONTHLY: 'monthly', YEARLY: 'yearly' }[value] as TextKey)))}</select>`)}${field(t('every'), `<input name="repeatEvery" type="number" min="1" max="1000" value="${cfg?.repeatEvery || 1}"/>`)}</div>
  <div class="weekday-checks">${(['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] as const).map((key, index) => `<label><input name="${key}" type="checkbox" ${cfg?.[key] || (!cfg && index < 5) ? 'checked' : ''}/>${weekdayLabels(deps.store.settings.language)[index]}</label>`).join('')}</div>
  <label class="check-row"><input name="repeatFromCompletionDate" type="checkbox" ${cfg?.repeatFromCompletionDate ? 'checked' : ''}/>${t('completionRelative')}</label></div>
  <label class="check-row"><input name="isPaused" type="checkbox" ${cfg?.isPaused ? 'checked' : ''}/>${t('pause')}</label></div>
  <footer class="dialog-footer"><button type="button" class="quiet" data-action="close-series">${t('cancel')}</button><button class="primary" type="submit">${t('save')}</button></footer></form>`;
    hydrateIcons();
    deps.openModal(dialog);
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
      if (typeof deps.host.updateTaskRepeatCfg !== 'function')
        throw new Error(t('repeatUnavailable'));
      await deps.host.updateTaskRepeatCfg(id, schedule);
    } else if (selectedTask) {
      if (typeof deps.host.addTaskRepeatCfg !== 'function')
        throw new Error(t('repeatUnavailable'));
      await ensureCurrent(selectedTask);
      await deps.host.addTaskRepeatCfg(selectedTask.id, schedule);
      element<HTMLDialogElement>('task-dialog').close();
    }
    dialog.close();
    deps.toast(t('saved'));
  }

  function contextCommands(
    task: Task | undefined,
    item: CalendarItem | undefined,
  ): string {
    const command = (action: string, name: string, label: TextKey, disabled = false) =>
      `<button type="button" role="menuitem" data-context="${action}" ${disabled ? 'disabled' : ''}>${icon(name)}<span>${t(label)}</span></button>`;
    const readonly = item?.archived || (task && deps.getArchive().has(task.id));
    const trackedId = deps.getTrackedId();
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
    contextItem = deps.getItems().find((item) => item.taskId === task.id);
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
    if (deps.isBusy() || document.querySelector('dialog[open]')) return;
    contextItem = item;
    contextTaskId = task?.id;
    contextBase = task ? deps.taskSignature(task) : '';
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
      await deps.host.selectTask(task.id);
      deps.setSelectedNativeTask(task.id);
      element<HTMLDialogElement>('task-dialog').close();
      return;
    }
    if (deps.getArchive().has(task.id)) return;
    const current = await ensureCurrent(task, base);
    if (action === 'complete') {
      await deps.host.updateTask(task.id, { isDone: !task.isDone });
    }
    if (action === 'delete') {
      if (!(await confirm(t('deleteConfirm')))) return;
      // Confirmation can remain open while a remote task update arrives.
      await ensureCurrent(task, base);
      await deps.host.deleteTask(task.id);
    }
    if (action === 'unschedule') {
      await deps.host.updateTask(task.id, { dueDay: null, dueWithTime: null });
      if (typeof current.remindAt === 'number') deps.toast(t('unscheduledReminderStays'));
    }
    if (action === 'track') {
      if (deps.getTrackedId() === task.id) {
        if (typeof deps.host.stopTracking !== 'function')
          throw new Error(t('catalogUnavailable'));
        await deps.host.stopTracking();
        deps.setTrackedId(null);
      } else {
        if (typeof deps.host.startTracking !== 'function')
          throw new Error(t('catalogUnavailable'));
        await deps.host.startTracking(task.id);
        deps.setTrackedId(task.id);
      }
    }
    element<HTMLDialogElement>('task-dialog').close();
  }

  return {
    getSelectedTask: () => selectedTask,
    getEditorBase: () => editorBase,
    getContextState: () => ({
      item: contextItem,
      taskId: contextTaskId,
      base: contextBase,
    }),
    openViews,
    openTools,
    openDay,
    renderDay,
    renderProjectPicker,
    selectProject,
    openTask,
    saveTask,
    openSettings,
    openSeries,
    saveSeries,
    closeContextMenu,
    openTaskActions,
    openContextMenu,
    performTaskAction,
  };
}
