import { Draggable } from '@fullcalendar/interaction';
import { addDays, dayKey, MINUTE, parseDay } from '../core/dates';
import { displayDuration } from '../core/engine';
import { INBOX_ID } from '../core/host-settings';
import { weekdayLabels, type TextKey } from '../core/i18n';
import type { Project, Settings, Tag, Task } from '../types';
import { element, escapeHTML as esc, hydrateIcons, icon, validColor } from './dom';

export interface SidebarDeps {
  root: HTMLElement;
  getSettings: () => Settings;
  getProjects: () => Project[];
  getTags: () => Tag[];
  getTray: () => Task[];
  getProjectFilter: () => string;
  getTagFilter: () => string;
  getProjectQuery: () => string;
  getTagQuery: () => string;
  getQuery: () => string;
  getFocusDay: () => string;
  getToday: () => string;
  compactLayout: () => boolean;
  matchTask: (task: Task) => boolean;
  projectColor: (id: string | null) => string;
  projectName: (id: string | null) => string;
  t: (key: TextKey) => string;
  ensureOverlayHistory: () => void;
  scheduleOverlayHistoryCleanup: () => void;
}

export interface SidebarController {
  syncSidebar: () => void;
  closeSidebar: () => void;
  setSidebarTab: (tab: 'tray' | 'filters') => void;
  toggleMini: (button: HTMLElement) => void;
  stepMiniMonth: (delta: -1 | 1) => void;
  clearMiniMonth: () => void;
  renderProjects: () => void;
  renderTray: () => void;
  renderMini: () => void;
  bindTooltips: () => void;
}

