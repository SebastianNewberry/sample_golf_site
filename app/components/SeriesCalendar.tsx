"use client";

import { useState, useMemo, useEffect } from "react";
import Link from "next/link";
import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import {
  formatTime12h,
  isUnlimitedCapacity,
  normalizeDateString,
  parseLocalDate,
} from "@/lib/session-schedule";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Calendar as CalendarIcon,
  Check,
  CheckCircle2,
  Clock,
  ShoppingCart,
  Users,
  X,
} from "lucide-react";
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

export interface SeriesSlot {
  date: string; // "YYYY-MM-DD"
  startTime: string; // "HH:MM"
  endTime: string; // "HH:MM"
}

export interface SlotCapacity {
  enrolled: number;
  capacity: number;
  inCart?: number;
}

export interface SeriesCalendarProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  availableSlots: SeriesSlot[];
  onSelectSlot: (slot: SeriesSlot) => void;
  onRemoveSlot?: (slot: SeriesSlot) => void;
  selectedSlots?: SeriesSlot[];
  programName?: string;
  maxSlots?: number;
  inCartSlots?: SeriesSlot[];
  /** Per-slot capacity info: key is "YYYY-MM-DD|HH:MM" */
  slotCapacities?: Record<string, SlotCapacity>;
  onAddToCart?: () => void | Promise<void>;
  onBuyNow?: () => void | Promise<void>;
  isAddingToCart?: boolean;
  isBuyNowLoading?: boolean;
  showAddedSuccess?: boolean;
  remainingBookableCount?: number;
  prunedNotice?: string | null;
  onDismissPrunedNotice?: () => void;
}

const formatTime12 = (time24: string) => formatTime12h(time24);

