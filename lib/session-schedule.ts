/**
 * Session Schedule Types and Helpers
 *
 * Defines the structure for the new individual date/time schedule format.
 */

import { fromZonedTime } from "date-fns-tz";

/**
 * Normalize a date value (either "YYYY-MM-DD" or ISO string) to "YYYY-MM-DD".
 */
export function normalizeDateString(dateStr: string): string {
  if (!dateStr) return "";
  return dateStr.includes("T") ? dateStr.split("T")[0] : dateStr;
}

/**
 * Return the next calendar day ("YYYY-MM-DD") for a given "YYYY-MM-DD" date string.
 */
export function nextCalendarDate(dateStr: string): string {
  const normalized = normalizeDateString(dateStr);
  const [y, m, d] = normalized.split("-").map(Number);
  if (Number.isNaN(y) || Number.isNaN(m) || Number.isNaN(d)) return normalized;
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

/**
 * Convert a calendar date ("YYYY-MM-DD") and wall-clock time ("HH:mm" or "HH:mm:ss",
 * including "24:00" / "24:00:00" for end-of-day midnight) to a UTC Date in the target timezone.
 *
 * NOTE: date-fns-tz treats "YYYY-MM-DD 24:00:00" as 00:00:00 of the SAME day,
 * so "24:00" MUST be normalized to next day "00:00:00".
 */
export function zonedSlotTimeToUtc(
  dateStr: string,
  timeStr: string,
  timeZone: string = "America/New_York",
): Date {
  const normalizedDate = normalizeDateString(dateStr);
  const trimmedTime = String(timeStr).trim();
  if (trimmedTime === "24:00" || trimmedTime === "24:00:00") {
    return fromZonedTime(`${nextCalendarDate(normalizedDate)} 00:00:00`, timeZone);
  }
  const timeWithSeconds =
    trimmedTime.length === 5 ? `${trimmedTime}:00` : trimmedTime;
  return fromZonedTime(`${normalizedDate} ${timeWithSeconds}`, timeZone);
}

/**
 * Parse an ISO date string (YYYY-MM-DD) into a Date that represents that
 * calendar day in America/New_York.
 *
 * We anchor the moment at 12:00 UTC. Noon UTC is always the same calendar
 * day in any timezone from UTC-11 through UTC+11 (including ET, which is
 * UTC-4/-5). Anchoring at midnight (either local- or UTC-midnight) breaks
 * when the runtime timezone differs from America/New_York: e.g. on a UTC
 * server, `new Date(2025, 3, 14)` is 2025-04-14T00:00Z, which formats as
 * Apr 13 in America/New_York — the off-by-one bug.
 *
 * @param isoDate Date string in YYYY-MM-DD format
 */
export function parseLocalDate(isoDate: string): Date {
  return new Date(`${normalizeDateString(isoDate)}T12:00:00Z`);
}

/**
 * Format a "YYYY-MM-DD" date string cleanly in America/New_York (e.g., "Jun 15, 2026").
 */
export function formatSlotDateDisplay(isoDate: string): string {
  const normalized = normalizeDateString(isoDate);
  if (!normalized) return "";
  const date = parseLocalDate(normalized);
  if (Number.isNaN(date.getTime())) return isoDate;
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "America/New_York",
  });
}

/**
 * Compute the exact earliest start Date (UTC instant) of a session in America/New_York.
 * Uses the chronologically earliest slot in `schedule` JSON if present; otherwise falls
 * back to `fallbackStartDate` (if string "YYYY-MM-DD", treated as start of day in ET).
 */
