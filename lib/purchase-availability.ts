export const PROGRAM_NO_LONGER_AVAILABLE = "Program no longer available";
export const NO_SESSIONS_AVAILABLE = "No sessions currently available";
export const NOT_ENOUGH_SESSIONS_AVAILABLE =
  "Not enough available sessions for this package";
export const NOT_ENOUGH_TIMES_AVAILABLE =
  "Not enough available times for this package";

export function getPurchaseBlockReason({
  isProgramActive,
  noSessions,
  needsSelection,
  selectionLabel = "Select a session from the dropdown above",
}: {
  isProgramActive: boolean;
  noSessions: boolean;
  needsSelection: boolean;
  selectionLabel?: string;
}): string | null {
  if (!isProgramActive) return PROGRAM_NO_LONGER_AVAILABLE;
  if (noSessions) return NO_SESSIONS_AVAILABLE;
  if (needsSelection) return selectionLabel;
  return null;
}

export interface BookableTimeSlot {
  date: Date | string;
  startTime: string; // "HH:mm"
  endTime: string; // "HH:mm"
}

const CALENDAR_START_MIN = 6 * 60;
const CALENDAR_END_MIN = 22 * 60;
const SLOT_STEP_MIN = 30;

function parseTimeToMinutes(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}

function localDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function minutesToHHMM(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function getFreeClampedIntervalsByDay(
  availableSlots: Array<{ date: Date | string; startTime: string; endTime: string }>,
  cartSlots: Array<{ date: Date | string; startTime: string; endTime: string }> = [],
): Map<string, Array<{ start: number; end: number }>> {
  const toKey = (d: Date | string) =>
    typeof d === "string" ? d.split("T")[0] : localDateKey(d);

  const byDay = new Map<string, Array<{ start: number; end: number }>>();
  for (const slot of availableSlots) {
    const start = parseTimeToMinutes(slot.startTime);
    const end = parseTimeToMinutes(slot.endTime);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    const key = toKey(slot.date);
    const list = byDay.get(key) ?? [];
    list.push({ start, end });
    byDay.set(key, list);
  }

  const cartByDay = new Map<string, Array<{ start: number; end: number }>>();
  for (const slot of cartSlots) {
    const start = parseTimeToMinutes(slot.startTime);
    const end = parseTimeToMinutes(slot.endTime);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    const key = toKey(slot.date);
    const list = cartByDay.get(key) ?? [];
    list.push({ start, end });
    cartByDay.set(key, list);
  }

  const result = new Map<string, Array<{ start: number; end: number }>>();

  for (const [dayKey, rawIntervals] of byDay.entries()) {
    if (rawIntervals.length === 0) continue;

    rawIntervals.sort((a, b) => a.start - b.start);
    const merged: Array<{ start: number; end: number }> = [];
    let current = { ...rawIntervals[0] };
    for (let i = 1; i < rawIntervals.length; i++) {
      const next = rawIntervals[i];
      if (next.start <= current.end) {
        current.end = Math.max(current.end, next.end);
      } else {
        merged.push(current);
        current = { ...next };
      }
    }
    merged.push(current);

    const blocked = cartByDay.get(dayKey) ?? [];
    let free = merged;
    for (const b of blocked) {
      const nextFree: Array<{ start: number; end: number }> = [];
      for (const iv of free) {
        if (b.end <= iv.start || b.start >= iv.end) {
          nextFree.push(iv);
        } else {
          if (iv.start < b.start) {
            nextFree.push({ start: iv.start, end: b.start });
          }
          if (b.end < iv.end) {
            nextFree.push({ start: b.end, end: iv.end });
          }
        }
      }
      free = nextFree;
    }

    const clamped: Array<{ start: number; end: number }> = [];
    for (const iv of free) {
      const s = Math.max(iv.start, CALENDAR_START_MIN);
      const e = Math.min(iv.end, CALENDAR_END_MIN);
      if (e > s) clamped.push({ start: s, end: e });
    }
    if (clamped.length > 0) {
      result.set(dayKey, clamped);
    }
  }

  return result;
}

/**
 * Returns bookable private-instruction windows aligned with PrivateInstructionCalendar's
 * 06:00–22:00 bounds, 30-minute grid, minimum duration, and cart-slot exclusions.
 */
export function getBookablePrivateWindows(
  availableSlots: Array<{ date: Date | string; startTime: string; endTime: string }>,
  minDurationMinutes: number,
  cartSlots: Array<{ date: Date | string; startTime: string; endTime: string }> = [],
): Array<{ date: string; startTime: string; endTime: string }> {
  if (availableSlots.length === 0 || minDurationMinutes <= 0) return [];

  const freeByDay = getFreeClampedIntervalsByDay(availableSlots, cartSlots);
  const windows: Array<{ date: string; startTime: string; endTime: string }> = [];

  for (const [dateKey, intervals] of freeByDay.entries()) {
    for (const iv of intervals) {
      const firstGridStart = Math.ceil(iv.start / SLOT_STEP_MIN) * SLOT_STEP_MIN;
      if (firstGridStart + minDurationMinutes <= iv.end) {
        windows.push({
          date: dateKey,
          startTime: minutesToHHMM(firstGridStart),
          endTime: minutesToHHMM(iv.end),
        });
      }
    }
  }

  windows.sort((a, b) => {
    const cmp = a.date.localeCompare(b.date);
    return cmp !== 0 ? cmp : a.startTime.localeCompare(b.startTime);
  });
  return windows;
}

/**
 * Counts the maximum number of non-overlapping sessions of `durationMinutes`
 * that can be scheduled from `availableSlots`, excluding intervals already in `cartSlots`.
 * Mirrors PrivateInstructionCalendar's merged-interval and 30-minute grid logic.
 */
export function countBookablePrivateSessions(
  availableSlots: BookableTimeSlot[],
  durationMinutes: number,
  cartSlots: BookableTimeSlot[] = [],
): number {
  if (availableSlots.length === 0 || durationMinutes <= 0) return 0;

  const freeByDay = getFreeClampedIntervalsByDay(availableSlots, cartSlots);
  let totalBookable = 0;

  for (const intervals of freeByDay.values()) {
    for (const iv of intervals) {
      let t = Math.ceil(iv.start / SLOT_STEP_MIN) * SLOT_STEP_MIN;
      while (t + durationMinutes <= iv.end) {
        totalBookable += 1;
        t = Math.ceil((t + durationMinutes) / SLOT_STEP_MIN) * SLOT_STEP_MIN;
      }
    }
  }

  return totalBookable;
}

/**
 * Computes the bookable private-instruction windows that can actually fulfill
 * at least one configured pricing package (accounting for each package's
 * `durationMinutes` and `sessionCount`). Returns `[]` when no packages are
 * configured or when none of the configured packages have enough open slots.
 */
export function getBookablePrivateSchedule(
  availableSlots: BookableTimeSlot[],
  pricingOptions: Array<{ durationMinutes?: number; sessionCount?: number }>,
  cartSlots: BookableTimeSlot[] = [],
): Array<{ date: string; startTime: string; endTime: string }> {
  if (availableSlots.length === 0 || pricingOptions.length === 0) {
    return [];
  }

  const bookableDurations: number[] = [];
  for (const pkg of pricingOptions) {
    const rawDuration = Number(pkg.durationMinutes);
    const durationMin =
      Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : 60;
    const rawSessions = Number(pkg.sessionCount);
    const requiredSessions =
      Number.isFinite(rawSessions) && rawSessions > 0
        ? Math.floor(rawSessions)
        : 1;
    if (
      countBookablePrivateSessions(availableSlots, durationMin, cartSlots) >=
      requiredSessions
    ) {
      bookableDurations.push(durationMin);
    }
  }

  if (bookableDurations.length === 0) {
    return [];
  }

  return getBookablePrivateWindows(
    availableSlots,
    Math.min(...bookableDurations),
    cartSlots,
  );
}
