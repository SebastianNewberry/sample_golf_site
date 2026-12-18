"use client";

import React, { useState, useMemo, useRef } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Clock,
  Calendar as CalendarIcon,
  ChevronRightIcon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { SafeHTML } from "@/app/components/SafeHTML";

export interface CalendarEvent {
  id: string;
  title: string;
  date: Date;
  programType: "adult" | "junior";
  category?: string;
  color: string;
  startTime?: string;
  sessionName?: string;
  endTime?: string;
  programDescription?: string;
  url?: string;
}

interface ProgramCalendarProps {
  events: CalendarEvent[];
  maxHeight?: string;
}


export function ProgramCalendar({
  events,
  maxHeight = "400px",
}: ProgramCalendarProps) {
  // Start on the current month in Eastern time so the server render (UTC) and
  // the browser agree (avoids a month flip on month-end evenings).
  const [currentDate, setCurrentDate] = useState(() => {
    const [y, m] = new Date()
      .toLocaleDateString("en-CA", { timeZone: "America/New_York" })
      .split("-")
      .map(Number);
    return new Date(y, m - 1, 1);
  });
  const [selectedEvent, setSelectedEvent] = useState<CalendarEvent | null>(
    null,
  );
  const lastPointerTypeRef = useRef<string>("mouse");
  const [hoveredEvent, setHoveredEvent] = useState<CalendarEvent | null>(null);
  const [tooltipPosition, setTooltipPosition] = useState({ x: 0, y: 0 });
  const [expandedDays, setExpandedDays] = useState<Set<number>>(new Set());
  const router = useRouter();

  // The event to display in the tooltip (supports desktop hover and touchscreen tap)
  const tooltipEvent = hoveredEvent ?? selectedEvent;

  // Get days in month
  const daysInMonth = useMemo(() => {
    const year = currentDate.getFullYear();
    const month = currentDate.getMonth();
    return new Date(year, month + 1, 0).getDate();
  }, [currentDate]);

  // Get first day of month (0-6, where 0 is Sunday)
  const firstDayOfMonth = useMemo(() => {
    const year = currentDate.getFullYear();
    const month = currentDate.getMonth();
    return new Date(year, month, 1).getDay();
  }, [currentDate]);

  // Get month name and year (anchored at noon UTC to prevent UTC/ET off-by-one shift)
  const monthName = useMemo(() => {
    const anchor = new Date(
      Date.UTC(currentDate.getFullYear(), currentDate.getMonth(), 15, 12, 0, 0),
    );
    return anchor.toLocaleDateString("en-US", {
      month: "long",
      year: "numeric",
      timeZone: "America/New_York",
    });
  }, [currentDate]);

  // Navigate to previous month (set day to 1 first to avoid day-31 month-skipping bug)
  const previousMonth = () => {
    setExpandedDays(new Set());
    setSelectedEvent(null);
    setHoveredEvent(null);
    setCurrentDate(
      (prev) => new Date(prev.getFullYear(), prev.getMonth() - 1, 1),
    );
  };

  // Navigate to next month (set day to 1 first to avoid day-31 month-skipping bug)
  const nextMonth = () => {
    setExpandedDays(new Set());
    setSelectedEvent(null);
    setHoveredEvent(null);
    setCurrentDate(
      (prev) => new Date(prev.getFullYear(), prev.getMonth() + 1, 1),
    );
  };

  // Get events for a specific date using America/New_York calendar day
  const getEventsForDate = (day: number) => {
    const targetKey = `${currentDate.getFullYear()}-${String(currentDate.getMonth() + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

    return events.filter((event) => {
      const eventKey = event.date.toLocaleDateString("en-CA", {
        timeZone: "America/New_York",
      });
      return eventKey === targetKey;
    });
  };

  // Generate calendar days
  const calendarDays: Array<number | null> = [];
  for (let i = 0; i < firstDayOfMonth; i++) {
    calendarDays.push(null); // Empty cells for padding
  }
  for (let i = 1; i <= daysInMonth; i++) {
    calendarDays.push(i);
  }

  // Get all events for this month grouped by day (for mobile list view)
  const monthEvents = useMemo(() => {
    const year = currentDate.getFullYear();
    const month = currentDate.getMonth();
    const grouped: { day: number; events: CalendarEvent[] }[] = [];

    for (let d = 1; d <= daysInMonth; d++) {
      const dayEvents = getEventsForDate(d);
      if (dayEvents.length > 0) {
        grouped.push({ day: d, events: dayEvents });
      }
    }
    return grouped;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentDate, daysInMonth, events]);

  // Handle event click/tap — toggle tooltip
  const handleEventInteraction = (
    event: CalendarEvent,
    e: React.MouseEvent | React.TouchEvent,
  ) => {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const tooltipWidth = 320;
    const tooltipEstimatedHeight = 220;
    const padding = 16;

    let x = rect.left;
    if (x + tooltipWidth > window.innerWidth) {
      x = Math.max(padding, window.innerWidth - tooltipWidth - padding);
    }

    let y = rect.bottom + 8;
    if (y + tooltipEstimatedHeight > window.innerHeight - padding) {
      y = Math.max(padding, rect.top - tooltipEstimatedHeight - 8);
    }

    // If same event is already selected, deselect
    if (selectedEvent?.id === event.id) {
      setSelectedEvent(null);
    } else {
      setSelectedEvent(event);
      setTooltipPosition({ x, y });
    }
  };

  return (
    <div
      className="bg-white rounded-xl shadow-sm overflow-hidden"
      onClick={(e) => {
        // Clear selection and hover tooltip when clicking outside of events
        if (!(e.target as HTMLElement).closest("[data-calendar-event]")) {
          setSelectedEvent(null);
          setHoveredEvent(null);
        }
      }}
    >
      {/* Calendar Header */}
      <div className="bg-green-600 text-white px-4 py-3 flex items-center justify-between">
        <button
          onClick={previousMonth}
          className="hover:bg-green-700 rounded p-1 transition-colors cursor-pointer"
          aria-label="Previous month"
        >
          <ChevronLeft size={20} />
        </button>
        <h3 className="font-bold text-lg">{monthName}</h3>
        <button
          onClick={nextMonth}
          className="hover:bg-green-700 rounded p-1 transition-colors cursor-pointer"
          aria-label="Next month"
        >
          <ChevronRight size={20} />
        </button>
      </div>

      {/* Days of week header — hidden on mobile */}
      <div className="hidden md:grid grid-cols-7 bg-gray-100">
        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day) => (
          <div
            key={day}
            className="px-2 py-2 text-center text-xs font-semibold text-gray-600 border-b border-gray-200"
          >
            {day}
          </div>
        ))}
      </div>

      {/* Desktop: Calendar grid (hidden on mobile) */}
      <div
        className="hidden md:grid grid-cols-7 gap-px bg-gray-200 overflow-auto"
        style={{ maxHeight }}
      >
        {calendarDays.map((day, index) => {
          const dayEvents = day ? getEventsForDate(day) : [];
          const isExpanded = day !== null && expandedDays.has(day);
          const visibleEvents = isExpanded ? dayEvents : dayEvents.slice(0, 3);

          return (
            <div
              key={index}
              className={`bg-white p-1 transition-all duration-300 ${
                !day ? "bg-gray-50" : ""
              } ${isExpanded ? "min-h-[200px]" : "min-h-[120px]"}`}
            >
              {day && (
                <>
                  <div className="text-xs text-gray-700 font-medium text-center mb-1">
                    {day}
                  </div>
                  <div
                    className={`${isExpanded ? "overflow-y-auto max-h-[160px]" : "space-y-1"}`}
                  >
                    {visibleEvents.map((event) => (
                      <div
                        key={event.id}
                        role="button"
                        tabIndex={0}
                        data-calendar-event
                        className="text-[10px] px-1 py-0.5 rounded text-white truncate cursor-pointer hover:opacity-80 focus:outline-none focus:ring-2 focus:ring-offset-1 focus:ring-green-600 transition-all hover:shadow-md relative mb-1"
                        style={{ backgroundColor: event.color }}
                        onPointerDown={(e) => {
                          lastPointerTypeRef.current = e.pointerType;
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          const isTouch = lastPointerTypeRef.current !== "mouse";
                          if (isTouch) {
                            // First tap on tablet/touchscreen shows tooltip details; second tap navigates
                            if (selectedEvent?.id === event.id && event.url) {
                              router.push(event.url);
                            } else {
                              handleEventInteraction(event, e);
                            }
                            return;
                          }
                          if (event.url) {
                            router.push(event.url);
                          } else {
                            handleEventInteraction(event, e);
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            e.stopPropagation();
                            if (event.url) {
                              router.push(event.url);
                            } else {
                              setSelectedEvent((prev) =>
                                prev?.id === event.id ? null : event,
                              );
                            }
                          } else if (e.key === "Escape") {
                            setHoveredEvent(null);
                            setSelectedEvent(null);
                          }
                        }}
                        onFocus={(e) => {
                          setHoveredEvent(event);
                          const rect = e.currentTarget.getBoundingClientRect();
                          const tooltipWidth = 320;
                          const tooltipEstimatedHeight = 220;
                          const padding = 16;
                          let x = rect.left;
                          if (x + tooltipWidth > window.innerWidth) {
                            x = Math.max(
                              padding,
                              window.innerWidth - tooltipWidth - padding,
                            );
                          }
                          let y = rect.bottom + 8;
                          if (y + tooltipEstimatedHeight > window.innerHeight - padding) {
                            y = Math.max(
                              padding,
                              rect.top - tooltipEstimatedHeight - 8,
                            );
                          }
                          setTooltipPosition({ x, y });
                        }}
                        onBlur={() => {
                          setHoveredEvent((prev) =>
                            prev?.id === event.id ? null : prev,
                          );
                        }}
                        onMouseEnter={(e) => {
                          if (lastPointerTypeRef.current === "touch") return;
                          setHoveredEvent(event);
                          const rect = e.currentTarget.getBoundingClientRect();
                          const tooltipWidth = 320;
                          const tooltipEstimatedHeight = 220;
                          const padding = 16;
                          let x = rect.left;
                          if (x + tooltipWidth > window.innerWidth) {
                            x = Math.max(
                              padding,
                              window.innerWidth - tooltipWidth - padding,
                            );
                          }
                          let y = rect.bottom + 8;
                          if (y + tooltipEstimatedHeight > window.innerHeight - padding) {
                            y = Math.max(
                              padding,
                              rect.top - tooltipEstimatedHeight - 8,
                            );
                          }
                          setTooltipPosition({ x, y });
                        }}
                        onMouseLeave={() => {
                          setHoveredEvent(null);
                        }}
                      >
                        {event.title}
                      </div>
                    ))}
                    {!isExpanded && dayEvents.length > 3 && (
                      <button
                        onClick={() => {
                          setExpandedDays((prev) => {
                            const next = new Set(prev);
                            next.add(day);
                            return next;
                          });
                        }}
                        className="w-full text-[10px] text-blue-600 text-center hover:text-blue-800 hover:underline cursor-pointer font-medium"
                      >
                        +{dayEvents.length - 3} more
                      </button>
                    )}
                    {isExpanded && (
                      <button
                        onClick={() => {
                          setExpandedDays((prev) => {
                            const next = new Set(prev);
                            next.delete(day);
                            return next;
                          });
                        }}
                        className="w-full text-[10px] text-gray-500 text-center hover:text-gray-700 hover:underline cursor-pointer font-medium"
                      >
                        Show less
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>

      {/* Mobile: List view (hidden on desktop) */}
      <div className="md:hidden overflow-auto" style={{ maxHeight }}>
        {monthEvents.length === 0 ? (
          <div className="p-6 text-center text-gray-500 text-sm">
            No events this month.
          </div>
        ) : (
          <div className="divide-y divide-gray-100">
            {monthEvents.map(({ day, events: dayEvents }) => {
              const date = new Date(
                Date.UTC(
                  currentDate.getFullYear(),
                  currentDate.getMonth(),
                  day,
                  12,
                  0,
                  0,
                ),
              );
              const dayName = date.toLocaleDateString("en-US", {
                weekday: "long",
                timeZone: "America/New_York",
              });
              const monthDay = date.toLocaleDateString("en-US", {
                month: "short",
                day: "numeric",
                timeZone: "America/New_York",
              });

              return (
                <div key={day} className="p-3">
                  <div className="text-xs font-bold text-gray-500 uppercase mb-2">
                    {dayName}, {monthDay}
                  </div>
                  <div className="space-y-1.5">
                    {dayEvents.map((event) => (
                      <div
                        key={event.id}
                        data-calendar-event
                        className="rounded-lg hover:bg-gray-50 transition-colors"
                      >
                        <button
                          type="button"
                          aria-expanded={selectedEvent?.id === event.id}
                          className="w-full flex items-start gap-2 p-2 text-left rounded-lg focus:outline-none focus:ring-2 focus:ring-green-600 cursor-pointer"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (selectedEvent?.id === event.id) {
                              setSelectedEvent(null);
                            } else {
                              setSelectedEvent(event);
                            }
                          }}
                        >
                          <div
                            className="w-2.5 h-2.5 rounded-full flex-shrink-0 mt-1"
                            style={{ backgroundColor: event.color }}
                          />
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-semibold text-gray-800 truncate">
                              {event.title}
                            </p>
                            {event.startTime && (
                              <p className="text-xs text-gray-500 flex items-center gap-1">
                                <Clock size={12} className="shrink-0" />
                                <span>
                                  {event.endTime
                                    ? `${event.startTime} - ${event.endTime}`
                                    : event.startTime}
                                </span>
                              </p>
                            )}
                            {event.sessionName && (
                              <p className="text-xs text-gray-400">
                                {event.sessionName}
                              </p>
                            )}
                          </div>
                        </button>
                        {/* Inline detail for mobile — sibling of toggle button so <Link> is not nested inside interactive control */}
                        {selectedEvent?.id === event.id && (
                          <div className="px-2 pb-2 ml-5 space-y-2 border-l-2 border-gray-200 pl-3 text-xs text-gray-600">
                            {event.programDescription && (
                              <SafeHTML
                                html={event.programDescription}
                                className="line-clamp-4 leading-relaxed text-gray-500 [&_*]:inline"
                              />
                            )}
                            {event.url && (
                              <Link
                                href={event.url}
                                onClick={(e) => e.stopPropagation()}
                                className="inline-flex items-center font-medium text-orange-600 transition-colors hover:text-orange-700 group"
                              >
                                View Program Details
                                <ChevronRightIcon
                                  size={14}
                                  className="ml-1 transition-transform group-hover:translate-x-1"
                                />
                              </Link>
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Legend */}
      <div className="border-t border-gray-200 p-4 bg-gray-50">
        <h4 className="text-sm font-bold text-gray-800 mb-2">Legend</h4>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div className="flex items-center gap-2">
            <div className="w-4 h-4 rounded bg-[#f97316] shrink-0" />
            <span className="text-xs text-gray-700">Adult Programs</span>
          </div>
          <div className="flex items-center gap-2">
            <div className="w-4 h-4 rounded bg-[#ea580c] shrink-0" />
            <span className="text-xs text-gray-700">
              Adult Private Instruction
            </span>
          </div>
          <div className="flex items-center gap-2">
            <div className="w-4 h-4 rounded bg-[#22c55e] shrink-0" />
            <span className="text-xs text-gray-700">Junior Programs</span>
          </div>
          <div className="flex items-center gap-2">
            <div className="w-4 h-4 rounded bg-[#15803d] shrink-0" />
            <span className="text-xs text-gray-700">
              Junior Private Instruction
            </span>
          </div>
        </div>
      </div>

      {/* Desktop Tooltip (hidden on mobile — mobile uses inline details) */}
      {tooltipEvent && (
        <div
          className="fixed z-50 bg-white rounded-lg shadow-xl border border-gray-200 p-4 w-80 pointer-events-none hidden md:block"
          style={{
            left: tooltipPosition.x,
            top: tooltipPosition.y,
          }}
        >
          <div className="font-bold text-sm text-gray-800 mb-2">
            {tooltipEvent.title}
          </div>
          <div className="space-y-2 text-xs text-gray-600">
            {tooltipEvent.sessionName && (
              <div className="flex items-start gap-2">
                <CalendarIcon size={14} className="mt-0.5 flex-shrink-0" />
                <span>{tooltipEvent.sessionName}</span>
              </div>
            )}
            {tooltipEvent.startTime && (
              <div className="flex items-start gap-2">
                <Clock size={14} className="mt-0.5 flex-shrink-0" />
                <span>
                  {tooltipEvent.endTime
                    ? `${tooltipEvent.startTime} - ${tooltipEvent.endTime}`
                    : tooltipEvent.startTime}
                </span>
              </div>
            )}
            <div className="flex items-start gap-2">
              <div
                className="w-3 h-3 rounded-full flex-shrink-0 mt-0.5"
                style={{ backgroundColor: tooltipEvent.color }}
              />
              <span className="capitalize">
                {tooltipEvent.programType} Program
              </span>
            </div>
            {tooltipEvent.programDescription && (
              <div className="pt-2 border-t border-gray-100 mt-2">
                <SafeHTML 
                  html={tooltipEvent.programDescription} 
                  className="line-clamp-3 leading-relaxed text-gray-500 [&_*]:inline" 
                />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