export function getSessionStartDateTime(
  scheduleJson: unknown,
  fallbackStartDate?: Date | string | null,
): Date | null {
  const schedule = parseSchedule(scheduleJson);
  if (schedule && schedule.length > 0) {
    let earliest: Date | null = null;
    for (const slot of schedule) {
      const dateStr = normalizeDateString(slot.date);
      if (!dateStr || !slot.startTime) continue;
      const dt = fromZonedTime(
        `${dateStr} ${slot.startTime}`,
        "America/New_York",
      );
      if (!Number.isNaN(dt.getTime()) && (!earliest || dt < earliest)) {
        earliest = dt;
      }
    }
    if (earliest) return earliest;
  }

  if (!fallbackStartDate) return null;
  if (fallbackStartDate instanceof Date) {
    if (Number.isNaN(fallbackStartDate.getTime())) return null;
    const iso = fallbackStartDate.toISOString();
    if (iso.endsWith("T00:00:00.000Z")) {
      return fromZonedTime(`${iso.slice(0, 10)} 00:00`, "America/New_York");
    }
    return fallbackStartDate;
  }
  const str = String(fallbackStartDate).trim();
  const dateOnlyMatch = str.match(/^(\d{4}-\d{2}-\d{2})(?:T00:00:00(?:\.0+)?Z)?$/);
  if (dateOnlyMatch) {
    return fromZonedTime(`${dateOnlyMatch[1]} 00:00`, "America/New_York");
  }
  const parsed = new Date(str);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Check if a session has already started relative to `now` in America/New_York.
 */
export function hasSessionStarted(
  scheduleJson: unknown,
  fallbackStartDate?: Date | string | null,
  now: Date = new Date(),
): boolean {
  const startDt = getSessionStartDateTime(scheduleJson, fallbackStartDate);
  if (!startDt) return false;
  return now > startDt;
}

/** Sentinel capacity value meaning unlimited spots (∞). */
export const UNLIMITED_CAPACITY = 0;

/** Returns true when a capacity value represents unlimited spots (0). */
export function isUnlimitedCapacity(cap: number | null | undefined): boolean {
  return cap === UNLIMITED_CAPACITY;
}

/** Format a capacity number for display ("∞" when unlimited). */
export function formatCapacityDisplay(cap: number | null | undefined): string {
  return isUnlimitedCapacity(cap) ? "∞" : String(cap ?? 0);
}

/**
 * Resolve the effective max capacity for a specific schedule slot (0 = unlimited).
 * Precedence: per-slot override -> (for series: program.seriesCapacityPerSlot) -> session.capacity.
 */
export function resolveSlotCapacity(params: {
  slotCapacity?: number | null;
  isSeries?: boolean;
  seriesCapacityPerSlot?: number | null;
  sessionCapacity: number;
}): number {
  if (
    typeof params.slotCapacity === "number" &&
    Number.isInteger(params.slotCapacity) &&
    params.slotCapacity >= 0
  ) {
    return params.slotCapacity;
  }
  if (
    params.isSeries &&
    typeof params.seriesCapacityPerSlot === "number" &&
    Number.isInteger(params.seriesCapacityPerSlot) &&
    params.seriesCapacityPerSlot >= 0
  ) {
    return params.seriesCapacityPerSlot;
  }
  return params.sessionCapacity;
}

/**
 * Individual session date and time
 */
export interface SessionDate {
  /** Date in ISO format (YYYY-MM-DD) */
  date: string;
  /** Start time in 24h format "HH:MM" (e.g., "09:00") */
  startTime: string;
  /** End time in 24h format "HH:MM" (e.g., "10:00") */
  endTime: string;
  /** Optional per-date capacity override (0 = unlimited, >= 1 = finite) */
  capacity?: number;
}

/**
 * The schedule configuration for a program session.
 * Array of individual session dates with times.
 */
export type ProgramSessionSchedule = SessionDate[];

/**
 * Convert 24h time to 12h format with AM/PM.
 * @param time24 Time in "HH:MM" format
 * @returns Time in "h:MM AM/PM" format
 */
export function formatTime12h(time24: string): string {
  const [hoursStr, minutes] = time24.split(":");
  const hours = parseInt(hoursStr, 10);
  if (Number.isNaN(hours) || minutes === undefined) return time24;
  const normalizedHours = ((hours % 24) + 24) % 24;
  const period = normalizedHours >= 12 ? "PM" : "AM";
  const hours12 = normalizedHours % 12 || 12;
  return `${hours12}:${minutes} ${period}`;
}

/**
 * Format a session date for display.
 * @param sessionDate The session date and time
 * @returns Formatted string like "Mon, Apr 14, 2025 - 9:00 AM - 10:00 AM"
 */
export function formatSessionDate(sessionDate: SessionDate): string {
  const date = parseLocalDate(sessionDate.date);
  const startTime = formatTime12h(sessionDate.startTime);
  const endTime = formatTime12h(sessionDate.endTime);
  
  const dayName = date.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'America/New_York' });
  const monthDayYear = date.toLocaleDateString('en-US', { 
    month: 'short', 
    day: 'numeric', 
    year: 'numeric',
    timeZone: 'America/New_York'
  });
  
  return `${dayName}, ${monthDayYear} - ${startTime} - ${endTime}`;
}

