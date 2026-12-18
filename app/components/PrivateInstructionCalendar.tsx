"use client";

import { useState, useMemo, useEffect } from "react";
import Link from "next/link";
import { format, isSameDay, parseISO } from "date-fns";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog";
import { Calendar as CalendarIcon, Check, CheckCircle2, Clock, Loader2, ShoppingCart, X } from "lucide-react";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import {
  getAddToCartButtonClass,
  getBuyNowButtonClass,
} from "@/app/components/program-page-layout";
import { DisabledActionTooltip } from "@/app/components/DisabledActionTooltip";
import { cn } from "@/lib/utils";

// --- Types ---

interface TimeSlot {
  date: Date;
  startTime: string; // "HH:mm"
  endTime: string; // "HH:mm"
}

export interface PrivateInstructionCalendarProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  availableSlots: TimeSlot[];
  onSelectSlot: (slot: TimeSlot) => void;
  onRemoveSlot?: (slot: TimeSlot) => void;
  selectedSlots?: TimeSlot[];
  // Legacy prop support for transition if needed, but we'll try to move to selectedSlots
  selectedSlot?: TimeSlot | null;
  programName?: string;
  durationMinutes?: number;
  maxSlots?: number;
  inCartSlots?: TimeSlot[];
  onAddToCart?: () => void | Promise<void>;
  onBuyNow?: () => void | Promise<void>;
  isAddingToCart?: boolean;
  isBuyNowLoading?: boolean;
  showAddedSuccess?: boolean;
  remainingBookableCount?: number;
  prunedNotice?: string | null;
  onDismissPrunedNotice?: () => void;
}

const START_HOUR = 6;
const END_HOUR = 22;

// --- Helpers ---
const getNowESTParts = () => {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date());
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  const hour = Number(get("hour")) % 24;
  const minute = Number(get("minute"));
  return {
    todayKey: `${get("year")}-${get("month")}-${get("day")}`,
    nowMinutes: hour * 60 + minute,
  };
};

const normalizeFromUTC = (date: Date | string) => {
  if (typeof date === "string") {
    const datePart = date.includes("T") ? date.split("T")[0] : date;
    const [y, m, d] = datePart.split("-").map(Number);
    if (!Number.isNaN(y) && !Number.isNaN(m) && !Number.isNaN(d)) {
      return new Date(y, m - 1, d);
    }
    const parsed = parseISO(date);
    return new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
  }
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
};

const formatTime = (hour: number, minute: number) => {
  const period = hour >= 12 ? "PM" : "AM";
  const h12 = hour % 12 || 12;
  return `${h12}:${minute.toString().padStart(2, "0")} ${period}`;
};

const formatTime24 = (h: number, m: number) =>
  `${h.toString().padStart(2, "0")}:${m.toString().padStart(2, "0")}`;

const formatTime12 = (time24: string) => {
  const [h, m] = time24.split(":").map(Number);
  return formatTime(h, m);
};

