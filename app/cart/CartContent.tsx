"use client";

import React, { useEffect } from "react";
import Image from "next/image";
import Link from "next/link";
import { useCart } from "@/app/components/cart/CartContext";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { DiscountSection } from "@/app/components/cart/DiscountSection";
import {
  Trash2,
  Minus,
  Plus,
  ShoppingCart,
  ArrowRight,
  Loader2,
  Calendar,
  Clock,
  Users,
  ChevronUp,
  MapPin,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import {
  getCurrentAcademyLocation,
  type AcademyLocationInfo,
} from "@/lib/academy-location";

function CartLocationCard({ location }: { location: AcademyLocationInfo }) {
  return (
    <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
      <div className="flex items-center justify-between gap-2 bg-orange-500 px-3.5 py-2">
        <span className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-white">
          <MapPin className="h-3.5 w-3.5 shrink-0" />
          Program Location
        </span>
        <span className="text-[11px] font-semibold uppercase tracking-wide text-white/90">
          {location.season}
        </span>
      </div>
      <div className="h-36 sm:h-40 w-full bg-gray-100">
        <iframe
          title={`${location.name} map`}
          src={location.embedMapUrl}
          width="100%"
          height="100%"
          style={{ border: 0 }}
          allowFullScreen
          loading="lazy"
          referrerPolicy="no-referrer-when-downgrade"
          className="h-full w-full"
        />
      </div>
      <div className="px-3.5 py-2.5">
        <p className="text-sm font-semibold text-gray-800 leading-snug">
          {location.name}
        </p>
        <a
          href={location.mapsHref}
          target="_blank"
          rel="noopener noreferrer"
          className="text-xs text-gray-600 underline underline-offset-2 hover:text-green-700 transition-colors"
        >
          {location.address}, {location.cityStateZip}
        </a>
      </div>
    </div>
  );
}
import { validateCartAvailability } from "@/app/actions/validation";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertCircle } from "lucide-react";
import { parseSchedule, formatTime12h } from "@/lib/session-schedule";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { formatPrice } from "@/lib/utils";
import { useProgramVisibility } from "@/app/components/ProgramVisibilityContext";
import {
  cartItemLineTotal,
  getCartItemOnCourseLimits,
} from "@/lib/pricing-options";

// Mapping of program IDs to their corresponding images
// Used as fallback when imageUrl is not available from database
const PROGRAM_IMAGE_MAP: Record<string, string> = {
  // Adult Programs
  "583078c5-6e1f-40fc-a1a0-8c1cc88a6d7b": "/golf_ready_level1.webp", // Get Golf Ready Level I
  "eb15499e-b573-4027-a2dc-1335bc7613b1": "/golf_ready_level2.webp", // Get Golf Ready Level II
  "9bc2b2b7-2774-4971-b469-4ce2a8d3a707": "/adult_short_game.webp", // Adult Short Game Series
  "9160a3a8-a652-4ddf-a13f-298336168e04": "/golf_for_women.webp", // Golf for Women
  "f89b62ee-ffda-421d-a525-8bd2a580f24e": "/adult_private_instruction.webp", // Adult Private Golf Instruction
  "0dc3ac70-8346-44c4-9ef6-b638ccbb9082": "/adult_open_practice.webp", // Adult Open Practice

  // Junior Programs
  "0284e4eb-fd96-4626-9009-272b7d985d88": "/junior_beginner_series.webp", // Junior Beginner Series
  "cc6a73ca-95fb-4acb-be01-6cee4ce44475": "/junior_development_series.gif", // Junior Developmental Series
  "8102629d-9ec3-4034-beca-16683db482f2": "/junior_golf_camp.webp", // Junior Golf Camp / Junior Developmental Golf Camp
  "754bf4be-0ef6-4123-b5ff-b107e03c2f10": "/junior_private_instruction.webp", // Junior Private Golf Instruction
};

// Private Instruction Program IDs for special handling
const PRIVATE_INSTRUCTION_IDS = [
  "f89b62ee-ffda-421d-a525-8bd2a580f24e", // Adult
  "754bf4be-0ef6-4123-b5ff-b107e03c2f10", // Junior
];

