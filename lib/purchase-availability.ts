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
  selectionLabel = "Please select a session from the dropdown above",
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
  date: Date;
  startTime: string; // "HH:mm"
  endTime: string; // "HH:mm"
}

const CALENDAR_START_MIN = 8 * 60;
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

  const byDay = new Map<string, Array<{ start: number; end: number }>>();
  for (const slot of availableSlots) {
    const key = localDateKey(slot.date);
    const list = byDay.get(key) ?? [];
    list.push({
      start: parseTimeToMinutes(slot.startTime),
      end: parseTimeToMinutes(slot.endTime),
    });
    byDay.set(key, list);
  }

  const cartByDay = new Map<string, Array<{ start: number; end: number }>>();
  for (const slot of cartSlots) {
    const key = localDateKey(slot.date);
    const list = cartByDay.get(key) ?? [];
    list.push({
      start: parseTimeToMinutes(slot.startTime),
      end: parseTimeToMinutes(slot.endTime),
    });
    cartByDay.set(key, list);
  }

  let totalBookable = 0;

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

    for (const iv of free) {
      const clampedStart = Math.max(iv.start, CALENDAR_START_MIN);
      const clampedEnd = Math.min(iv.end, CALENDAR_END_MIN);
      let t = Math.ceil(clampedStart / SLOT_STEP_MIN) * SLOT_STEP_MIN;
      while (t + durationMinutes <= clampedEnd) {
        totalBookable += 1;
        t = Math.ceil((t + durationMinutes) / SLOT_STEP_MIN) * SLOT_STEP_MIN;
      }
    }
  }

  return totalBookable;
}