export function PrivateInstructionCalendar({
  open,
  onOpenChange,
  availableSlots,
  onSelectSlot,
  onRemoveSlot,
  selectedSlots = [], // Default to empty array
  programName,
  durationMinutes = 60, // Default to 60 if missing
  maxSlots = 1,
  selectedSlot, // Keep for backward compat if needed, but prefer selectedSlots
  inCartSlots = [],
  onAddToCart,
  onBuyNow,
  isAddingToCart = false,
  isBuyNowLoading = false,
  showAddedSuccess = false,
  remainingBookableCount,
  prunedNotice,
  onDismissPrunedNotice,
}: PrivateInstructionCalendarProps) {
  const [isMounted, setIsMounted] = useState(false);

  useEffect(() => {
    setIsMounted(true);
  }, []);

  // Filter/trim available windows to exclude past times in EST without dropping
  // today's remaining afternoon availability once the morning startTime passes.
  const filteredAvailableSlots = useMemo(() => {
    const { todayKey, nowMinutes } = getNowESTParts();
    const nextSlotMinutes = Math.ceil((nowMinutes + 1) / 30) * 30;
    const toHHMM = (mins: number) =>
      `${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;

    const result: TimeSlot[] = [];
    for (const slot of availableSlots) {
      const normalized = normalizeFromUTC(slot.date);
      const dateKey = format(normalized, "yyyy-MM-dd");
      if (dateKey < todayKey) continue;

      if (dateKey === todayKey) {
        const [sH, sM] = slot.startTime.split(":").map(Number);
        const [eH, eM] = slot.endTime.split(":").map(Number);
        const startMins = sH * 60 + sM;
        const endMins = eH * 60 + eM;
        const clampedStart = Math.max(startMins, nextSlotMinutes);
        if (clampedStart >= endMins) continue;
        result.push({
          ...slot,
          startTime: toHHMM(clampedStart),
        });
      } else {
        result.push(slot);
      }
    }
    return result;
  }, [availableSlots, open]);

  // Map of Available Intervals per Day (Merged)
  const dailyIntervalsMap = useMemo(() => {
    const map = new Map<string, Array<{ start: number; end: number }>>();

    filteredAvailableSlots.forEach((slot) => {
      // Use the same date format as lookups (which use weekDays local dates)
      // We still normalize to handle UTC dates from server
      const normalizedDate = normalizeFromUTC(slot.date);
      const dateKey = format(normalizedDate, "yyyy-MM-dd");
      if (!map.has(dateKey)) map.set(dateKey, []);

      const [startH, startM] = slot.startTime.split(":").map(Number);
      const [endH, endM] = slot.endTime.split(":").map(Number);
      map.get(dateKey)!.push({
        start: startH * 60 + startM,
        end: endH * 60 + endM,
      });
    });

    // Sort and Merge
    map.forEach((intervals, key) => {
      if (intervals.length === 0) return;
      intervals.sort((a, b) => a.start - b.start);

      const merged: Array<{ start: number; end: number }> = [];
      let current = intervals[0];

      for (let i = 1; i < intervals.length; i++) {
        const next = intervals[i];
        if (next.start <= current.end) {
          // Overlap or adjacent, merge
          current.end = Math.max(current.end, next.end);
        } else {
          merged.push(current);
          current = next;
        }
      }
      merged.push(current);
      map.set(key, merged);
    });

    return map;
  }, [filteredAvailableSlots]);

  // --- List View Logic ---
  const sortedAvailableDates = useMemo(() => {
    // Get all unique dates from availableIntervals
    const uniqueDates = new Set<string>();
    dailyIntervalsMap.forEach((_, dateKey) => {
      // Only include if there are valid intervals
      // (Optional: also check if any *duration* fits, but we can do that at render time)
      uniqueDates.add(dateKey);
    });
    return Array.from(uniqueDates).sort();
  }, [dailyIntervalsMap]);

  const handleSlotClick = (date: Date, hour: number, minute: number) => {
    // Determine requested start and end times
    const startTotal = hour * 60 + minute;
    const duration = durationMinutes;
    const endTotal = startTotal + duration;

    // Check if we are interacting with an already selected slot
    const existingSlot = selectedSlots.find((slot) => {
      const sDate = normalizeFromUTC(slot.date);
      if (!isSameDay(sDate, date)) return false;
      const [sH, sM] = slot.startTime.split(":").map(Number);
      return sH === hour && sM === minute;
    });

    if (existingSlot) {
      if (onRemoveSlot) {
        onRemoveSlot(existingSlot);
      }
      return;
    }

    // Prevent selecting any range that overlaps an existing in-cart or selected private slot
    const overlapsExisting = [...inCartSlots, ...selectedSlots].some((slot) => {
      const sDate = normalizeFromUTC(slot.date);
      if (!isSameDay(sDate, date)) return false;
      const [sH, sM] = slot.startTime.split(":").map(Number);
      const [eH, eM] = slot.endTime.split(":").map(Number);
      const slotStartMin = sH * 60 + sM;
      const slotEndMin = eH * 60 + eM;
      return startTotal < slotEndMin && endTotal > slotStartMin;
    });

    if (overlapsExisting) {
      return;
    }

    // INTERVAL CHECK: Robust Availability
    const dateKey = format(date, "yyyy-MM-dd");
    const intervals = dailyIntervalsMap.get(dateKey) || [];

    // Check if the requested range [startTotal, endTotal] fits in ANY merged interval
    const isFits = intervals.some(
      (iv) => startTotal >= iv.start && endTotal <= iv.end,
    );

    if (!isFits) {
      return;
    }

    // Check if we are at max slots - if so, REPLACE the last selected slot
    if (selectedSlots.length >= maxSlots) {
      // PREVIOUS LOGIC (Commented out as per user request):
      // For single-slot packages, replace the existing selection
      // For multi-slot packages, replace the most recent selection
      /*
      const slotToRemove = selectedSlots[selectedSlots.length - 1];
      if (slotToRemove && onRemoveSlot) {
        onRemoveSlot(slotToRemove);
      }
      */
      // NEW LOGIC: Just return?
      // Actually, if we disable the buttons in UI, we shouldn't even get here except maybe race condition.
      // But to be safe: do nothing if max reached (unless removing, which is handled above).
      return;
    }

    // Create the booking slot
    // We construct a NEW slot object for the specific selection
    const selectedStartTime = formatTime24(hour, minute);
    const endH = Math.floor(endTotal / 60);
    const endM = endTotal % 60;
    const selectedEndTime = formatTime24(endH, endM);

    const newSlot: TimeSlot = {
      date: date,
      startTime: selectedStartTime,
      endTime: selectedEndTime,
    };

    onSelectSlot(newSlot);
  };

  if (!isMounted) return null;

  const selectedCount = selectedSlots.length || (selectedSlot ? 1 : 0);
  const progressPct = Math.min(100, Math.round((selectedCount / Math.max(1, maxSlots)) * 100));
  const isComplete =
    selectedSlots.length >= maxSlots || (!!selectedSlot && maxSlots === 1);

  const isBusy = isAddingToCart || isBuyNowLoading;
  const hasInsufficientRemaining =
    !isBuyNowLoading &&
    typeof remainingBookableCount === "number" &&
    remainingBookableCount < maxSlots;
  const remainingNeeded = Math.max(0, maxSlots - selectedCount);
  const actionsDisabled = !isComplete || isBusy || hasInsufficientRemaining;
  const footerBlockReason = isBusy
    ? null
    : hasInsufficientRemaining
      ? inCartSlots.length > 0 || showAddedSuccess
        ? "All remaining spots for this package are in your cart."
        : "Not enough open times remain for this package."
      : !isComplete
        ? `Select ${remainingNeeded} more time slot${remainingNeeded === 1 ? "" : "s"} to continue`
        : null;

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && isBusy) return;
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent className="max-w-[95vw] xl:max-w-5xl max-h-[92dvh] w-full h-[88dvh] p-0 gap-0 overflow-hidden bg-white border border-gray-200 shadow-2xl rounded-2xl sm:rounded-2xl flex flex-col [&>button]:right-3.5 [&>button]:top-3.5 sm:[&>button]:right-4 sm:[&>button]:top-4 [&>button]:h-7 [&>button]:w-7 sm:[&>button]:h-8 sm:[&>button]:w-8 [&>button_svg]:h-3.5 [&>button_svg]:w-3.5 sm:[&>button_svg]:h-4 sm:[&>button_svg]:w-4 [&>button]:rounded-full [&>button]:border [&>button]:border-gray-200 [&>button]:bg-white [&>button]:text-gray-500 [&>button]:flex [&>button]:items-center [&>button]:justify-center [&>button]:shadow-xs [&>button]:opacity-100 [&>button]:hover:bg-gray-100 [&>button]:hover:text-gray-900 [&>button]:transition-colors">
        {/* Header */}
        <div className="flex-none px-4 py-3 pr-12 sm:px-5 sm:py-3.5 sm:pr-14 border-b border-gray-100 flex items-center justify-between gap-3 bg-white">
          <div className="flex items-center gap-3 min-w-0">
            <div className="hidden sm:flex h-9 w-9 rounded-lg bg-[hsl(var(--golf-green))]/10 text-[hsl(var(--golf-green))] items-center justify-center shrink-0">
              <CalendarIcon className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <DialogTitle className="text-sm sm:text-base font-bold text-gray-900 leading-snug">
                Pick a Time{programName ? ` — ${programName}` : ""}
              </DialogTitle>
              <p className="text-[11px] sm:text-xs text-gray-500 mt-0.5 flex items-center gap-1.5 leading-snug">
                <Clock className="w-3 h-3 shrink-0" />
                <span>
                  Select {maxSlots > 1 ? `${maxSlots}` : "an"} available
                  time slot{maxSlots > 1 ? "s" : ""} • Eastern Time (ET)
                </span>
              </p>
            </div>
          </div>

          {/* Legend */}
          <div className="hidden lg:flex items-center gap-4 text-xs font-medium text-gray-500 shrink-0">
            <div className="flex items-center gap-1.5">
              <div className="w-3 h-3 bg-[hsl(var(--golf-green))] rounded-sm" />
              <span>Selected</span>
            </div>
            <div className="flex items-center gap-1.5">
              <div className="w-3 h-3 bg-white border border-gray-300 rounded-sm" />
              <span>Available</span>
            </div>
            {inCartSlots.length > 0 && (
              <div className="flex items-center gap-1.5">
                <div className="w-3 h-3 bg-gray-100 border border-dashed border-gray-400 rounded-sm" />
                <span>In Cart</span>
              </div>
            )}
          </div>
        </div>

        {/* Main Content */}
        <div className="flex-1 overflow-hidden flex flex-col md:flex-row">
          {/* --- LIST VIEW --- */}
          <div className="flex-1 flex flex-col bg-gray-50/70 min-w-0 overflow-hidden">
            <div className="flex-1 overflow-auto p-4 sm:p-6">
              <div className="max-w-3xl mx-auto space-y-3">
                {prunedNotice && (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 flex items-start justify-between gap-3">
                    <span>{prunedNotice}</span>
                    {onDismissPrunedNotice && (
                      <button
                        type="button"
                        onClick={onDismissPrunedNotice}
                        className="text-amber-700 hover:text-amber-900 font-semibold shrink-0 cursor-pointer"
                      >
                        Dismiss
                      </button>
                    )}
                  </div>
                )}
                {hasInsufficientRemaining && (
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50/80 px-3.5 py-2.5 text-xs text-emerald-900">
                    {inCartSlots.length > 0 || showAddedSuccess
                      ? "All remaining open times for this package are already in your cart. View your cart below or close this window to choose a different package."
                      : `Fewer than ${maxSlots} open ${maxSlots === 1 ? "time remains" : "times remain"} for this package. Close this window to pick another package.`}
                  </div>
                )}
                {(() => {
                  const visibleDays = sortedAvailableDates
                    .map((dateKey) => {
                      const [yearNum, monthNum, dayNum] = dateKey
                        .split("-")
                        .map(Number);
                      const displayDate = new Date(
                        yearNum,
                        monthNum - 1,
                        dayNum,
                      );

                      const availableTimesForDay: Array<{ h: number; m: number }> =
                        [];
                      const intervals = dailyIntervalsMap.get(dateKey) || [];

                      for (let t = START_HOUR * 60; t < END_HOUR * 60; t += 30) {
                        const startTotal = t;
                        const endTotal = startTotal + durationMinutes;
                        if (endTotal > END_HOUR * 60) continue;

                        const fits = intervals.some(
                          (iv) => startTotal >= iv.start && endTotal <= iv.end,
                        );

                        if (fits) {
                          availableTimesForDay.push({
                            h: Math.floor(t / 60),
                            m: t % 60,
                          });
                        }
                      }

                      if (availableTimesForDay.length === 0) return null;

                      const selectedOnThisDayCount = selectedSlots.filter((s) =>
                        isSameDay(normalizeFromUTC(s.date), displayDate),
                      ).length;

                      const selectableTimesCount = availableTimesForDay.filter(
                        ({ h, m }) => {
                          const curStart = h * 60 + m;
                          const curEnd = curStart + durationMinutes;
                          const overlapsInCart = inCartSlots.some((slot) => {
                            if (
                              !isSameDay(normalizeFromUTC(slot.date), displayDate)
                            )
                              return false;
                            const [sH, sM] = slot.startTime.split(":").map(Number);
                            const [eH, eM] = slot.endTime.split(":").map(Number);
                            return curStart < eH * 60 + eM && curEnd > sH * 60 + sM;
                          });
                          if (overlapsInCart) return false;
                          const overlapsSelected = selectedSlots.some((slot) => {
                            if (
                              !isSameDay(normalizeFromUTC(slot.date), displayDate)
                            )
                              return false;
                            const [sH, sM] = slot.startTime.split(":").map(Number);
                            const [eH, eM] = slot.endTime.split(":").map(Number);
                            return curStart < eH * 60 + eM && curEnd > sH * 60 + sM;
                          });
                          return !overlapsSelected;
                        },
                      ).length;

                      // Hide days where every slot is already held in the cart (unless selected here)
                      if (selectableTimesCount === 0 && selectedOnThisDayCount === 0) {
                        return null;
                      }

                      return {
                        dateKey,
                        displayDate,
                        availableTimesForDay,
                        selectedOnThisDayCount,
                        selectableTimesCount,
                      };
                    })
                    .filter((d): d is NonNullable<typeof d> => d !== null);

                  return (
                    <Accordion
                      key={visibleDays[0]?.dateKey ?? "empty"}
                      type="single"
                      collapsible
                      defaultValue={visibleDays[0]?.dateKey}
                      className="w-full space-y-3"
                    >
                      {visibleDays.map(
                        ({
                          dateKey,
                          displayDate,
                          availableTimesForDay,
                          selectedOnThisDayCount,
                          selectableTimesCount,
                        }) => (
                          <AccordionItem
                            key={dateKey}
                            value={dateKey}
                            className={cn(
                              "bg-white border rounded-xl shadow-xs transition-colors overflow-hidden",
                              selectedOnThisDayCount > 0
                                ? "border-[hsl(var(--golf-green))]/50"
                                : "border-gray-200/80 hover:border-gray-300",
                            )}
                          >
                            <AccordionTrigger className="hover:no-underline px-3.5 py-3 sm:px-4 sm:py-3.5">
                              <div className="flex items-center gap-3 sm:gap-3.5 text-left min-w-0">
                                <div
                                  className={cn(
                                    "w-9 h-9 sm:w-11 sm:h-11 rounded-lg sm:rounded-xl flex flex-col items-center justify-center shrink-0 font-bold",
                                    selectedOnThisDayCount > 0
                                      ? "bg-[hsl(var(--golf-green))] text-white"
                                      : "bg-gray-100 text-gray-700",
                                  )}
                                >
                                  <span className="text-[9px] sm:text-[10px] uppercase leading-none opacity-80">
                                    {format(displayDate, "MMM")}
                                  </span>
                                  <span className="text-sm sm:text-base leading-none mt-0.5">
                                    {format(displayDate, "d")}
                                  </span>
                                </div>
                                <div className="min-w-0">
                                  <p className="font-semibold text-sm sm:text-base text-gray-900 leading-snug">
                                    {format(displayDate, "EEEE, MMMM d, yyyy")}
                                  </p>
                                  <div className="flex flex-wrap items-center gap-2 mt-0.5">
                                    <span className="text-[11px] sm:text-xs text-gray-500 font-medium">
                                      {selectableTimesCount} available{" "}
                                      {selectableTimesCount === 1 ? "time" : "times"}
                                    </span>
                                    {selectedOnThisDayCount > 0 && (
                                      <span className="text-[11px] font-semibold text-[hsl(var(--golf-green))] bg-[hsl(var(--golf-green))]/10 px-2 py-0.5 rounded-full">
                                        {selectedOnThisDayCount} selected
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        </AccordionTrigger>
                        <AccordionContent className="px-4 pb-4 pt-1 border-t border-gray-100">
                          <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2.5 pt-3">
                            {availableTimesForDay.map(({ h, m }) => {
                              const currentStartTotal = h * 60 + m;
                              const currentEndTotal =
                                currentStartTotal + durationMinutes;

                              let isSelected = false;
                              let isOverlap = false;

                              // Check in-cart status first
                              let isInCart = false;
                              inCartSlots.forEach((slot) => {
                                const sDate = normalizeFromUTC(slot.date);
                                if (!isSameDay(sDate, displayDate)) return;
                                const [sH, sM] = slot.startTime
                                  .split(":")
                                  .map(Number);
                                if (sH === h && sM === m) isInCart = true;
                              });

                              selectedSlots.forEach((slot) => {
                                const sDate = normalizeFromUTC(slot.date);
                                if (!isSameDay(sDate, displayDate)) return;

                                const [sH, sM] = slot.startTime
                                  .split(":")
                                  .map(Number);
                                const [sEndH, sEndM] = slot.endTime
                                  .split(":")
                                  .map(Number);

                                // Check for exact match (Selected)
                                if (sH === h && sM === m) {
                                  isSelected = true;
                                  return;
                                }

                                // Check for overlap (Disabled)
                                const sStartTotal = sH * 60 + sM;
                                const sEndTotal = sEndH * 60 + sEndM;

                                // Overlap condition: StartA < EndB && EndA > StartB
                                if (
                                  currentStartTotal < sEndTotal &&
                                  currentEndTotal > sStartTotal
                                ) {
                                  isOverlap = true;
                                }
                              });

                              // Check for overlap with Cart Slots
                              if (!isOverlap) {
                                inCartSlots.forEach((slot) => {
                                  const sDate = normalizeFromUTC(slot.date);
                                  if (!isSameDay(sDate, displayDate)) return;

                                  const [sH, sM] = slot.startTime
                                    .split(":")
                                    .map(Number);
                                  const [sEndH, sEndM] = slot.endTime
                                    .split(":")
                                    .map(Number);

                                  const sStartTotal = sH * 60 + sM;
                                  const sEndTotal = sEndH * 60 + sEndM;

                                  if (
                                    currentStartTotal < sEndTotal &&
                                    currentEndTotal > sStartTotal
                                  ) {
                                    isOverlap = true;
                                  }
                                });
                              }

                              return (
                                <button
                                  type="button"
                                  key={`${h}-${m}`}
                                  onClick={() => {
                                    let slotInCart = false;
                                    inCartSlots.forEach((s) => {
                                      if (
                                        !isSameDay(
                                          normalizeFromUTC(s.date),
                                          displayDate,
                                        )
                                      )
                                        return;
                                      const [sH, sM] = s.startTime
                                        .split(":")
                                        .map(Number);
                                      if (sH === h && sM === m)
                                        slotInCart = true;
                                    });

                                    const limitReached =
                                      selectedSlots.length >= maxSlots;

                                    if (
                                      !isBusy &&
                                      !hasInsufficientRemaining &&
                                      !isOverlap &&
                                      !slotInCart &&
                                      (!limitReached || isSelected)
                                    ) {
                                      handleSlotClick(displayDate, h, m);
                                    }
                                  }}
                                  disabled={
                                    isBusy ||
                                    hasInsufficientRemaining ||
                                    isOverlap ||
                                    (selectedSlots.length >= maxSlots &&
                                      !isSelected)
                                  }
                                  title={
                                    isInCart
                                      ? "Already in your cart"
                                      : undefined
                                  }
                                  className={cn(
                                    "px-2 rounded-lg text-xs sm:text-sm font-semibold border transition-all",
                                    isInCart ? "py-1" : "py-2.5",
                                    isSelected
                                      ? isBusy || hasInsufficientRemaining
                                        ? "bg-[hsl(var(--golf-green))] border-[hsl(var(--golf-green))] text-white shadow-sm ring-2 ring-[hsl(var(--golf-green))]/25 opacity-80 cursor-not-allowed"
                                        : "bg-[hsl(var(--golf-green))] border-[hsl(var(--golf-green))] text-white shadow-sm ring-2 ring-[hsl(var(--golf-green))]/25 cursor-pointer"
                                      : isInCart
                                        ? "bg-gray-100 border-gray-300 border-dashed text-gray-600 cursor-default"
                                        : isBusy ||
                                            hasInsufficientRemaining ||
                                            isOverlap ||
                                            (selectedSlots.length >= maxSlots &&
                                              !isSelected)
                                          ? "bg-gray-50 border-gray-100 text-gray-300 cursor-not-allowed"
                                          : "bg-white border-gray-200 text-gray-800 hover:border-[hsl(var(--golf-green))] hover:bg-[hsl(var(--golf-green))]/5 hover:text-[hsl(var(--golf-green))] shadow-2xs cursor-pointer",
                                  )}
                                >
                                  {isInCart ? (
                                    <span className="flex flex-col items-center justify-center leading-tight">
                                      <span>{formatTime(h, m)}</span>
                                      <span className="inline-flex items-center gap-0.5 text-[10px] font-medium text-gray-500 mt-0.5">
                                        <ShoppingCart className="w-2.5 h-2.5" />
                                        In cart
                                      </span>
                                    </span>
                                  ) : (
                                    formatTime(h, m)
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        </AccordionContent>
                      </AccordionItem>
                      ))}
                    </Accordion>
                  );
                })()}

                {sortedAvailableDates.every((dateKey) => {
                  const [yearNum, monthNum, dayNum] = dateKey.split("-").map(Number);
                  const displayDate = new Date(yearNum, monthNum - 1, dayNum);
                  const intervals = dailyIntervalsMap.get(dateKey) || [];
                  for (let t = START_HOUR * 60; t < END_HOUR * 60; t += 30) {
                    const endTotal = t + durationMinutes;
                    if (endTotal > END_HOUR * 60) continue;
                    if (!intervals.some((iv) => t >= iv.start && endTotal <= iv.end)) continue;
                    const overlapsInCart = inCartSlots.some((slot) => {
                      if (!isSameDay(normalizeFromUTC(slot.date), displayDate)) return false;
                      const [sH, sM] = slot.startTime.split(":").map(Number);
                      const [eH, eM] = slot.endTime.split(":").map(Number);
                      return t < eH * 60 + eM && endTotal > sH * 60 + sM;
                    });
                    if (!overlapsInCart) return false;
                  }
                  return true;
                }) && (
                  <div className="text-center py-12 bg-white rounded-xl border border-dashed border-gray-200 px-6">
                    <Clock className="w-8 h-8 text-gray-300 mx-auto mb-2" />
                    <p className="text-sm text-gray-500">
                      {showAddedSuccess || inCartSlots.length > 0
                        ? "All remaining open times for this package are in your cart."
                        : `No available times fit this package duration (${durationMinutes} minutes). Please try another package or check back later.`}
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Sidebar */}
          <div className="w-full md:w-80 lg:w-[340px] md:border-l border-t md:border-t-0 border-gray-200 bg-white flex flex-col min-h-0 z-20 overflow-hidden">
            {/* Desktop sidebar (always visible) */}
            <div className="hidden md:flex md:flex-col md:flex-1 min-h-0 overflow-hidden">
              <div className="p-5 border-b border-gray-100 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-bold text-base text-gray-900">
                    Selected Times
                  </h3>
                  <span
                    className={cn(
                      "text-xs font-semibold px-2.5 py-0.5 rounded-full",
                      isComplete
                        ? "bg-emerald-100 text-emerald-800"
                        : "bg-gray-100 text-gray-600",
                    )}
                  >
                    {selectedCount} / {maxSlots}
                  </span>
                </div>
                <div className="w-full h-1.5 bg-gray-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[hsl(var(--golf-green))] rounded-full transition-all duration-300"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
                <p
                  className={cn(
                    "text-xs flex items-center gap-1.5",
                    isComplete
                      ? "text-[hsl(var(--golf-green))] font-semibold"
                      : "text-gray-500",
                  )}
                >
                  {isComplete && <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
                  <span>
                    {isComplete
                      ? `All ${maxSlots} session${maxSlots !== 1 ? "s" : ""} selected. Ready below.`
                      : `Select ${maxSlots - selectedCount} more slot${maxSlots - selectedCount !== 1 ? "s" : ""} to continue.`}
                  </span>
                </p>
              </div>

              <div className="flex-1 p-5 space-y-3 overflow-y-auto min-h-0 bg-gray-50/40">
                {selectedSlots.length > 0 || selectedSlot ? (
                  <>
                    {selectedSlots.map((slot, idx) => (
                      <div
                        key={idx}
                        className="p-3.5 rounded-xl border border-[hsl(var(--golf-green))]/30 bg-white shadow-xs hover:border-[hsl(var(--golf-green))]/60 transition-colors flex items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-9 h-9 rounded-lg bg-[hsl(var(--golf-green))]/10 text-[hsl(var(--golf-green))] flex items-center justify-center shrink-0">
                            <CalendarIcon className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <p className="font-semibold text-gray-900 text-sm truncate">
                              {format(
                                normalizeFromUTC(slot.date),
                                "EEEE, MMM d",
                              )}
                            </p>
                            <p className="font-medium text-[hsl(var(--golf-green))] text-xs mt-0.5">
                              {formatTime12(slot.startTime)} –{" "}
                              {formatTime12(slot.endTime)}
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => onRemoveSlot && onRemoveSlot(slot)}
                          aria-label="Remove selected time"
                          title="Remove"
                          className="h-7 w-7 rounded-full flex items-center justify-center text-gray-400 hover:text-red-600 hover:bg-red-50 border border-transparent hover:border-red-100 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                    {selectedSlot && selectedSlots.length === 0 && (
                      <div className="p-3.5 rounded-xl border border-[hsl(var(--golf-green))]/30 bg-white shadow-xs flex items-center gap-3">
                        <div className="w-9 h-9 rounded-lg bg-[hsl(var(--golf-green))]/10 text-[hsl(var(--golf-green))] flex items-center justify-center shrink-0">
                          <CalendarIcon className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <p className="font-semibold text-gray-900 text-sm truncate">
                            {format(
                              normalizeFromUTC(selectedSlot.date),
                              "EEEE, MMM d",
                            )}
                          </p>
                          <p className="font-medium text-[hsl(var(--golf-green))] text-xs mt-0.5">
                            {formatTime12(selectedSlot.startTime)} –{" "}
                            {formatTime12(selectedSlot.endTime)}
                          </p>
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="text-center py-8 px-4 border border-dashed rounded-xl border-gray-200 bg-white">
                    <Clock className="w-6 h-6 text-gray-300 mx-auto mb-2" />
                    <p className="text-gray-500 text-sm font-medium">
                      No time selected yet
                    </p>
                    <p className="text-gray-400 text-xs mt-1">
                      Choose an available time from the list.
                    </p>
                  </div>
                )}
              </div>
            </div>

            {/* Mobile sidebar (collapsible accordion) */}
            <div className="md:hidden">
              <Accordion type="single" collapsible>
                <AccordionItem value="selected-times" className="border-0">
                  <AccordionTrigger className="px-4 py-3 hover:no-underline [&>svg]:rotate-180 [&[data-state=open]>svg]:rotate-0">
                    <div className="flex items-center gap-2.5 w-full">
                      <h3 className="font-bold text-sm text-gray-900">
                        Selected Times
                      </h3>
                      <span
                        className={cn(
                          "text-xs font-semibold px-2 py-0.5 rounded-full",
                          isComplete
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-gray-100 text-gray-600",
                        )}
                      >
                        {selectedCount} / {maxSlots}
                      </span>
                    </div>
                  </AccordionTrigger>
                  <AccordionContent className="px-4 pb-3">
                    <p
                      className={cn(
                        "text-xs mb-2.5 flex items-center gap-1.5",
                        isComplete
                          ? "text-[hsl(var(--golf-green))] font-semibold"
                          : "text-gray-500",
                      )}
                    >
                      {isComplete && (
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span>
                        {isComplete
                          ? `All ${maxSlots} session${maxSlots !== 1 ? "s" : ""} scheduled. Ready below.`
                          : `Select ${maxSlots - selectedCount} more slot${maxSlots - selectedCount !== 1 ? "s" : ""}`}
                      </span>
                    </p>
                    <div className="space-y-2 max-h-[92px] overflow-y-auto pr-1">
                      {selectedSlots.length > 0 || selectedSlot ? (
                        <>
                          {selectedSlots.map((slot, idx) => (
                            <div
                              key={idx}
                              className="p-2.5 rounded-lg border border-[hsl(var(--golf-green))]/30 bg-white flex items-center justify-between gap-2"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <div className="w-7 h-7 bg-[hsl(var(--golf-green))]/10 text-[hsl(var(--golf-green))] rounded-md flex items-center justify-center shrink-0">
                                  <CalendarIcon className="w-3.5 h-3.5" />
                                </div>
                                <div className="min-w-0">
                                  <p className="font-semibold text-gray-900 text-xs truncate">
                                    {format(
                                      normalizeFromUTC(slot.date),
                                      "EEE, MMM d",
                                    )}
                                  </p>
                                  <p className="font-medium text-[hsl(var(--golf-green))] text-xs">
                                    {formatTime12(slot.startTime)} –{" "}
                                    {formatTime12(slot.endTime)}
                                  </p>
                                </div>
                              </div>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  onRemoveSlot && onRemoveSlot(slot)
                                }
                                aria-label="Remove selected time"
                                title="Remove"
                                className="h-7 w-7 rounded-full flex items-center justify-center text-gray-400 hover:text-red-600 hover:bg-red-50 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ))}
                          {selectedSlot && selectedSlots.length === 0 && (
                            <div className="p-2.5 rounded-lg border border-[hsl(var(--golf-green))]/30 bg-white flex items-center gap-2.5">
                              <div className="w-7 h-7 bg-[hsl(var(--golf-green))]/10 text-[hsl(var(--golf-green))] rounded-md flex items-center justify-center shrink-0">
                                <CalendarIcon className="w-3.5 h-3.5" />
                              </div>
                              <div>
                                <p className="font-semibold text-gray-900 text-xs">
                                  {format(
                                    normalizeFromUTC(selectedSlot.date),
                                    "EEE, MMM d",
                                  )}
                                </p>
                                <p className="font-medium text-[hsl(var(--golf-green))] text-xs">
                                  {formatTime12(selectedSlot.startTime)} –{" "}
                                  {formatTime12(selectedSlot.endTime)}
                                </p>
                              </div>
                            </div>
                          )}
                        </>
                      ) : (
                        <div className="text-center py-3 border border-dashed rounded-lg border-gray-200">
                          <Clock className="w-5 h-5 text-gray-300 mx-auto mb-1" />
                          <p className="text-gray-400 text-xs">
                            No time selected.
                          </p>
                        </div>
                      )}
                    </div>
                  </AccordionContent>
                </AccordionItem>
              </Accordion>
            </div>

            <div className="shrink-0 p-3.5 sm:p-4 md:p-5 border-t border-gray-100 bg-white">
              {!isComplete && !showAddedSuccess && footerBlockReason && (
                <p className="md:hidden text-[11px] text-center text-gray-500 mb-2">
                  {footerBlockReason}
                </p>
              )}
              <div className="grid grid-cols-2 gap-2.5">
                <DisabledActionTooltip reason={footerBlockReason}>
                  <button
                    type="button"
                    disabled={actionsDisabled}
                    onClick={() => void onAddToCart?.()}
                    aria-busy={isAddingToCart}
                    className={`${getAddToCartButtonClass(actionsDisabled)} ${
                      footerBlockReason ? "pointer-events-none" : ""
                    }`}
                  >
                    {isAddingToCart ? (
                      <>
                        <Loader2 className="mr-1.5 h-4 w-4 animate-spin shrink-0" />
                        Adding...
                      </>
                    ) : (
                      "Add to Cart"
                    )}
                  </button>
                </DisabledActionTooltip>
                <DisabledActionTooltip reason={footerBlockReason}>
                  <button
                    type="button"
                    disabled={actionsDisabled}
                    onClick={() => void onBuyNow?.()}
                    aria-busy={isBuyNowLoading}
                    className={`${getBuyNowButtonClass(actionsDisabled)} ${
                      footerBlockReason ? "pointer-events-none" : ""
                    }`}
                  >
                    {isBuyNowLoading ? (
                      <>
                        <Loader2 className="mr-1.5 h-4 w-4 animate-spin shrink-0" />
                        Redirecting...
                      </>
                    ) : (
                      "Buy Now"
                    )}
                  </button>
                </DisabledActionTooltip>
              </div>
              {showAddedSuccess && (
                <div className="mt-2.5 flex items-center justify-center gap-1.5 text-xs font-medium text-green-700 animate-in fade-in slide-in-from-top-1">
                  <Check className="h-3.5 w-3.5 shrink-0" />
                  <span>Added to cart</span>
                  <span className="text-gray-300">·</span>
                  <Link
                    href="/cart"
                    onClick={() => onOpenChange(false)}
                    className="underline underline-offset-2 hover:text-green-800"
                  >
                    View cart
                  </Link>
                </div>
              )}
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