/**
 * Format a session date in short format.
 * @param sessionDate The session date and time
 * @returns Formatted string like "Mon, Apr 14 - 9:00-10:00 AM"
 */
export function formatSessionDateShort(sessionDate: SessionDate): string {
  const date = parseLocalDate(sessionDate.date);
  const startTime = formatTime12h(sessionDate.startTime);
  const endTime = formatTime12h(sessionDate.endTime);
  
  const dayName = date.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'America/New_York' });
  const monthDay = date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' });
  
  return `${dayName}, ${monthDay} - ${startTime}-${endTime}`;
}

/**
 * Parse JSON string to ProgramSessionSchedule, with fallback.
 */
export function parseSchedule(scheduleJson: unknown): ProgramSessionSchedule | null {
  if (!scheduleJson) return null;
  
  // If already an array, validate and return
  if (Array.isArray(scheduleJson)) {
    const isValid = scheduleJson.every(item => 
      typeof item === 'object' && 
      item !== null &&
      typeof (item as SessionDate).date === 'string' &&
      typeof (item as SessionDate).startTime === 'string' &&
      typeof (item as SessionDate).endTime === 'string'
    );
    
    return isValid ? scheduleJson as ProgramSessionSchedule : null;
  }
  
  // If string, try to parse
  if (typeof scheduleJson === 'string') {
    try {
      const parsed = JSON.parse(scheduleJson);
      if (Array.isArray(parsed)) {
        return parseSchedule(parsed);
      }
    } catch {
      return null;
    }
  }
  
  return null;
}

/**
 * Stringify ProgramSessionSchedule to JSON.
 */
export function stringifySchedule(schedule: ProgramSessionSchedule): string {
  return JSON.stringify(schedule);
}

/**
 * Format a full schedule for display.
 * @param schedule The session schedule
 * @param maxSessions Maximum number of sessions to display (default: all)
 * @returns Array of formatted session dates
 */
export function formatScheduleDates(
  schedule: ProgramSessionSchedule | null,
  maxSessions?: number
): string[] {
  if (!schedule || schedule.length === 0) return [];
  
  const sessions = maxSessions ? schedule.slice(0, maxSessions) : schedule;
  return sessions.map(formatSessionDate);
}

/**
 * Get the first and last date from a schedule.
 * @param schedule The session schedule
 * @returns Object with firstDate and lastDate, or null if no schedule
 */
export function getScheduleDateRange(schedule: ProgramSessionSchedule | null): {
  firstDate: Date;
  lastDate: Date;
} | null {
  if (!schedule || schedule.length === 0) return null;
  
  // Sort by date
  const sortedSchedule = [...schedule].sort((a, b) =>
    parseLocalDate(a.date).getTime() - parseLocalDate(b.date).getTime()
  );

  return {
    firstDate: parseLocalDate(sortedSchedule[0].date),
    lastDate: parseLocalDate(sortedSchedule[sortedSchedule.length - 1].date),
  };
}

/**
 * Count total sessions in schedule.
 */
export function countSessions(schedule: ProgramSessionSchedule | null): number {
  return schedule?.length || 0;
}

/**
 * Get summary text for a schedule.
 * @param schedule The session schedule
 * @returns Summary like "5 sessions: Mon Apr 14, 2025 - Mon May 12, 2025"
 */
export function getScheduleSummary(schedule: ProgramSessionSchedule | null): string {
  const sessionCount = countSessions(schedule);
  
  if (sessionCount === 0) {
    return "No sessions scheduled";
  }
  
  const dateRange = getScheduleDateRange(schedule);
  if (!dateRange) {
    return `${sessionCount} session${sessionCount !== 1 ? 's' : ''}`;
  }
  
  const startDateStr = dateRange.firstDate.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'America/New_York'
  });
  
  const endDateStr = dateRange.lastDate.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'America/New_York'
  });
  
  return `${sessionCount} session${sessionCount !== 1 ? 's' : ''}: ${startDateStr} - ${endDateStr}`;
}