export function SeriesCalendar({
  open,
  onOpenChange,
  availableSlots,
  onSelectSlot,
  onRemoveSlot,
  selectedSlots = [],
  programName,
  maxSlots = 1,
  inCartSlots = [],
  slotCapacities = {},
  onAddToCart,
  onBuyNow,
  isAddingToCart = false,
  isBuyNowLoading = false,
  showAddedSuccess = false,
  remainingBookableCount,
  prunedNotice,
  onDismissPrunedNotice,
}: SeriesCalendarProps) {
  const [isMounted, setIsMounted] = useState(false);

  useEffect(() => {
    setIsMounted(true);
  }, []);

  // Filter out past dates in America/New_York (matches server validation; re-runs on modal reopen)
  const filteredSlots = useMemo(() => {
    if (!open) return [];
    const now = new Date();

    return availableSlots
      .map((slot) => ({
        ...slot,
        date: normalizeDateString(slot.date),
      }))
      .filter((slot) => {
        const slotStart = fromZonedTime(
          `${slot.date} ${slot.startTime}`,
          "America/New_York",
        );
        return !Number.isNaN(slotStart.getTime()) && slotStart > now;
      });
  }, [availableSlots, open]);

  // Sort by date
  const sortedSlots = useMemo(() => {
    return [...filteredSlots].sort((a, b) => {
      const dateCompare = a.date.localeCompare(b.date);
      if (dateCompare !== 0) return dateCompare;
      return a.startTime.localeCompare(b.startTime);
    });
  }, [filteredSlots]);

  const isComplete = selectedSlots.length >= maxSlots;

  const handleSlotClick = (slot: SeriesSlot) => {
    // Check if already selected
    const isSelected = selectedSlots.some(
      (s) => normalizeDateString(s.date) === slot.date && s.startTime === slot.startTime,
    );

    if (isSelected) {
      onRemoveSlot?.(slot);
      return;
    }

    // Check capacity (DB enrollments + spots already in cart; 0 = unlimited)
    const key = `${slot.date}|${slot.startTime}`;
    const cap = slotCapacities[key];
    const inCartCount =
      cap?.inCart ??
      inCartSlots.filter(
        (s) => normalizeDateString(s.date) === slot.date && s.startTime === slot.startTime,
      ).length;
    if (
      cap &&
      !isUnlimitedCapacity(cap.capacity) &&
      cap.enrolled + inCartCount >= cap.capacity
    ) {
      return;
    }

    // Check if max reached
    if (selectedSlots.length >= maxSlots) return;

    onSelectSlot(slot);
  };

  if (!isMounted) return null;

  const progressPct = Math.min(
    100,
    Math.round((selectedSlots.length / Math.max(1, maxSlots)) * 100),
  );

  const isBusy = isAddingToCart || isBuyNowLoading;
  const hasInsufficientRemaining =
    !isBuyNowLoading &&
    typeof remainingBookableCount === "number" &&
    remainingBookableCount < maxSlots;
  const remainingNeeded = Math.max(0, maxSlots - selectedSlots.length);
  const actionsDisabled = !isComplete || isBusy || hasInsufficientRemaining;
  const footerBlockReason = isBusy
    ? null
    : hasInsufficientRemaining
      ? inCartSlots.length > 0 || showAddedSuccess
        ? "All remaining spots for this package are in your cart."
        : "Not enough open sessions remain for this package."
      : !isComplete
        ? `Select ${remainingNeeded} more session${remainingNeeded === 1 ? "" : "s"} to continue`
        : null;

  const hasAnyFiniteSlot = sortedSlots.some((slot) => {
    const cap = slotCapacities[`${slot.date}|${slot.startTime}`];
    return cap ? !isUnlimitedCapacity(cap.capacity) : false;
  });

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
                Pick Your Sessions{programName ? ` — ${programName}` : ""}
              </DialogTitle>
              <p className="text-[11px] sm:text-xs text-gray-500 mt-0.5 flex items-center gap-1.5 leading-snug">
                <Clock className="w-3 h-3 shrink-0" />
                <span>
                  Select {maxSlots > 1 ? `${maxSlots}` : "a"} session date
                  {maxSlots > 1 ? "s" : ""} from the schedule • Eastern Time (ET)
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
            {hasAnyFiniteSlot && (
              <div className="flex items-center gap-1.5">
                <div className="w-3 h-3 bg-red-100 border border-red-200 rounded-sm" />
                <span>Full</span>
              </div>
            )}
          </div>
        </div>

        {/* Main Content */}
        <div className="flex-1 overflow-hidden flex flex-col md:flex-row">
          {/* Slots List */}
          <div className="flex-1 flex flex-col bg-gray-50/70 min-w-0 overflow-hidden">
            <div className="flex-1 overflow-auto p-4 sm:p-6">
              <div className="max-w-3xl mx-auto space-y-2.5">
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
                      ? "All remaining spots for this package are already in your cart. View your cart below or close this window to choose a different package."
                      : `Fewer than ${maxSlots} open ${maxSlots === 1 ? "session remains" : "sessions remain"} for this package. Close this window to pick another package.`}
                  </div>
                )}
                {sortedSlots.length === 0 && (
                  <div className="text-center py-12 bg-white rounded-xl border border-dashed border-gray-200 px-6">
                    <CalendarIcon className="w-8 h-8 text-gray-300 mx-auto mb-2" />
                    <p className="text-sm text-gray-500">
                      No available sessions found. Please check back later.
                    </p>
                  </div>
                )}

                {sortedSlots.map((slot) => {
                  const key = `${slot.date}|${slot.startTime}`;
                  const cap = slotCapacities[key];
                  const isUnlimitedSlot = cap
                    ? isUnlimitedCapacity(cap.capacity)
                    : false;
                  const inCartCount =
                    cap?.inCart ??
                    inCartSlots.filter(
                      (s) =>
                        normalizeDateString(s.date) === slot.date &&
                        s.startTime === slot.startTime,
                    ).length;
                  const usedSpots = (cap?.enrolled ?? 0) + inCartCount;
                  const isFull =
                    cap && !isUnlimitedSlot ? usedSpots >= cap.capacity : false;
                  const spotsLeft =
                    cap && !isUnlimitedSlot
                      ? Math.max(0, cap.capacity - usedSpots)
                      : undefined;

                  const isSelected = selectedSlots.some(
                    (s) =>
                      normalizeDateString(s.date) === slot.date &&
                      s.startTime === slot.startTime,
                  );

                  const isInCart = inCartCount > 0;

                  const isDisabled =
                    isBusy ||
                    hasInsufficientRemaining ||
                    isFull ||
                    (selectedSlots.length >= maxSlots && !isSelected);

                  // Noon UTC + UTC formatting shows the same day in every timezone
                  const displayDate = parseLocalDate(normalizeDateString(slot.date));

                  const hasAnyFiniteSlot = sortedSlots.some((slot) => {
    const cap = slotCapacities[`${slot.date}|${slot.startTime}`];
    return cap ? !isUnlimitedCapacity(cap.capacity) : false;
  });

  return (
                    <button
                      type="button"
                      key={key}
                      onClick={() => {
                        if (isBusy || hasInsufficientRemaining) return;
                        handleSlotClick(slot);
                      }}
                      disabled={isBusy || hasInsufficientRemaining || (isDisabled && !isSelected)}
                      className={cn(
                        "w-full p-3 sm:p-4 rounded-xl border transition-all text-left flex items-start sm:items-center justify-between gap-3 sm:gap-4",
                        isSelected
                          ? "bg-[hsl(var(--golf-green))]/5 border-[hsl(var(--golf-green))] ring-1 ring-[hsl(var(--golf-green))]/25 shadow-xs cursor-pointer"
                          : isFull
                            ? "bg-red-50/70 border-red-200/80 opacity-65 cursor-not-allowed"
                            : isDisabled
                              ? "bg-gray-50 border-gray-100 opacity-50 cursor-not-allowed"
                              : isInCart
                                ? "bg-white border-gray-300 hover:border-[hsl(var(--golf-green))] hover:bg-[hsl(var(--golf-green))]/5 shadow-2xs cursor-pointer"
                                : "bg-white border-gray-200/80 hover:border-[hsl(var(--golf-green))] hover:bg-[hsl(var(--golf-green))]/5 shadow-2xs cursor-pointer",
                      )}
                    >
                      <div className="flex items-start sm:items-center gap-3 sm:gap-3.5 min-w-0 flex-1">
                        <div
                          className={cn(
                            "w-9 h-9 sm:w-11 sm:h-11 rounded-lg sm:rounded-xl flex flex-col items-center justify-center text-sm font-bold shrink-0",
                            isSelected
                              ? "bg-[hsl(var(--golf-green))] text-white"
                              : isFull
                                ? "bg-red-100 text-red-600"
                                : "bg-gray-100 text-gray-700",
                          )}
                        >
                          <span className="text-[9px] sm:text-[10px] uppercase leading-none opacity-80">
                            {formatInTimeZone(displayDate, "UTC", "MMM")}
                          </span>
                          <span className="text-sm sm:text-base leading-none mt-0.5">
                            {formatInTimeZone(displayDate, "UTC", "d")}
                          </span>
                        </div>
                        <div className="min-w-0 flex-1 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-4">
                          <div className="min-w-0">
                            <p className="font-semibold text-gray-900 text-sm sm:text-base leading-snug">
                              {formatInTimeZone(displayDate, "UTC", "EEEE, MMMM d, yyyy")}
                            </p>
                            <p className="text-[11px] sm:text-xs text-gray-500 flex items-center gap-1.5 mt-0.5">
                              <Clock className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
                              <span>
                                {formatTime12(slot.startTime)} –{" "}
                                {formatTime12(slot.endTime)}
                              </span>
                            </p>
                          </div>

                          {(isInCart || (cap && !isUnlimitedSlot)) && (
                            <div className="flex items-center gap-1.5 sm:gap-2.5 flex-wrap sm:justify-end shrink-0">
                              {isInCart && (
                                <span className="inline-flex items-center gap-1 text-xs bg-gray-100 text-gray-700 border border-gray-200 font-semibold px-2.5 py-0.5 rounded-full">
                                  <ShoppingCart className="w-3 h-3 text-gray-500" />
                                  {inCartCount} in cart
                                </span>
                              )}

                              {/* Capacity badge (hidden when unlimited) */}
                              {cap && !isUnlimitedSlot && (
                                <div
                                  className={cn(
                                    "flex items-center gap-1 text-xs font-semibold px-2.5 py-0.5 rounded-full",
                                    isFull
                                      ? "bg-red-100 text-red-700"
                                      : "bg-emerald-100 text-emerald-800",
                                  )}
                                >
                                  <Users className="w-3 h-3" />
                                  {isFull
                                    ? isInCart
                                      ? "Full (In Cart)"
                                      : "Full"
                                    : `${spotsLeft} spot${spotsLeft !== 1 ? "s" : ""} left`}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      </div>

                      {isSelected && (
                        <div className="w-6 h-6 rounded-full bg-[hsl(var(--golf-green))] text-white flex items-center justify-center shrink-0 mt-1 sm:mt-0">
                          <Check className="w-3.5 h-3.5 stroke-[3]" />
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Sidebar */}
          <div className="w-full md:w-80 lg:w-[340px] md:border-l border-t md:border-t-0 border-gray-200 bg-white flex flex-col min-h-0 z-20 overflow-hidden">
            {/* Desktop sidebar */}
            <div className="hidden md:flex md:flex-col md:flex-1 min-h-0 overflow-hidden">
              <div className="p-5 border-b border-gray-100 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-bold text-base text-gray-900">
                    Selected Sessions
                  </h3>
                  <span
                    className={cn(
                      "text-xs font-semibold px-2.5 py-0.5 rounded-full",
                      isComplete
                        ? "bg-emerald-100 text-emerald-800"
                        : "bg-gray-100 text-gray-600",
                    )}
                  >
                    {selectedSlots.length} / {maxSlots}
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
                  {isComplete && (
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>
                    {isComplete
                      ? `All ${maxSlots} session${maxSlots !== 1 ? "s" : ""} selected. Ready below.`
                      : `Select ${maxSlots - selectedSlots.length} more session${maxSlots - selectedSlots.length !== 1 ? "s" : ""} to continue.`}
                  </span>
                </p>
              </div>

              <div className="flex-1 p-5 space-y-3 overflow-y-auto min-h-0 bg-gray-50/40">
                {selectedSlots.length > 0 ? (
                  selectedSlots.map((slot, idx) => {
                    const displayDate = parseLocalDate(normalizeDateString(slot.date));
                    const hasAnyFiniteSlot = sortedSlots.some((slot) => {
    const cap = slotCapacities[`${slot.date}|${slot.startTime}`];
    return cap ? !isUnlimitedCapacity(cap.capacity) : false;
  });

  return (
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
                              {formatInTimeZone(displayDate, "UTC", "EEEE, MMM d")}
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
                          onClick={() => onRemoveSlot?.(slot)}
                          aria-label="Remove selected session"
                          title="Remove"
                          className="h-7 w-7 rounded-full flex items-center justify-center text-gray-400 hover:text-red-600 hover:bg-red-50 border border-transparent hover:border-red-100 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    );
                  })
                ) : (
                  <div className="text-center py-8 px-4 border border-dashed rounded-xl border-gray-200 bg-white">
                    <CalendarIcon className="w-6 h-6 text-gray-300 mx-auto mb-2" />
                    <p className="text-gray-500 text-sm font-medium">
                      No sessions selected yet
                    </p>
                    <p className="text-gray-400 text-xs mt-1">
                      Click available dates on the left to select them.
                    </p>
                  </div>
                )}
              </div>
            </div>

            {/* Mobile sidebar */}
            <div className="md:hidden">
              <Accordion type="single" collapsible>
                <AccordionItem value="selected-sessions" className="border-0">
                  <AccordionTrigger className="px-4 py-3 hover:no-underline [&>svg]:rotate-180 [&[data-state=open]>svg]:rotate-0">
                    <div className="flex items-center gap-2.5 w-full">
                      <h3 className="font-bold text-sm text-gray-900">
                        Selected Sessions
                      </h3>
                      <span
                        className={cn(
                          "text-xs font-semibold px-2 py-0.5 rounded-full",
                          isComplete
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-gray-100 text-gray-600",
                        )}
                      >
                        {selectedSlots.length} / {maxSlots}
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
                          ? `All ${maxSlots} session${maxSlots !== 1 ? "s" : ""} selected. Ready below.`
                          : `Select ${maxSlots - selectedSlots.length} more session${maxSlots - selectedSlots.length !== 1 ? "s" : ""}`}
                      </span>
                    </p>
                    <div className="space-y-2 max-h-[92px] overflow-y-auto pr-1">
                      {selectedSlots.length > 0 ? (
                        selectedSlots.map((slot, idx) => {
                          const displayDate = parseLocalDate(
                            normalizeDateString(slot.date),
                          );
                          const hasAnyFiniteSlot = sortedSlots.some((slot) => {
    const cap = slotCapacities[`${slot.date}|${slot.startTime}`];
    return cap ? !isUnlimitedCapacity(cap.capacity) : false;
  });

  return (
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
                                    {formatInTimeZone(
                                      displayDate,
                                      "UTC",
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
                                onClick={() => onRemoveSlot?.(slot)}
                                aria-label="Remove selected session"
                                title="Remove"
                                className="h-7 w-7 rounded-full flex items-center justify-center text-gray-400 hover:text-red-600 hover:bg-red-50 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          );
                        })
                      ) : (
                        <div className="text-center py-3 border border-dashed rounded-lg border-gray-200">
                          <CalendarIcon className="w-5 h-5 text-gray-300 mx-auto mb-1" />
                          <p className="text-gray-400 text-xs">
                            No sessions selected.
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
                    Add to Cart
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
                    Buy Now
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
