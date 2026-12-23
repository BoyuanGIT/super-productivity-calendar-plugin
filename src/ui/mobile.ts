import type { Calendar } from '@fullcalendar/core';
import { addDays, parseDay, startOfWeek } from '../core/dates';
import { effectiveDay } from '../core/engine';
import { weekdayLabels } from '../core/i18n';
import type { Settings, Task } from '../types';
import { element, escapeHTML as esc } from './dom';

export const DIALOG_STACK = [
  'confirm-dialog',
  'task-actions-dialog',
  'series-dialog',
  'task-dialog',
  'day-dialog',
  'settings-dialog',
  'tools-dialog',
  'view-dialog',
] as const;

export interface MobileDeps {
  root: HTMLElement;
  getCalendar: () => Calendar;
  getSettings: () => Settings;
  getView: () => string;
  getFocusDay: () => string;
  getToday: () => string;
  getTasks: () => Task[];
  matchTask: (task: Task) => boolean;
  compactLayout: () => boolean;
  isStarted: () => boolean;
  isBusy: () => boolean;
  isArranging: () => boolean;
  isExternalGesture: () => boolean;
  closeSidebar: () => void;
  clearMiniMonth: () => void;
}

export interface MobileController {
  hasOpenOverlay: () => boolean;
  ensureOverlayHistory: () => void;
  scheduleOverlayHistoryCleanup: () => void;
  openModal: (dialog: HTMLDialogElement) => void;
  mobileMonthText: (day: string) => string;
  positionStripPill: (instant: boolean) => void;
  snapStripToFocus: (smooth?: boolean) => void;
  renderMobileDateStrip: () => void;
  allowTouchSelect: () => boolean;
  isTouchSelectCancelled: () => boolean;
  bindListeners: () => void;
}

export function createMobileController(deps: MobileDeps): MobileController {
  const STRIP_WEEKS = 15;
  const STRIP_CENTER = 7;
  let stripAnchorWeek = '';
  let stripWeekStart: 0 | 1 | -1 = -1;
  let stripSyncing = false;
  let stripSyncTimer: ReturnType<typeof setTimeout> | undefined;
  let stripScrollTimer: ReturnType<typeof setTimeout> | undefined;
  let touchSelectGesture:
    | {
        x: number;
        y: number;
        cancelled: boolean;
        armed: boolean;
        timer: ReturnType<typeof setTimeout>;
      }
    | undefined;
  let overlayHistoryActive = false;
  let ignoringPopstate = false;
  let ignoringPopstateTimer: ReturnType<typeof setTimeout> | undefined;
  let overlayHistoryCleanupTimer: ReturnType<typeof setTimeout> | undefined;

  function hasOpenOverlay(): boolean {
    if (deps.compactLayout() && deps.root.classList.contains('sidebar-hidden'))
      return true;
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

  function mobileMonthText(day: string): string {
    const date = parseDay(day);
    const language = deps.getSettings().language === 'zh' ? 'zh-CN' : 'en-US';
    const sameYear = day.slice(0, 4) === deps.getToday().slice(0, 4);
    return new Intl.DateTimeFormat(
      language,
      sameYear ? { month: 'long' } : { year: 'numeric', month: 'short' },
    ).format(date);
  }

  function stripBusyDays(): Set<string> {
    const busyDays = new Set<string>();
    const tasks = deps.getTasks();
    if (!tasks.length) return busyDays;
    const map = new Map(tasks.map((task) => [task.id, task]));
    for (const task of tasks) {
      if (task.isDone && !deps.getSettings().showCompleted) continue;
      if (!deps.matchTask(task)) continue;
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
    const week = startOfWeek(deps.getFocusDay(), deps.getSettings().weekStart);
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
    const view = deps.getView();
    const showStrip = view === 'timeGridDay' || view === 'timeGridThreeDay';
    const visibilityChanged = strip.hidden === showStrip;
    strip.hidden = !showStrip;
    for (const nav of deps.root.querySelectorAll<HTMLElement>('.mobile-period-nav'))
      nav.hidden = showStrip;
    if (visibilityChanged && deps.isStarted()) deps.getCalendar().updateSize();
    if (!showStrip) return;

    const settings = deps.getSettings();
    const weekStart = settings.weekStart;
    const labels = weekdayLabels(settings.language);
    if (weekStart === 0) labels.unshift(labels.pop()!);
    element('mobile-weekdays').innerHTML = labels
      .map((label) => `<span class="mobile-weekday">${esc(label)}</span>`)
      .join('');

    const focusDay = deps.getFocusDay();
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
    const today = deps.getToday();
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

  function bindListeners(): void {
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
        const focusDay = deps.getFocusDay();
        const weekStart = deps.getSettings().weekStart;
        const offset = (parseDay(focusDay).getDay() - weekStart + 7) % 7;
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
          const latestFocus = deps.getFocusDay();
          const latestWeekStart = deps.getSettings().weekStart;
          if (!settledWeek || settledWeek === startOfWeek(latestFocus, latestWeekStart))
            return;
          const currentOffset =
            (parseDay(latestFocus).getDay() - latestWeekStart + 7) % 7;
          deps.clearMiniMonth();
          deps.getCalendar().gotoDate(parseDay(addDays(settledWeek, currentOffset)));
        }, 120);
      },
      { passive: true },
    );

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
      else if (deps.compactLayout() && deps.root.classList.contains('sidebar-hidden'))
        deps.closeSidebar();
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
          deps.compactLayout() &&
          !deps.isBusy() &&
          !deps.isArranging() &&
          !deps.isExternalGesture() &&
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
            deps.isArranging() ||
            deps.isExternalGesture() ||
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
            !deps.isBusy() &&
            !deps.isArranging() &&
            !deps.isExternalGesture() &&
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
              deps.clearMiniMonth();
              if (dx < 0) {
                deps.getCalendar().next();
                animateSwipe('next');
              } else {
                deps.getCalendar().prev();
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
  }

  return {
    hasOpenOverlay,
    ensureOverlayHistory,
    scheduleOverlayHistoryCleanup,
    openModal,
    mobileMonthText,
    positionStripPill,
    snapStripToFocus,
    renderMobileDateStrip,
    allowTouchSelect() {
      if (touchSelectGesture) {
        if (touchSelectGesture.cancelled) return false;
        touchSelectGesture.armed = true;
      }
      return true;
    },
    isTouchSelectCancelled: () => !!touchSelectGesture?.cancelled,
    bindListeners,
  };
}