export function createSidebarController(deps: SidebarDeps): SidebarController {
  let draggable: Draggable | undefined;
  let miniMonth: string | undefined;
  let miniCollapsed = false;

  function syncSidebar(): void {
    const open = deps.compactLayout() && deps.root.classList.contains('sidebar-hidden');
    deps.root.querySelector<HTMLElement>('.calendar-workspace')!.inert = open;
    deps.root.querySelector<HTMLElement>('.topbar')!.inert = open;
    deps.root.querySelector<HTMLElement>('.sidebar-scrim')!.hidden = !open;
    for (const button of deps.root.querySelectorAll(
      '[data-action=sidebar],[data-action=sidebar-mobile]',
    )) {
      button.setAttribute('aria-controls', 'sidebar');
      button.setAttribute(
        'aria-expanded',
        String(
          deps.compactLayout() ? open : !deps.root.classList.contains('sidebar-hidden'),
        ),
      );
    }
    element('sidebar').setAttribute(
      'aria-hidden',
      String(
        deps.compactLayout() ? !open : deps.root.classList.contains('sidebar-hidden'),
      ),
    );
    if (open) deps.ensureOverlayHistory();
    else deps.scheduleOverlayHistoryCleanup();
  }

  function closeSidebar(): void {
    if (!deps.compactLayout()) return;
    deps.root.classList.remove('sidebar-hidden');
    syncSidebar();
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
    const projectFilter = deps.getProjectFilter();
    const tagFilter = deps.getTagFilter();
    const projectQuery = deps.getProjectQuery().toLocaleLowerCase();
    const tagQuery = deps.getTagQuery().toLocaleLowerCase();
    element('primary-filters').innerHTML =
      filterRow(
        deps.t('allTasks'),
        'data-action',
        'all-tasks',
        !projectFilter && !tagFilter,
        icon('list-filter'),
      ) +
      filterRow(
        deps.t('noProject'),
        'data-project',
        INBOX_ID,
        projectFilter === INBOX_ID,
        icon('inbox'),
      );
    element('project-list').innerHTML =
      filterRow(
        deps.t('allProjects'),
        'data-project',
        '',
        !projectFilter,
        icon('list-filter'),
      ) +
      deps
        .getProjects()
        .filter(
          (p) =>
            !p.isArchived &&
            p.id !== INBOX_ID &&
            p.title.toLocaleLowerCase().includes(projectQuery),
        )
        .map((project) =>
          filterRow(
            project.title,
            'data-project',
            project.id,
            projectFilter === project.id,
            `<span class="project-swatch" style="background:${esc(deps.projectColor(project.id))}"></span>`,
          ),
        )
        .join('');
    element('tag-list').innerHTML =
      filterRow(deps.t('allTags'), 'data-tag', '', !tagFilter, icon('tags')) +
      deps
        .getTags()
        .filter((tag) => tag.title.toLocaleLowerCase().includes(tagQuery))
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
    element('filter-dot').hidden = !projectFilter && !tagFilter;
    hydrateIcons();
  }

  function setSidebarTab(tab: 'tray' | 'filters'): void {
    deps.root
      .querySelectorAll<HTMLButtonElement>('[data-sidebar-tab]')
      .forEach((button) => {
        const active = button.dataset.sidebarTab === tab;
        button.classList.toggle('active', active);
        button.setAttribute('aria-selected', String(active));
      });
    element('sidebar-pane-tray').hidden = tab !== 'tray';
    element('sidebar-pane-filters').hidden = tab !== 'filters';
  }

  function renderTray(): void {
    const settings = deps.getSettings();
    const visible = deps.getTray().filter(deps.matchTask);
    element('tray-count').textContent = visible.length ? String(visible.length) : '';
    const markup = (
      task: Task,
    ) => `<div class="tray-task" draggable="false" tabindex="0" role="button" data-task="${esc(task.id)}" data-estimate="${displayDuration(task, settings) / MINUTE}">
    <span class="tray-grip">${icon('grip-vertical')}</span><div><span class="tray-title">${esc(task.title)}</span><span class="tray-meta">${esc(deps.projectName(task.projectId))}${task.timeEstimate ? ` · ${Math.round(task.timeEstimate / MINUTE)} ${deps.t('minutes')}` : ''}${task.dueDay ? ` · ${deps.t('overflow')}` : ''}</span></div></div>`;
    element('tray').innerHTML = visible.length
      ? visible.map(markup).join('')
      : `<div class="empty-tray">${icon('inbox')}<span>${deps.getQuery() ? deps.t('emptySearch') : deps.t('noTasks')}</span></div>`;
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

  function renderMini(): void {
    const settings = deps.getSettings();
    const focusDay = deps.getFocusDay();
    const today = deps.getToday();
    const anchor = parseDay(miniMonth || focusDay);
    anchor.setDate(1);
    const first = dayKey(anchor);
    element('mini-title').textContent = anchor.toLocaleDateString(
      settings.language === 'zh' ? 'zh-CN' : 'en-US',
      { month: 'long', year: 'numeric' },
    );
    const offset = (anchor.getDay() - settings.weekStart + 7) % 7;
    const labels = weekdayLabels(settings.language);
    if (settings.weekStart === 0) labels.unshift(labels.pop()!);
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

  function bindTooltips(): void {
    const tooltip = element<HTMLElement>('control-tooltip');
    let tooltipOwner: HTMLElement | null = null;
    const hideTooltip = () => {
      if (tooltip.matches(':popover-open')) tooltip.hidePopover();
      tooltipOwner?.removeAttribute('aria-describedby');
      tooltipOwner = null;
    };
    const showTooltip = (node: HTMLElement) => {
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
    };
    deps.root.addEventListener('mouseover', (event) => {
      const node = (event.target as Element).closest<HTMLElement>('[data-tooltip]');
      if (node && node !== tooltipOwner) showTooltip(node);
    });
    deps.root.addEventListener('mouseout', (event) => {
      if (tooltipOwner && !tooltipOwner.contains(event.relatedTarget as Node | null))
        hideTooltip();
    });
    deps.root.addEventListener('focusin', (event) => {
      const node = (event.target as Element).closest<HTMLElement>('[data-tooltip]');
      if (node) showTooltip(node);
    });
    deps.root.addEventListener('focusout', hideTooltip);
    deps.root.addEventListener('click', hideTooltip);
    document.addEventListener('scroll', hideTooltip, true);
  }

  return {
    syncSidebar,
    closeSidebar,
    setSidebarTab,
    toggleMini(button) {
      miniCollapsed = !miniCollapsed;
      element('mini-calendar').hidden = miniCollapsed;
      deps.root.querySelector<HTMLElement>('.mini-nav')!.hidden = miniCollapsed;
      button.setAttribute('aria-expanded', String(!miniCollapsed));
      button.closest('.mini-section')?.classList.toggle('collapsed', miniCollapsed);
    },
    stepMiniMonth(delta) {
      const date = parseDay(miniMonth || deps.getFocusDay());
      date.setDate(1);
      date.setMonth(date.getMonth() + delta);
      miniMonth = dayKey(date);
      renderMini();
    },
    clearMiniMonth() {
      miniMonth = undefined;
    },
    renderProjects,
    renderTray,
    renderMini,
    bindTooltips,
  };
}
