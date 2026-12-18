import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import {
  normalizeDateString,
  parseSchedule,
  type SessionDate,
} from "@/lib/session-schedule";

export const BUSINESS_TIMEZONE = "America/New_York";
export const DEFAULT_CALENDAR_RESET_MONTH = 11; // November
export const DEFAULT_CALENDAR_RESET_DAY = 1; // 1st

function getMaxDaysForMonth(month: number, year?: number): number {
  const safeMonth = Math.min(12, Math.max(1, Math.trunc(month)));
  if (year !== undefined) {
    return new Date(Date.UTC(year, safeMonth, 0)).getUTCDate();
  }
  const days = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return days[safeMonth - 1] ?? 31;
}

function formatDateKey(year: number, month: number, day: number): string {
  const clampedDay = Math.min(
    Math.max(1, Math.trunc(day)),
    getMaxDaysForMonth(month, year),
  );
  return `${year}-${String(month).padStart(2, "0")}-${String(clampedDay).padStart(2, "0")}`;
}

/**
 * Returns the active annual cutoff date ("YYYY-MM-DD" in America/New_York).
 * Once the configured reset month/day is reached in the current Eastern year,
 * the cutoff advances to that date and hides earlier sessions from previous cycles.
 */
export function getActiveCutoffDateKey(
  resetMonth: number = DEFAULT_CALENDAR_RESET_MONTH,
  resetDay: number = DEFAULT_CALENDAR_RESET_DAY,
  referenceDate: Date = new Date(),
): string {
  const safeMonth = Math.min(12, Math.max(1, Math.trunc(resetMonth)));
  const safeDay = Math.min(
    getMaxDaysForMonth(safeMonth),
    Math.max(1, Math.trunc(resetDay)),
  );
  const todayStr = formatInTimeZone(
    referenceDate,
    BUSINESS_TIMEZONE,
    "yyyy-MM-dd",
  );
  const [curYear, curMonth, curDay] = todayStr.split("-").map(Number);
  const thisYearResetDay = Math.min(
    safeDay,
    getMaxDaysForMonth(safeMonth, curYear),
  );

  const hasPassedThisYear =
    curMonth > safeMonth ||
    (curMonth === safeMonth && curDay >= thisYearResetDay);

  const cutoffYear = hasPassedThisYear ? curYear : curYear - 1;
  return formatDateKey(cutoffYear, safeMonth, safeDay);
}

/**
 * Returns true if a program session should be visible given the active cutoff date.
 * - If the session has scheduled dates, keep it when AT LEAST ONE date is >= cutoffDateKey
 *   (so repeating/multi-day sessions that extend past the cutoff stay visible).
 * - Otherwise fall back to comparing endDate (or startDate) in America/New_York.
 */
export function isSessionOnOrAfterCutoff(
  session: {
    schedule?: unknown;
    endDate?: Date | string | null;
    startDate?: Date | string | null;
  },
  cutoffDateKey: string,
): boolean {
  const schedule = parseSchedule(session.schedule);
  if (schedule && schedule.length > 0) {
    return schedule.some(
      (slot) => normalizeDateString(slot.date) >= cutoffDateKey,
    );
  }

  const fallbackRaw = session.endDate ?? session.startDate;
  if (!fallbackRaw) return true;
  if (typeof fallbackRaw === "string") {
    const trimmed = fallbackRaw.trim();
    // Date-only ("YYYY-MM-DD") or UTC midnight ("YYYY-MM-DDT00:00:00.000Z") represents
    // a calendar date — don't shift it -1 day into America/New_York.
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed) || /T00:00:00(?:\.000)?Z$/i.test(trimmed)) {
      return trimmed.slice(0, 10) >= cutoffDateKey;
    }
  }
  const fallbackDate =
    fallbackRaw instanceof Date ? fallbackRaw : new Date(fallbackRaw);
  if (Number.isNaN(fallbackDate.getTime())) return true;
  const iso = fallbackDate.toISOString();
  if (iso.endsWith("T00:00:00.000Z")) {
    return iso.slice(0, 10) >= cutoffDateKey;
  }

  const fallbackKey = formatInTimeZone(
    fallbackDate,
    BUSINESS_TIMEZONE,
    "yyyy-MM-dd",
  );
  return fallbackKey >= cutoffDateKey;
}

/**
 * Filters a series schedule down to slots whose start time is strictly in the future
 * in America/New_York.
 */
export function filterFutureScheduleSlots(
  schedule: SessionDate[] | null,
  referenceDate: Date = new Date(),
): SessionDate[] | null {
  if (!schedule || schedule.length === 0) return schedule;
  return schedule.filter((slot) => {
    const dateKey = normalizeDateString(slot.date);
    const slotStart = fromZonedTime(
      `${dateKey} ${slot.startTime}`,
      BUSINESS_TIMEZONE,
    );
    return !Number.isNaN(slotStart.getTime()) && slotStart > referenceDate;
  });
}