const SERIES_PROGRAM_IDS = [
  "cc6a73ca-95fb-4acb-be01-6cee4ce44475", // Junior Developmental Series
];

export default function CartContent() {
  const {
    items,
    total,
    taxAmount,
    discountAmount,
    finalTotal,
    appliedDiscount,
    isLoading,
    removeItem,
    updateQuantity,
    clearCart,
    refreshCart,
  } = useCart();
  const { firstActiveHref } = useProgramVisibility();
  const adultBrowseHref = firstActiveHref("adult");
  const juniorBrowseHref = firstActiveHref("junior");
  const router = useRouter();
  const searchParams = useSearchParams();
  const [validationErrors, setValidationErrors] = React.useState<
    Record<string, string>
  >({});
  const [priceUpdates, setPriceUpdates] = React.useState<
    { programName: string; oldPrice: string; newPrice: string }[]
  >([]);
  const [isValidating, setIsValidating] = React.useState(false);
  const [mobileSummaryOpen, setMobileSummaryOpen] = React.useState(false);
  const currentLocation = React.useMemo(() => getCurrentAcademyLocation(), []);

  const validateCart = React.useCallback(async () => {
    setIsValidating(true);
    setValidationErrors({});
    try {
      const result = await validateCartAvailability(items);
      if (result.priceUpdates?.length) {
        setPriceUpdates(result.priceUpdates);
        await refreshCart();
      }
      if (!result.valid && result.errors) {
        setValidationErrors(result.errors);
        window.scrollTo({ top: 0, behavior: "smooth" });
      } else if (result.valid && searchParams.get("validate") === "true") {
        // If valid and we were asked to validate (likely from checkout redirect),
        // but now it's valid? Maybe race condition resolved or logic error.
        // We can stay here or push back to checkout?
        // Safest to stay here and let user click proceed again.
      }
      return result.valid;
    } catch (error) {
      console.error("Validation error:", error);
      return false;
    } finally {
      setIsValidating(false);
    }
  }, [items, searchParams, refreshCart]);

  useEffect(() => {
    // Always validate on mount if there are items
    if (items.length > 0) {
      validateCart();
    }
  }, [items.length, validateCart]);

  useEffect(() => {
    if (searchParams.get("validate") === "true" && items.length > 0) {
      validateCart();
    }
  }, [searchParams, items.length, validateCart]);

  const handleProceedToCheckout = async () => {
    if (await validateCart()) {
      router.push("/checkout");
    }
  };

  // Helper function to format session dates for display using Eastern Time
  const formatSessionSchedule = (scheduleJson: unknown) => {
    const schedule = parseSchedule(scheduleJson);
    if (!schedule || schedule.length === 0) {
      return null;
    }

    // Sort by date
    const sortedSchedule = [...schedule].sort(
      (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime(),
    );

    // Helper to parse date string (YYYY-MM-DD) to Date object
    const parseDate = (dateString: string): Date => {
      const [year, month, day] = dateString.split("-").map(Number);
      return new Date(year, month - 1, day);
    };

    // Group sessions by day of week and time range
    const groups: Record<string, { day: string; time: string; dates: Date[] }> = {};

    sortedSchedule.forEach((s) => {
      const d = parseDate(s.date);
      const weekday = d.toLocaleDateString("en-US", {
        weekday: "long",
        timeZone: "America/New_York",
      });
      const timeRange = `${formatTime12h(s.startTime)} - ${formatTime12h(s.endTime)}`;
      const key = `${weekday}-${timeRange}`;

      if (!groups[key]) {
        groups[key] = { day: weekday, time: timeRange, dates: [] };
      }
      groups[key].dates.push(d);
    });

    const sessionGroups = Object.values(groups).map((group) => {
      group.dates.sort((a, b) => a.getTime() - b.getTime());
      const firstDate = group.dates[0];
      const lastDate = group.dates[group.dates.length - 1];

      const formatDateShort = (d: Date) =>
        d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" });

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

    return {
      sessionCount: schedule.length,
      sessionGroups,
    };
  };

  // Helper to format slot metadata (private instruction + series)
  const formatSlotMetadata = (metadataJson: string | null) => {
    if (!metadataJson) return null;
    try {
      const metadata = JSON.parse(metadataJson);
      if (!metadata.slots || !Array.isArray(metadata.slots)) return null;

      // Parse and group dates from metadata slots
      const groups: Record<string, { day: string; time: string; dates: Date[] }> = {};

      metadata.slots.forEach((slot: any) => {
        const [year, month, day] = slot.date.split("-").map(Number);
        const date = new Date(year, month - 1, day);

        const weekday = date.toLocaleDateString("en-US", {
          weekday: "long",
          timeZone: "America/New_York",
        });
        const timeRange = `${formatTime12h(slot.startTime)} - ${formatTime12h(slot.endTime)}`;
        const key = `${weekday}-${timeRange}`;

        if (!groups[key]) {
          groups[key] = { day: weekday, time: timeRange, dates: [] };
        }
        groups[key].dates.push(date);
      });

      const formattedGroups = Object.values(groups).map((group) => {
        group.dates.sort((a, b) => a.getTime() - b.getTime());
        const firstDate = group.dates[0];
        const lastDate = group.dates[group.dates.length - 1];

        const formatDateShort = (d: Date) =>
          d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" });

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

      return {
        duration: metadata.duration,
        totalHours: metadata.totalHours,
        sessionCount: metadata.slots.length,
        groups: formattedGroups,
        isOnCourse: metadata.isOnCourse,
        coachesCount: metadata.coachesCount,
      };
    } catch (e) {
      return null;
    }
  };

  if (isLoading) {
    return (
      <div className="min-h-screen bg-gray-100 flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-gray-600" />
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="min-h-[calc(100svh-5.5rem)] bg-gray-100 flex items-center">
        <div className="container mx-auto px-4 py-16">
          <div className="max-w-md mx-auto text-center">
            <div className="w-16 h-16 mx-auto bg-gradient-to-br from-green-600 to-green-800 rounded-2xl flex items-center justify-center mb-5 shadow-sm">
              <ShoppingCart className="w-8 h-8 text-white" />
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold text-gray-800 mb-2">
              Your Cart is Empty
            </h1>
            <p className="text-sm sm:text-base text-gray-600 mb-7">
              Looks like you haven&apos;t added any programs yet. Browse our
              programs to get started.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3">
              {adultBrowseHref ? (
                <Link href={adultBrowseHref}>
                  <Button
                    size="sm"
                    className="h-10 bg-orange-500 enabled:hover:bg-orange-600 text-white px-5 text-sm font-semibold cursor-pointer"
                  >
                    Browse Adult Programs
                  </Button>
                </Link>
              ) : null}
              {juniorBrowseHref ? (
                <Link href={juniorBrowseHref}>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-10 px-5 text-sm font-semibold cursor-pointer border-gray-300 bg-white text-gray-700 enabled:hover:bg-gray-50 enabled:hover:text-gray-900"
                  >
                    Browse Junior Programs
                  </Button>
                </Link>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <TooltipProvider delayDuration={300}>
      <div className="min-h-[calc(100svh-5.5rem)] bg-gray-100 flex flex-col">
        <div className="w-[92%] max-w-6xl mx-auto py-5 md:py-10 flex-1">
          <div className="max-w-6xl mx-auto">
            {/* Header */}
            <div className="flex items-center justify-between gap-2 mb-4 md:mb-8">
              <h1 className="text-[clamp(1.25rem,5vw,2.25rem)] font-bold text-gray-800 whitespace-nowrap">
                Shopping Cart
              </h1>
              <Button
                variant="ghost"
                size="sm"
                className="text-gray-500 enabled:hover:text-red-600 enabled:hover:bg-red-50 text-xs sm:text-sm cursor-pointer px-2 sm:px-3"
                onClick={() => clearCart()}
                type="button"
              >
                <Trash2 className="w-4 h-4 mr-1.5" />
                Clear Cart
              </Button>
            </div>

            {priceUpdates.length > 0 && (
              <div className="mb-6 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                <p className="font-semibold mb-1">Prices updated</p>
                <ul className="list-disc pl-5 space-y-0.5">
                  {priceUpdates.map((update, idx) => (
                    <li key={idx}>
                      {update.programName}: ${update.oldPrice} → $
                      {update.newPrice}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="grid lg:grid-cols-3 gap-8">
              {/* Cart items: one card, separators between programs */}
              <div className="lg:col-span-2">
                <Card className="overflow-hidden bg-white shadow-md">
                  {items.map((item, index) => {
                    const scheduleInfo = item.session
                      ? formatSessionSchedule(item.session.schedule)
                      : null;

                    const privateInfo =
                      PRIVATE_INSTRUCTION_IDS.includes(item.programId)
                        ? formatSlotMetadata(item.metadata)
                        : null;

                    const isSeries =
                      item.program?.schedulingType === "series" ||
                      SERIES_PROGRAM_IDS.includes(item.programId);

                    const seriesInfo = isSeries
                      ? formatSlotMetadata(item.metadata)
                      : null;

                    const showMiddle = privateInfo
                      ? privateInfo.isOnCourse ||
                        (privateInfo.coachesCount ?? 0) > 0
                      : false;

                    const isPrivate = PRIVATE_INSTRUCTION_IDS.includes(
                      item.programId,
                    );
                    const playerLimits = getCartItemOnCourseLimits(item);

                    const showFullSessionSchedule =
                      scheduleInfo && !seriesInfo && !privateInfo;

                    const programImage =
                      item.program?.imageUrl ||
                      PROGRAM_IMAGE_MAP[item.programId];

                    // Calculate availability
                    let maxQuantity = Infinity;
                    let isSoldOut = false;
                    let hasInsufficientQuantity = false;

                    if (isSeries) {
                      if (
                        typeof item.availability?.maxQuantity === "number"
                      ) {
                        maxQuantity = item.availability.maxQuantity;
                        isSoldOut = maxQuantity === 0;
                        hasInsufficientQuantity = item.quantity > maxQuantity;
                      }
                    } else if (item.session) {
                      const enrolled = item.session.enrolledCount ?? 0;
                      maxQuantity = Math.max(
                        0,
                        item.session.capacity - enrolled,
                      );
                      isSoldOut = maxQuantity === 0;
                      hasInsufficientQuantity = item.quantity > maxQuantity;
                    }

                    // Check for new availability property
                    if (item.availability && !item.availability.isAvailable) {
                      if (!hasInsufficientQuantity) {
                        isSoldOut = true;
                      }
                    }

                    const hasError =
                      validationErrors[item.id] ||
                      hasInsufficientQuantity ||
                      isSoldOut;

                    return (
                      <React.Fragment key={item.id}>
                        {index > 0 ? (
                          <Separator className="bg-border/80" />
                        ) : null}
                        <div
                          className={`p-4 sm:p-6 transition-colors ${
                            hasError
                              ? "bg-red-50/50 ring-2 ring-red-500 ring-inset"
                              : ""
                          }`}
                        >
                          <div className="flex flex-row gap-3 sm:gap-5">
                            {/* Program Image */}
                            <div className="relative h-16 w-16 sm:h-24 sm:w-24 shrink-0 overflow-hidden rounded-lg bg-gray-100">
                              {programImage ? (
                                <Image
                                  src={programImage}
                                  alt={item.program?.name || "Program"}
                                  fill
                                  className="object-cover"
                                  sizes="(max-width: 639px) 64px, 96px"
                                  priority
                                />
                              ) : (
                                <div className="absolute inset-0 bg-gradient-to-br from-green-600 to-green-800 flex items-center justify-center">
                                  <span className="text-white text-xl sm:text-2xl font-bold">
                                    {item.program?.type === "junior"
                                      ? "J"
                                      : "A"}
                                  </span>
                                </div>
                              )}
                            </div>

                            {/* Program Details */}
                            <div className="flex-1 min-w-0">
                              <div className="min-w-0">
                                <h3 className="font-bold text-gray-800 text-sm sm:text-base leading-snug">
                                  {item.program?.name || "Program"}
                                </h3>

                                {item.session && (
                                  <div className="mt-1 space-y-0.5 text-xs text-gray-600">
                                    <p className="font-medium text-gray-700 truncate">
                                      {item.session.name}
                                    </p>
                                    {showFullSessionSchedule &&
                                      scheduleInfo.sessionGroups.map(
                                        (group: any, idx: number) => (
                                          <p key={idx} className="leading-snug text-gray-500">
                                            <span className="text-gray-700">
                                              {group.dayLabel}, {group.timeRange}
                                            </span>
                                            {" · "}
                                            {group.dateRange}
                                            {group.count > 1 && ` (${group.count})`}
                                          </p>
                                        ),
                                      )}
                                  </div>
                                )}

                                {/* Series: selected session dates */}
                                {seriesInfo && (
                                  <div className="mt-1 space-y-0.5 text-xs text-gray-500">
                                    {seriesInfo.groups.map(
                                      (group: any, idx: number) => (
                                        <p key={idx} className="leading-snug">
                                          <span className="text-gray-700">
                                            {group.dayLabel}, {group.timeRange}
                                          </span>
                                          {" · "}
                                          {group.dateRange}
                                          {group.count > 1 && ` (${group.count})`}
                                        </p>
                                      ),
                                    )}
                                  </div>
                                )}

                                {/* Private instruction (adult + junior): compact schedule UI */}
                                {privateInfo && (
                                  <div className="mt-1 space-y-0.5 text-xs text-gray-500">
                                    <p className="font-medium text-gray-700">
                                      {showMiddle ? (
                                        <>
                                          {privateInfo.isOnCourse
                                            ? "On-Course"
                                            : privateInfo.coachesCount === 1
                                              ? "1 Coach"
                                              : `${privateInfo.coachesCount} Coaches`}
                                          {privateInfo.isOnCourse &&
                                          (privateInfo.coachesCount ?? 0) > 0
                                            ? ` (${privateInfo.coachesCount} ${privateInfo.coachesCount === 1 ? "Coach" : "Coaches"})`
                                            : ""}
                                          {" · "}
                                        </>
                                      ) : null}
                                      <span className="text-green-700">
                                        {Number(
                                          privateInfo.totalHours ||
                                            privateInfo.sessionCount,
                                        ) === 1
                                          ? "1 hr"
                                          : `${privateInfo.totalHours || privateInfo.sessionCount} hrs`}
                                      </span>
                                    </p>
                                    {privateInfo.groups.map(
                                      (group: any, idx: number) => (
                                        <p key={idx} className="leading-snug">
                                          <span className="text-gray-700">
                                            {group.dayLabel}, {group.timeRange}
                                          </span>
                                          {" · "}
                                          {group.dateRange}
                                          {group.count > 1 && ` (${group.count})`}
                                        </p>
                                      ),
                                    )}
                                  </div>
                                )}
                              </div>

                              <div className="flex flex-row items-end justify-between w-full mt-2.5 pt-2.5 sm:mt-3.5 sm:pt-3 border-t border-gray-100 gap-2">
                                {/* Quantity Controls */}
                                <div className="flex items-center gap-2 sm:gap-2.5">
                                  {(() => {
                                    const minQuantity = isPrivate
                                      ? playerLimits.min
                                      : 1;
                                    const isAtMinimum =
                                      item.quantity <= minQuantity;

                                    return isAtMinimum ? (
                                      <Tooltip>
                                        <TooltipTrigger asChild>
                                          <span
                                            tabIndex={0}
                                            className="inline-flex cursor-not-allowed"
                                          >
                                            <button
                                              disabled
                                              className="w-8 h-8 sm:w-9 sm:h-9 rounded-full border flex items-center justify-center transition-colors shrink-0 border-gray-200 text-gray-300 pointer-events-none"
                                              aria-label="Decrease quantity"
                                            >
                                              <Minus size={14} />
                                            </button>
                                          </span>
                                        </TooltipTrigger>
                                        <TooltipContent side="bottom">
                                          <p>
                                            {isPrivate
                                              ? `Minimum ${minQuantity} player${minQuantity !== 1 ? "s" : ""} for this package`
                                              : "Minimum 1 player for this package"}
                                          </p>
                                        </TooltipContent>
                                      </Tooltip>
                                    ) : (
                                      <button
                                        onClick={() =>
                                          updateQuantity(
                                            item.id,
                                            item.quantity - 1,
                                          )
                                        }
                                        className="w-8 h-8 sm:w-9 sm:h-9 rounded-full border flex items-center justify-center transition-colors shrink-0 border-gray-300 enabled:hover:bg-gray-100 cursor-pointer"
                                        aria-label="Decrease quantity"
                                      >
                                        <Minus size={14} />
                                      </button>
                                    );
                                  })()}
                                  <div className="flex flex-col items-center justify-center min-w-[2.75rem]">
                                    <span className="font-bold text-sm sm:text-base leading-tight">
                                      {item.quantity}
                                    </span>
                                    <span className="text-[11px] text-gray-500 leading-none selection:bg-transparent">
                                      Player{item.quantity !== 1 ? "s" : ""}
                                    </span>
                                  </div>
                                  {(() => {
                                    let isDisabled = false;
                                    if (isSeries) {
                                      if (
                                        typeof item.availability?.maxQuantity ===
                                        "number"
                                      ) {
                                        isDisabled =
                                          item.quantity >=
                                          item.availability.maxQuantity;
                                      }
                                    } else if (item.session) {
                                      const enrolled =
                                        item.session.enrolledCount ?? 0;
                                      const maxAvailable =
                                        item.session.capacity - enrolled;
                                      isDisabled =
                                        item.quantity >= maxAvailable;
                                    }
                                    if (
                                      playerLimits.isOnCourse &&
                                      item.quantity >= playerLimits.max
                                    ) {
                                      isDisabled = true;
                                    }

                                    if (isDisabled) {
                                      return (
                                        <Tooltip>
                                          <TooltipTrigger asChild>
                                            <span
                                              tabIndex={0}
                                              className="inline-flex cursor-not-allowed"
                                            >
                                              <button
                                                disabled
                                                className="w-8 h-8 sm:w-9 sm:h-9 rounded-full border flex items-center justify-center transition-colors shrink-0 border-gray-200 text-gray-300 pointer-events-none"
                                                aria-label="Increase quantity"
                                              >
                                                <Plus size={14} />
                                              </button>
                                            </span>
                                          </TooltipTrigger>
                                          <TooltipContent side="bottom">
                                            <p>Session capacity reached</p>
                                          </TooltipContent>
                                        </Tooltip>
                                      );
                                    }

                                    return (
                                      <button
                                        onClick={() => {
                                          if (isSeries) {
                                            if (
                                              typeof item.availability
                                                ?.maxQuantity === "number" &&
                                              item.quantity + 1 >
                                                item.availability.maxQuantity
                                            ) {
                                              return;
                                            }
                                          } else if (item.session) {
                                            const enrolled =
                                              item.session.enrolledCount ?? 0;
                                            const maxAvailable =
                                              item.session.capacity - enrolled;
                                            if (
                                              item.quantity + 1 >
                                              maxAvailable
                                            )
                                              return;
                                          }
                                          if (
                                            playerLimits.isOnCourse &&
                                            item.quantity + 1 > playerLimits.max
                                          )
                                            return;
                                          updateQuantity(
                                            item.id,
                                            item.quantity + 1,
                                          );
                                        }}
                                        className="w-8 h-8 sm:w-9 sm:h-9 rounded-full border flex items-center justify-center transition-colors shrink-0 border-gray-300 enabled:hover:bg-gray-100 cursor-pointer"
                                        aria-label="Increase quantity"
                                      >
                                        <Plus size={14} />
                                      </button>
                                    );
                                  })()}
                                </div>

                                {/* Price + Remove */}
                                <div className="flex flex-col items-end shrink-0 justify-center">
                                  <p className="text-base sm:text-lg font-bold text-green-700 leading-tight tabular-nums">
                                    ${formatPrice(cartItemLineTotal(item))}
                                  </p>
                                  <div className="flex items-center gap-2 mt-0.5">
                                    {!playerLimits.isOnCourse && item.quantity > 1 && (
                                      <span className="text-[11px] text-gray-500">
                                        ${item.priceAtAdd} ea
                                      </span>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => removeItem(item.id)}
                                      className="text-xs text-gray-500 underline underline-offset-2 hover:text-red-600 transition-colors cursor-pointer"
                                    >
                                      Remove
                                    </button>
                                  </div>
                                </div>
                              </div>
                            </div>
                          </div>
                          {(validationErrors[item.id] ||
                            hasInsufficientQuantity ||
                            isSoldOut) && (
                            <div className="mt-3 p-3 bg-red-50 border border-red-200 rounded-md flex items-start gap-2.5 text-red-700 animate-in fade-in slide-in-from-top-2">
                              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                              <div>
                                <p className="font-bold text-xs sm:text-sm">
                                  Item Unavailable
                                </p>
                                <p className="text-xs sm:text-sm mt-0.5">
                                  {item.availability?.error ||
                                    validationErrors[item.id] ||
                                    (isSoldOut
                                      ? "This item is sold out or unavailable."
                                      : `Only ${maxQuantity} spot${maxQuantity === 1 ? "" : "s"} available.`)}
                                </p>
                              </div>
                            </div>
                          )}
                        </div>
                      </React.Fragment>
                    );
                  })}
                </Card>

                {/* Mobile: current season academy location underneath cart */}
                <div className="mt-4 lg:hidden">
                  <CartLocationCard location={currentLocation} />
                </div>
              </div>

              {/* Order summary — desktop sidebar */}
              <div className="hidden lg:block lg:col-span-1">
                <div className="sticky top-8 space-y-4">
                  <Card className="p-8 bg-white shadow-md">
                  <h2 className="text-2xl font-bold text-gray-800 mb-6">
                    Order Summary
                  </h2>

                  <div className="space-y-4 mb-8">
                    <DiscountSection />
                    
                    <div className="space-y-2 pt-2">
                      <div className="flex justify-between text-sm text-gray-600">
                        <span>Subtotal</span>
                        <span>${formatPrice(total)}</span>
                      </div>
                      {appliedDiscount?.type === "promo" && discountAmount > 0 && (
                        <div className="flex justify-between text-sm text-green-600">
                          <span>Promo ({appliedDiscount.code})</span>
                          <span className="font-medium">
                            -${formatPrice(discountAmount)}
                          </span>
                        </div>
                      )}
                      {taxAmount > 0 && (
                        <div className="flex justify-between text-sm text-gray-600">
                          <span>Taxes &amp; Fees</span>
                          <span>${formatPrice(taxAmount)}</span>
                        </div>
                      )}
                      {appliedDiscount?.type === "gift_card" &&
                        discountAmount > 0 && (
                          <div className="flex justify-between text-sm text-green-600">
                            <span>
                              Gift Card ({appliedDiscount.code.slice(0, 4)}...)
                            </span>
                            <span className="font-medium">
                              -${formatPrice(discountAmount)}
                            </span>
                          </div>
                        )}
                      <div className="border-t border-gray-200 pt-3">
                        <div className="flex justify-between text-2xl font-bold text-gray-800">
                          <span>Total</span>
                          <span className="text-green-700">
                            ${formatPrice(finalTotal)}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>

                  <Button
                    onClick={handleProceedToCheckout}
                    disabled={isValidating}
                    className="w-full bg-orange-500 enabled:hover:bg-orange-600 text-white py-4 text-lg font-semibold cursor-pointer transition-colors disabled:bg-gray-300 disabled:text-gray-500 disabled:opacity-100 disabled:cursor-not-allowed"
                  >
                    Proceed to Checkout
                    <ArrowRight className="ml-2 w-5 h-5" />
                  </Button>

                    <p className="text-sm text-gray-500 text-center mt-6">
                      You&apos;ll complete registration forms for each program at
                      checkout
                    </p>
                  </Card>

                  {/* Desktop: current season academy location underneath order summary */}
                  <CartLocationCard location={currentLocation} />
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Order summary — mobile: sticky bar with visible promo link + expandable price breakdown */}
        <div
          className="sticky bottom-0 z-40 mt-4 border-t border-gray-200 bg-white shadow-[0_-6px_20px_rgba(0,0,0,0.07)] lg:hidden"
          style={{
            paddingBottom: "env(safe-area-inset-bottom, 0px)",
          }}
        >
          <div className="border-b border-gray-100 bg-gray-50/70">
            <div className="mx-auto w-[92%] max-w-6xl py-2">
              <DiscountSection />
            </div>
          </div>

          <AnimatePresence initial={false}>
            {mobileSummaryOpen && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: "auto", opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.2, ease: "easeOut" }}
                className="overflow-hidden border-b border-gray-100 bg-white"
              >
                <div className="mx-auto w-[92%] max-w-6xl py-2.5 space-y-1.5">
                  <div className="flex justify-between text-xs text-gray-600">
                    <span>Subtotal</span>
                    <span className="tabular-nums">${formatPrice(total)}</span>
                  </div>
                  {appliedDiscount?.type === "promo" && discountAmount > 0 && (
                    <div className="flex justify-between text-xs text-green-600">
                      <span>Promo ({appliedDiscount.code})</span>
                      <span className="font-medium tabular-nums">
                        -${formatPrice(discountAmount)}
                      </span>
                    </div>
                  )}
                  {taxAmount > 0 && (
                    <div className="flex justify-between text-xs text-gray-600">
                      <span>Taxes &amp; Fees</span>
                      <span className="tabular-nums">
                        ${formatPrice(taxAmount)}
                      </span>
                    </div>
                  )}
                  {appliedDiscount?.type === "gift_card" &&
                    discountAmount > 0 && (
                      <div className="flex justify-between text-xs text-green-600">
                        <span>
                          Gift Card ({appliedDiscount.code.slice(0, 4)}...)
                        </span>
                        <span className="font-medium tabular-nums">
                          -${formatPrice(discountAmount)}
                        </span>
                      </div>
                    )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          <div className="mx-auto w-[92%] max-w-6xl py-2.5">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileSummaryOpen((prev) => !prev)}
                aria-expanded={mobileSummaryOpen}
                className="flex items-center gap-1.5 rounded-lg px-1.5 py-1 -ml-1.5 text-left transition-colors active:bg-gray-100 cursor-pointer shrink-0"
              >
                <div className="min-w-0">
                  <span className="flex items-center gap-1 text-[11px] font-medium text-gray-500 leading-none">
                    Total
                    <ChevronUp
                      className={`h-3.5 w-3.5 text-gray-400 transition-transform duration-200 ${
                        mobileSummaryOpen ? "rotate-180" : ""
                      }`}
                    />
                  </span>
                  <p className="text-lg font-bold text-green-700 tabular-nums leading-tight mt-0.5">
                    ${formatPrice(finalTotal)}
                  </p>
                </div>
              </button>
              <Button
                onClick={handleProceedToCheckout}
                disabled={isValidating}
                className="h-11 flex-1 bg-orange-500 enabled:hover:bg-orange-600 text-white py-2.5 px-4 text-base font-semibold cursor-pointer shadow-md enabled:hover:shadow-lg transition-colors disabled:bg-gray-300 disabled:text-gray-500 disabled:opacity-100 disabled:shadow-none disabled:cursor-not-allowed"
              >
                Checkout
                <ArrowRight className="ml-2 w-5 h-5 shrink-0" />
              </Button>
            </div>
          </div>
        </div>
      </div>
    </TooltipProvider>
  );
}
