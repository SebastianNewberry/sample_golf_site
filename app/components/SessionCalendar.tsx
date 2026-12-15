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
  const containerRef = useRef<HTMLDivElement>(null);
  const [pinnedDateKey, setPinnedDateKey] = useState<string | null>(null);
  const [hoveredDateKey, setHoveredDateKey] = useState<string | null>(null);

  useEffect(() => {
    if (!pinnedDateKey) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setPinnedDateKey(null);
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [pinnedDateKey]);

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

  const getMergedTimeRanges = (
    slots: { startTime: string; endTime: string }[],
  ) => {
    if (slots.length === 0) return [];
    const sorted = [...slots].sort((a, b) =>
      a.startTime.localeCompare(b.startTime),
    );
    const ranges: { start: string; end: string }[] = [];
    let currentStart = sorted[0].startTime;
    let currentEnd = sorted[0].endTime;
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i].startTime <= currentEnd) {
        if (sorted[i].endTime > currentEnd) {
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

  // --- Build compact by-date schedule summary (for private instruction) ---
  const compactDates = (() => {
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
    return Array.from(byDate.entries()).map(([dateKey, entry]) => {
      const dateLabel = entry.date.toLocaleDateString("en-US", {
        weekday: "short",
        month: "short",
        day: "numeric",
        timeZone: "America/New_York",
      });
      const merged = getMergedTimeRanges(entry.slots).map(
        (r) => `${formatTime12h(r.start)} – ${formatTime12h(r.end)}`,
      );
      return { dateKey, dateLabel, timeRanges: merged };
    });
  })();

  // --- Build grouped schedule summary (same style as cart) ---
  const groupedSchedule = (() => {
    const groups: Record<string, { day: string; time: string; dates: Date[] }> =
      {};

    sortedDates.forEach((s) => {
      const dayName = s.date.toLocaleDateString("en-US", {
        weekday: "long",
        timeZone: "America/New_York",
      });
      const timeRange = `${formatTime12h(s.startTime)} - ${formatTime12h(s.endTime)}`;
      const key = `${dayName}-${timeRange}`;

      if (!groups[key]) {
        groups[key] = { day: dayName, time: timeRange, dates: [] };
      }
      groups[key].dates.push(s.date);
    });

    return Object.values(groups).map((group) => {
      group.dates.sort((a, b) => a.getTime() - b.getTime());
      const firstDate = group.dates[0];
      const lastDate = group.dates[group.dates.length - 1];

      const formatDateShort = (d: Date) =>
        d.toLocaleDateString("en-US", {
          month: "short",
          day: "numeric",
          timeZone: "America/New_York",
        });

      const dateRangeStr =
        group.dates.length > 1
          ? `${formatDateShort(firstDate)} - ${formatDateShort(lastDate)}`
          : formatDateShort(firstDate);

      const dayLabel = group.dates.length > 1 ? group.day + "s" : group.day;

      return {
        dayLabel,
        timeRange: group.time,
        dateRange: dateRangeStr,
        count: group.dates.length,
      };
    });
  })();

  return (
    <div ref={containerRef} className={chromeClass}>
      {!embedded && (
        <h3 className="text-sm font-bold text-gray-700 mb-3 uppercase tracking-wide">
          Session Schedule
        </h3>
      )}

      <div className="grid grid-cols-2 gap-2 overflow-visible">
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
                <span className="text-xs font-bold">{monthName}</span>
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
                    <TooltipProvider key={dayIndex} disableHoverableContent>
                      <Tooltip open={isOpen} delayDuration={0}>
                        <TooltipTrigger asChild>
                          <div
                            className={`aspect-square flex items-center justify-center text-[10px] rounded-sm transition-all relative group ${
                              isSessionDate
                                ? "bg-green-500 text-white font-semibold cursor-pointer hover:bg-green-600"
                                : "bg-white text-gray-700"
                            }`}
                            onMouseEnter={() => {
                              if (isSessionDate) setHoveredDateKey(day.dateKey);
                            }}
                            onMouseLeave={() => {
                              setHoveredDateKey((prev) =>
                                prev === day.dateKey ? null : prev,
                              );
                            }}
                            onClick={(e) => {
                              if (!isSessionDate) return;
                              e.stopPropagation();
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
                    </TooltipProvider>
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
            {schedule.length} Session{schedule.length !== 1 ? "s" : ""}
          </p>
        )}
        {compactByDate ? (
          <div className="max-h-56 overflow-y-auto pr-1 divide-y divide-gray-100">
            {compactDates.map((entry) => (
              <div key={entry.dateKey} className="py-1.5 first:pt-0 last:pb-0">
                <p className="text-xs font-semibold text-gray-800 leading-snug">
                  {entry.dateLabel}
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
  );
}
