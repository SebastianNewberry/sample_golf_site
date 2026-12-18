"use client";

import React, { useEffect, useRef, useState } from "react";
import { SessionDate, formatTime12h } from "@/lib/session-schedule";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";

interface SessionCalendarProps {
  schedule: SessionDate[] | null;
  hideSessionCount?: boolean;
  embedded?: boolean;
  /** Group availability cleanly by date with compact time ranges underneath (ideal for private instruction). */
  compactByDate?: boolean;
}

export function SessionCalendar({
  schedule,
  hideSessionCount,
  embedded = false,
  compactByDate = false,
}: SessionCalendarProps) {
  const [pinnedDateKey, setPinnedDateKey] = useState<string | null>(null);
  const [hoveredDateKey, setHoveredDateKey] = useState<string | null>(null);
  const lastPointerTypeRef = useRef<string>("mouse");

  useEffect(() => {
    if (!pinnedDateKey && !hoveredDateKey) return;
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Element | null;
      const clickedDayEl = target?.closest?.("[data-session-day]");
      const clickedDateKey =
        clickedDayEl?.getAttribute("data-session-day") ?? null;
      if (clickedDateKey !== pinnedDateKey) {
        setPinnedDateKey(null);
      }
      if (clickedDateKey !== hoveredDateKey) {
        setHoveredDateKey(null);
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [pinnedDateKey, hoveredDateKey]);

  const chromeClass = embedded
    ? "relative overflow-visible p-3"
    : "mt-4 bg-white border border-gray-200 rounded-lg p-3 shadow-sm relative overflow-visible";

  if (!schedule || schedule.length === 0) {
    return (
      <div className={chromeClass}>
        {!embedded && (
          <h3 className="text-sm font-bold text-gray-700 mb-3 uppercase tracking-wide">
            Session Schedule
          </h3>
        )}
        <div className="p-3 text-center text-gray-500 text-sm font-medium">
          No Sessions Yet
        </div>
      </div>
    );
  }


  // Parse dates from schedule anchored at noon UTC so America/New_York formatting
  // is identical on UTC SSR servers and all browser timezones
  const sessionDates = schedule.map((s) => {
    const dateKey = s.date.includes("T") ? s.date.split("T")[0] : s.date;
    const date = new Date(`${dateKey}T12:00:00Z`);

    return {
      date,
      dateKey,
      startTime: s.startTime,
      endTime: s.endTime,
    };
  });

  // Get date range
  const sortedDates = [...sessionDates].sort((a, b) =>
    a.dateKey.localeCompare(b.dateKey),
  );
  const [minY, minM] = sortedDates[0].dateKey.split("-").map(Number);
  const [maxY, maxM] = sortedDates[sortedDates.length - 1].dateKey
    .split("-")
    .map(Number);

  // Generate months between min and max date (using year/month tuples anchored at noon UTC)
  const months: Array<{ year: number; month: number }> = [];
  let cursorY = minY;
  let cursorM = minM - 1; // 0-indexed
  const endM = maxM - 1;
  while (cursorY < maxY || (cursorY === maxY && cursorM <= endM)) {
    months.push({ year: cursorY, month: cursorM });
    cursorM++;
    if (cursorM > 11) {
      cursorM = 0;
      cursorY++;
    }
  }

  const getDaysInMonth = (year: number, month: number): number => {
    return new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  };

  const getFirstDayOfMonth = (year: number, month: number): number => {
    return new Date(Date.UTC(year, month, 1)).getUTCDay();
  };

  const getSessionsForDateKey = (dateKey: string) => {
    return sessionDates.filter((s) => s.dateKey === dateKey);
  };

  const toMinutes = (hhmm: string) => {
    const [h, m] = hhmm.split(":").map(Number);
    return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
  };

  const getMergedTimeRanges = (
    slots: { startTime: string; endTime: string }[],
  ) => {
    if (slots.length === 0) return [];
    const sorted = [...slots].sort(
      (a, b) => toMinutes(a.startTime) - toMinutes(b.startTime),
    );
    const ranges: { start: string; end: string }[] = [];
    let currentStart = sorted[0].startTime;
    let currentEnd = sorted[0].endTime;
    for (let i = 1; i < sorted.length; i++) {
      if (toMinutes(sorted[i].startTime) <= toMinutes(currentEnd)) {
        if (toMinutes(sorted[i].endTime) > toMinutes(currentEnd)) {
          currentEnd = sorted[i].endTime;
        }
      } else {
        ranges.push({ start: currentStart, end: currentEnd });
        currentStart = sorted[i].startTime;
        currentEnd = sorted[i].endTime;
      }
    }
    ranges.push({ start: currentStart, end: currentEnd });
    return ranges;
  };

  const scheduleSpansYears = minY !== maxY;

  // --- Build coalesced weekly-run schedule summary (for private instruction) ---
  // Groups dates on the same weekday that fall in consecutive weeks (+7 days)
  // AND share the exact same merged open time windows. Any skipped week or
  // partially booked day breaks the run and displays its own exact times.
  const compactEntries = (() => {
    if (!compactByDate) return [];

    const byDate = new Map<
      string,
      { date: Date; slots: Array<{ startTime: string; endTime: string }> }
    >();
    for (const s of sortedDates) {
      const existing = byDate.get(s.dateKey);
      if (existing) {
        existing.slots.push({ startTime: s.startTime, endTime: s.endTime });
      } else {
        byDate.set(s.dateKey, {
          date: s.date,
          slots: [{ startTime: s.startTime, endTime: s.endTime }],
        });
      }
    }

    type DayRecord = {
      dateKey: string;
      year: number;
      dayNumber: number;
      weekday: number;
      weekdayName: string;
      date: Date;
      timeSignature: string;
      timeRanges: string[];
    };

    const byWeekday = new Map<number, DayRecord[]>();
    for (const [dateKey, entry] of byDate.entries()) {
      const [y, m, d] = dateKey.split("-").map(Number);
      const utcMs = Date.UTC(y, m - 1, d);
      const dayNumber = Math.floor(utcMs / 86_400_000);
      const weekday = new Date(utcMs).getUTCDay();
      const weekdayName = entry.date.toLocaleDateString("en-US", {
        weekday: "long",
        timeZone: "America/New_York",
      });
      const merged = getMergedTimeRanges(entry.slots);
      const timeSignature = merged
        .map((r) => `${toMinutes(r.start)}-${toMinutes(r.end)}`)
        .join("|");
      const timeRanges = merged.map(
        (r) => `${formatTime12h(r.start)} – ${formatTime12h(r.end)}`,
      );

      const list = byWeekday.get(weekday) ?? [];
      list.push({
        dateKey,
        year: y,
        dayNumber,
        weekday,
        weekdayName,
        date: entry.date,
        timeSignature,
        timeRanges,
      });
      byWeekday.set(weekday, list);
    }

    const formatShortDate = (d: Date, includeYear: boolean) =>
      d.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        ...(includeYear ? { year: "numeric" } : {}),
        timeZone: "America/New_York",
      });

    type CoalescedRun = {
      key: string;
      firstDateKey: string;
      heading: string;
      dateRangeLabel: string | null;
      timeRanges: string[];
    };

    const runs: CoalescedRun[] = [];

    for (const dayList of byWeekday.values()) {
      dayList.sort((a, b) => a.dayNumber - b.dayNumber);

      let runStartIdx = 0;
      while (runStartIdx < dayList.length) {
        let runEndIdx = runStartIdx;
        while (
          runEndIdx + 1 < dayList.length &&
          dayList[runEndIdx + 1].dayNumber - dayList[runEndIdx].dayNumber ===
            7 &&
          dayList[runEndIdx + 1].timeSignature ===
            dayList[runStartIdx].timeSignature
        ) {
          runEndIdx++;
        }

        const first = dayList[runStartIdx];
        const last = dayList[runEndIdx];
        const count = runEndIdx - runStartIdx + 1;

        if (count > 1) {
          const includeYear = scheduleSpansYears || first.year !== last.year;
          runs.push({
            key: `${first.dateKey}_${last.dateKey}`,
            firstDateKey: first.dateKey,
            heading: `${first.weekdayName}s`,
            dateRangeLabel: `${formatShortDate(first.date, includeYear)} – ${formatShortDate(last.date, includeYear)}`,
            timeRanges: first.timeRanges,
          });
        } else {
          const singleLabel = first.date.toLocaleDateString("en-US", {
            weekday: "short",
            month: "short",
            day: "numeric",
            ...(scheduleSpansYears ? { year: "numeric" } : {}),
            timeZone: "America/New_York",
          });
          runs.push({
            key: first.dateKey,
            firstDateKey: first.dateKey,
            heading: singleLabel,
            dateRangeLabel: null,
            timeRanges: first.timeRanges,
          });
        }

        runStartIdx = runEndIdx + 1;
      }
    }

    runs.sort((a, b) => a.firstDateKey.localeCompare(b.firstDateKey));
    return runs;
  })();

  // --- Build grouped schedule summary (merges adjacent same-day slots & splits non-consecutive weeks) ---
  const { groupedSchedule, mergedSessionCount } = (() => {
    const byDate = new Map<
      string,
      { date: Date; slots: Array<{ startTime: string; endTime: string }> }
    >();
    for (const s of sortedDates) {
      const existing = byDate.get(s.dateKey);
      if (existing) {
        existing.slots.push({ startTime: s.startTime, endTime: s.endTime });
      } else {
        byDate.set(s.dateKey, {
          date: s.date,
          slots: [{ startTime: s.startTime, endTime: s.endTime }],
        });
      }
    }

    type MergedOccurrence = {
      dateKey: string;
      dayNumber: number;
      date: Date;
      dayName: string;
      timeRange: string;
    };

    const byDayTime = new Map<string, MergedOccurrence[]>();
    let totalMerged = 0;

    for (const [dateKey, entry] of byDate.entries()) {
      const [y, m, d] = dateKey.split("-").map(Number);
      const dayNumber = Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
      const dayName = entry.date.toLocaleDateString("en-US", {
        weekday: "long",
        timeZone: "America/New_York",
      });
      const mergedRanges = getMergedTimeRanges(entry.slots);
      totalMerged += mergedRanges.length;

      for (const r of mergedRanges) {
        const timeRange = `${formatTime12h(r.start)} - ${formatTime12h(r.end)}`;
        const key = `${dayName}-${timeRange}`;
        const list = byDayTime.get(key) ?? [];
        list.push({ dateKey, dayNumber, date: entry.date, dayName, timeRange });
        byDayTime.set(key, list);
      }
    }

    const formatDateShort = (d: Date, includeYear: boolean) =>
      d.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        ...(includeYear ? { year: "numeric" } : {}),
        timeZone: "America/New_York",
      });

    const result: Array<{
      firstDateKey: string;
      dayLabel: string;
      timeRange: string;
      dateRange: string;
      count: number;
    }> = [];

    for (const occurrences of byDayTime.values()) {
      occurrences.sort((a, b) => a.dayNumber - b.dayNumber);
      let startIdx = 0;
      while (startIdx < occurrences.length) {
        let endIdx = startIdx;
        while (
          endIdx + 1 < occurrences.length &&
          occurrences[endIdx + 1].dayNumber - occurrences[endIdx].dayNumber === 7
        ) {
          endIdx++;
        }
        const first = occurrences[startIdx];
        const last = occurrences[endIdx];
        const runCount = endIdx - startIdx + 1;
        const dateRangeStr =
          runCount > 1
            ? `${formatDateShort(first.date, scheduleSpansYears)} - ${formatDateShort(last.date, scheduleSpansYears)}`
            : formatDateShort(first.date, scheduleSpansYears);

        result.push({
          firstDateKey: first.dateKey,
          dayLabel: runCount > 1 ? `${first.dayName}s` : first.dayName,
          timeRange: first.timeRange,
          dateRange: dateRangeStr,
          count: runCount,
        });
        startIdx = endIdx + 1;
      }
    }

    result.sort((a, b) => a.firstDateKey.localeCompare(b.firstDateKey));
    return { groupedSchedule: result, mergedSessionCount: totalMerged };
  })();

  return (
    <TooltipProvider disableHoverableContent>
      <div className={chromeClass}>
        {!embedded && (
          <h3 className="text-sm font-bold text-gray-700 mb-3 uppercase tracking-wide">
            Session Schedule
          </h3>
        )}

      <div
        className={
          months.length >= 3
            ? "grid grid-cols-2 min-[500px]:grid-cols-3 gap-2 overflow-visible max-w-[300px] min-[500px]:max-w-[460px] mx-auto lg:mx-0 lg:grid-cols-2 lg:max-w-none"
            : "grid grid-cols-2 gap-2 overflow-visible max-w-[300px] mx-auto lg:mx-0 lg:max-w-none"
        }
      >
        {months.map(({ year, month }, monthIndex) => {
          const daysInMonth = getDaysInMonth(year, month);
          const firstDay = getFirstDayOfMonth(year, month);

          const monthAnchor = new Date(Date.UTC(year, month, 15, 12, 0, 0));
          const monthName = monthAnchor.toLocaleDateString("en-US", {
            month: "short",
            timeZone: "America/New_York",
          });

          const calendarDays: Array<{
            dayNum: number;
            dateKey: string;
            anchor: Date;
          } | null> = [];
          for (let i = 0; i < firstDay; i++) {
            calendarDays.push(null);
          }
          for (let i = 1; i <= daysInMonth; i++) {
            const dateKey = `${year}-${String(month + 1).padStart(2, "0")}-${String(i).padStart(2, "0")}`;
            calendarDays.push({
              dayNum: i,
              dateKey,
              anchor: new Date(`${dateKey}T12:00:00Z`),
            });
          }

          return (
            <div
              key={monthIndex}
              className="border border-gray-200 rounded-lg w-full overflow-visible"
            >
              <div className="bg-green-600 text-white px-1 py-1 text-center rounded-t-lg">
                <span className="text-xs font-bold">
                  {monthName} {year}
                </span>
              </div>

              <div className="grid grid-cols-7 bg-gray-100 overflow-visible">
                {["S", "M", "T", "W", "T", "F", "S"].map((day, idx) => (
                  <div
                    key={idx}
                    className="aspect-square flex items-center justify-center text-[8px] font-semibold text-gray-600 border-b border-gray-200"
                  >
                    {day}
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-7 gap-px bg-gray-200 p-0.5 rounded-b-lg overflow-visible">
                {calendarDays.map((day, dayIndex) => {
                  if (!day) {
                    return (
                      <div
                        key={dayIndex}
                        className="aspect-square bg-gray-50"
                      />
                    );
                  }

                  const sessions = getSessionsForDateKey(day.dateKey);
                  const isSessionDate = sessions.length > 0;
                  const ranges = getMergedTimeRanges(sessions);
                  const isOpen =
                    isSessionDate &&
                    (pinnedDateKey === day.dateKey ||
                      hoveredDateKey === day.dateKey);

                  return (
                    <Tooltip key={dayIndex} open={isOpen} delayDuration={0}>
                      <TooltipTrigger asChild>
                        <div
                          data-session-day={
                            isSessionDate ? day.dateKey : undefined
                          }
                          role={isSessionDate ? "button" : undefined}
                          tabIndex={isSessionDate ? 0 : undefined}
                          aria-label={
                            isSessionDate
                              ? `${day.anchor.toLocaleDateString("en-US", {
                                  weekday: "short",
                                  month: "short",
                                  day: "numeric",
                                  timeZone: "America/New_York",
                                })}: ${ranges
                                  .map(
                                    (r) =>
                                      `${formatTime12h(r.start)} to ${formatTime12h(r.end)}`,
                                  )
                                  .join(", ")}`
                              : undefined
                          }
                          className={`aspect-square flex items-center justify-center text-[10px] rounded-sm transition-all relative group select-none ${
                            isSessionDate
                              ? "bg-green-500 text-white font-semibold cursor-pointer hover:bg-green-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-700"
                              : "bg-white text-gray-700"
                          }`}
                          onPointerEnter={(e) => {
                            if (isSessionDate && e.pointerType === "mouse") {
                              setHoveredDateKey(day.dateKey);
                            }
                          }}
                          onPointerLeave={(e) => {
                            if (e.pointerType === "mouse") {
                              setHoveredDateKey((prev) =>
                                prev === day.dateKey ? null : prev,
                              );
                              setPinnedDateKey((prev) =>
                                prev === day.dateKey ? null : prev,
                              );
                            }
                          }}
                          onFocus={() => {
                            if (isSessionDate) {
                              setHoveredDateKey(day.dateKey);
                            }
                          }}
                          onBlur={() => {
                            setHoveredDateKey((prev) =>
                              prev === day.dateKey ? null : prev,
                            );
                            setPinnedDateKey((prev) =>
                              prev === day.dateKey ? null : prev,
                            );
                          }}
                          onKeyDown={(e) => {
                            if (!isSessionDate) return;
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              if (isOpen) {
                                setHoveredDateKey(null);
                                setPinnedDateKey(null);
                              } else {
                                setPinnedDateKey(day.dateKey);
                              }
                            } else if (e.key === "Escape") {
                              setHoveredDateKey(null);
                              setPinnedDateKey(null);
                            }
                          }}
                          onPointerDown={(e) => {
                            lastPointerTypeRef.current = e.pointerType;
                          }}
                          onClick={(e) => {
                            if (!isSessionDate) return;
                            const isTouchOrNoHover =
                              lastPointerTypeRef.current !== "mouse" ||
                              (typeof window !== "undefined" &&
                                window.matchMedia("(hover: none)").matches);
                            if (!isTouchOrNoHover) return;
                            e.stopPropagation();
                            setHoveredDateKey(null);
                            setPinnedDateKey((prev) =>
                              prev === day.dateKey ? null : day.dateKey,
                            );
                          }}
                        >
                          {day.dayNum}
                        </div>
                      </TooltipTrigger>
                      {isSessionDate && (
                        <TooltipContent
                          sideOffset={12}
                          className="bg-gray-900 text-white text-xs border-none max-w-[200px] pointer-events-none"
                        >
                          <div className="font-semibold mb-1">
                            {day.anchor.toLocaleDateString("en-US", {
                              weekday: "short",
                              month: "short",
                              day: "numeric",
                              timeZone: "America/New_York",
                            })}
                          </div>
                          <div className="space-y-0.5">
                            {ranges.map((range, idx) => (
                              <div key={idx}>
                                {formatTime12h(range.start)} -{" "}
                                {formatTime12h(range.end)}
                              </div>
                            ))}
                          </div>
                        </TooltipContent>
                      )}
                    </Tooltip>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      {/* Schedule Summary */}
      <div className="mt-3 pt-3 border-t border-gray-100">
        {!hideSessionCount && (
          <p className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-2">
            {mergedSessionCount} Session{mergedSessionCount !== 1 ? "s" : ""}
          </p>
        )}
        {compactByDate ? (
          <div className="max-h-56 overflow-y-auto pr-1 divide-y divide-gray-100">
            {compactEntries.map((entry) => (
              <div key={entry.key} className="py-1.5 first:pt-0 last:pb-0">
                <p className="text-xs font-semibold text-gray-800 leading-snug">
                  {entry.heading}
                  {entry.dateRangeLabel && (
                    <span className="font-normal text-gray-500">
                      {" "}
                      · {entry.dateRangeLabel}
                    </span>
                  )}
                </p>
                <div className="mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5 text-[11px] text-gray-600 leading-tight">
                  {entry.timeRanges.map((range, idx) => (
                    <span key={idx} className="whitespace-nowrap">
                      {range}
                      {idx < entry.timeRanges.length - 1 ? "," : ""}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="space-y-2">
            {groupedSchedule.map((group, idx) => (
              <div key={idx} className="border-l-2 border-green-300 pl-3 py-0.5">
                <p className="font-semibold text-gray-800 text-sm">
                  {group.dayLabel} at {group.timeRange}
                </p>
                <p className="text-xs text-gray-500">
                  {group.dateRange}
                  {!hideSessionCount && group.count > 1 && (
                    <span className="text-gray-400 ml-1">
                      ({group.count} sessions)
                    </span>
                  )}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Legend */}
      <div className="mt-3 flex items-center gap-2 text-xs text-gray-600">
        <div className="w-4 h-4 bg-green-500 rounded-sm" />
        <span>Session dates</span>
      </div>
    </div>
    </TooltipProvider>
  );
}
