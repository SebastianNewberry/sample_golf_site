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
  ChevronUp,
  ChevronDown,
  MapPin,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import {
  getCurrentAcademyLocation,
  type AcademyLocationInfo,
} from "@/lib/academy-location";

function EmbeddedLocationMap({
  title,
  src,
  heightClass = "h-40",
}: {
  title: string;
  src: string;
  heightClass?: string;
}) {
  const containerRef = React.useRef<HTMLDivElement>(null);
  const [size, setSize] = React.useState<{ width: number; height: number } | null>(
    null,
  );
  const lastCommittedSizeRef = React.useRef<{
    width: number;
    height: number;
  } | null>(null);
  const [reloadKey, setReloadKey] = React.useState(0);

  React.useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") {
      setSize({ width: 320, height: 160 });
      return;
    }

    let timer: ReturnType<typeof setTimeout> | null = null;

    const commit = (w: number, h: number) => {
      if (w < 40 || h < 40) return;
      const prev = lastCommittedSizeRef.current;
      if (!prev) {
        lastCommittedSizeRef.current = { width: w, height: h };
        setSize({ width: w, height: h });
        return;
      }
      // If viewport/container resized noticeably (e.g. opening/closing DevTools or
      // crossing the mobile/desktop breakpoint), remount the Google Maps embed so
      // it re-measures its canvas instead of shrinking into the top-left corner.
      if (Math.abs(w - prev.width) >= 24 || Math.abs(h - prev.height) >= 24) {
        lastCommittedSizeRef.current = { width: w, height: h };
        setSize({ width: w, height: h });
        setReloadKey((k) => k + 1);
      }
    };

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const w = Math.round(entry.contentRect.width);
      const h = Math.round(entry.contentRect.height);
      if (timer) clearTimeout(timer);
      if (w < 40 || h < 40) return;
      // Wait briefly so animations (e.g. mobile expand) or DevTools drag finish
      // before Google Maps measures the iframe dimensions.
      timer = setTimeout(() => commit(w, h), 220);
    });

    observer.observe(el);
    return () => {
      observer.disconnect();
      if (timer) clearTimeout(timer);
    };
  }, []);

  return (
    <div
      ref={containerRef}
      className={`relative ${heightClass} w-full overflow-hidden bg-gray-100`}
    >
      {size && (
        <iframe
          key={`${src}-${reloadKey}`}
          title={title}
          src={src}
          width="100%"
          height="100%"
          style={{ border: 0 }}
          allowFullScreen
          referrerPolicy="no-referrer-when-downgrade"
          className="absolute inset-0 block h-full w-full border-0"
        />
      )}
    </div>
  );
}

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
      <EmbeddedLocationMap
        title={`${location.name} map`}
        src={location.embedMapUrl}
        heightClass="h-36 sm:h-40"
      />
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
import {
  parseSchedule,
  formatTime12h,
  parseLocalDate,
} from "@/lib/session-schedule";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { formatGiftCardCode, formatPrice } from "@/lib/utils";
import { useProgramVisibility } from "@/app/components/ProgramVisibilityContext";
import {
  cartItemLineTotal,
  getCartItemOnCourseLimits,
} from "@/lib/pricing-options";
import {
  resolveProgramImage,
  shouldContainProgramImage,
} from "@/lib/program-images";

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
    taxInclusive,
    finalTotal,
    appliedPromo,
    appliedGiftCards,
    giftCardAllocations,
    promoDiscountAmount,
    isLoading,
    isMutating,
    removeItem,
    updateQuantity,
    clearCart,
    refreshCart,
    syncDiscounts,
    cartPricingUpdatedNotice,
    notifyCartPricingUpdated,
    clearCartPricingUpdatedNotice,
  } = useCart();
  const { firstActiveHref } = useProgramVisibility();
  const adultBrowseHref = firstActiveHref("adult");
  const juniorBrowseHref = firstActiveHref("junior");
  const router = useRouter();
  const searchParams = useSearchParams();
  const [validationErrors, setValidationErrors] = React.useState<
    Record<string, string>
  >({});
  const [quantityErrors, setQuantityErrors] = React.useState<
    Record<string, string>
  >({});
  const [generalValidationError, setGeneralValidationError] = React.useState<
    string | null
  >(null);
  const [isValidating, setIsValidating] = React.useState(false);
  const [isProceedingToCheckout, setIsProceedingToCheckout] =
    React.useState(false);
  const [mobileSummaryOpen, setMobileSummaryOpen] = React.useState(false);
  const [mobileMapOpen, setMobileMapOpen] = React.useState(false);
  const currentLocation = React.useMemo(() => getCurrentAcademyLocation(), []);

  const itemsRef = React.useRef(items);
  itemsRef.current = items;
  const isMutatingRef = React.useRef(isMutating);
  isMutatingRef.current = isMutating;
  const validateSeqRef = React.useRef(0);

  const validateCart = React.useCallback(async () => {
    const currentItems = itemsRef.current;
    if (currentItems.length === 0) return { valid: true, hadPriceUpdates: false };
    const seq = ++validateSeqRef.current;
    setIsValidating(true);
    setValidationErrors({});
    setGeneralValidationError(null);
    try {
      const result = await validateCartAvailability(currentItems);
      if (seq !== validateSeqRef.current) {
        return { valid: false, hadPriceUpdates: false, stale: true };
      }
      const hadPriceUpdates = Boolean(result.priceUpdates?.length);
      if (hadPriceUpdates || !result.valid) {
        await refreshCart({ force: true });
      }
      if (seq !== validateSeqRef.current) {
        return { valid: false, hadPriceUpdates: false, stale: true };
      }
      if (!result.valid) {
        if (result.errors && Object.keys(result.errors).length > 0) {
          setValidationErrors(result.errors);
        } else if (result.error) {
          setGeneralValidationError(result.error);
        }
        window.scrollTo({ top: 0, behavior: "smooth" });
      } else if (hadPriceUpdates) {
        notifyCartPricingUpdated();
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
      return { valid: result.valid, hadPriceUpdates };
    } catch (error) {
      if (seq !== validateSeqRef.current) {
        return { valid: false, hadPriceUpdates: false, stale: true };
      }
      console.error("Validation error:", error);
      setGeneralValidationError(
        "Unable to verify cart availability right now. Please try again.",
      );
      return { valid: false, hadPriceUpdates: false };
    } finally {
      if (seq === validateSeqRef.current) {
        setIsValidating(false);
      }
    }
  }, [refreshCart, notifyCartPricingUpdated]);

  // Block checkout while any item in the cart is flagged unavailable (either via validateCart or live refreshCart)
  const hasBlockingItemErrors = items.some(
    (i) => Boolean(validationErrors[i.id]) || i.availability?.isAvailable === false,
  );
  const waivedAmount = finalTotal > 0 && finalTotal < 0.5 ? finalTotal : 0;
  const displayFinalTotal = waivedAmount > 0 ? 0 : finalTotal;

  const shouldValidateParam = searchParams.get("validate") === "true";
  const itemsSignature = React.useMemo(
    () =>
      items
        .map((i) => `${i.id}:${i.quantity}:${cartItemLineTotal(i).toFixed(2)}`)
        .join("|"),
    [items],
  );
  const itemsSignatureRef = React.useRef(itemsSignature);
  itemsSignatureRef.current = itemsSignature;
  const discountsSignature = React.useMemo(
    () =>
      JSON.stringify({
        promo: appliedPromo
          ? `${appliedPromo.discountId}:${appliedPromo.discountType}:${appliedPromo.discountValue}`
          : null,
        giftCards: appliedGiftCards.map(
          (g) => `${g.discountId}:${g.discountValue}`,
        ),
      }),
    [appliedPromo, appliedGiftCards],
  );
  const discountsSignatureRef = React.useRef(discountsSignature);
  discountsSignatureRef.current = discountsSignature;

  // Sync live prices, availability, promo codes, and gift cards when navigating
  // client-side to /cart (just like CheckoutClient does on mount).
  const refreshCartOnMountRef = React.useRef(refreshCart);
  refreshCartOnMountRef.current = refreshCart;
  useEffect(() => {
    void refreshCartOnMountRef.current();
  }, []);

  useEffect(() => {
    if (items.length === 0) {
      setValidationErrors({});
      setQuantityErrors({});
      setGeneralValidationError(null);
      return;
    }
    // Wait until any optimistic remove/update server write settles in Postgres
    // so validateCartAvailability never validates a not-yet-deleted row!
    if (!isMutating) {
      validateCart();
    }
  }, [itemsSignature, items.length, shouldValidateParam, isMutating, validateCart]);

  // Reset redirect lock if browser restores this page from bfcache (Back button)
  useEffect(() => {
    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        setIsProceedingToCheckout(false);
      }
    };
    window.addEventListener("pageshow", handlePageShow);
    return () => window.removeEventListener("pageshow", handlePageShow);
  }, []);

  const handleProceedToCheckout = async () => {
    if (isProceedingToCheckout || isValidating || isMutating) return;
    setQuantityErrors({});
    setGeneralValidationError(null);
    clearCartPricingUpdatedNotice();
    setIsProceedingToCheckout(true);
    const prevItemsSignature = itemsSignature;
    const prevDiscountsSignature = discountsSignatureRef.current;
    try {
      // Refresh first so any cross-tab item, quantity, price, or discount changes
      // settle cleanly before validateCart() runs (avoiding mid-flight stale aborts).
      const refreshResult = await refreshCart({ force: true });
      if (itemsRef.current.length === 0 || isMutatingRef.current) {
        setIsProceedingToCheckout(false);
        return;
      }
      if (refreshResult.itemsSignature === undefined) {
        setGeneralValidationError(
          "Unable to verify cart availability right now. Please try again.",
        );
        window.scrollTo({ top: 0, behavior: "smooth" });
        setIsProceedingToCheckout(false);
        return;
      }
      const cartChangedInAnotherTab =
        refreshResult.itemsSignature !== prevItemsSignature;
      const discountsChangedDuringRefresh =
        discountsSignatureRef.current !== prevDiscountsSignature;
      if (
        refreshResult.hadPriceUpdates ||
        refreshResult.discountsChanged ||
        discountsChangedDuringRefresh ||
        cartChangedInAnotherTab
      ) {
        notifyCartPricingUpdated();
        window.scrollTo({ top: 0, behavior: "smooth" });
        setIsProceedingToCheckout(false);
        return;
      }

      const validationResult = await validateCart();
      if (
        itemsRef.current.length === 0 ||
        isMutatingRef.current ||
        ("stale" in validationResult && validationResult.stale)
      ) {
        setIsProceedingToCheckout(false);
        return;
      }
      if (
        validationResult.valid &&
        (validationResult.hadPriceUpdates ||
          itemsSignatureRef.current !== prevItemsSignature ||
          discountsSignatureRef.current !== prevDiscountsSignature)
      ) {
        // Show the red pricing-updated banner and stay on /cart so the customer
        // reviews the newly synced total before clicking Proceed to Checkout again.
        notifyCartPricingUpdated();
        window.scrollTo({ top: 0, behavior: "smooth" });
        setIsProceedingToCheckout(false);
        return;
      }
      if (validationResult.valid) {
        router.push("/checkout");
        return;
      }
      setIsProceedingToCheckout(false);
    } catch {
      setIsProceedingToCheckout(false);
    }
  };

  // Group dates by weekday + time and split non-consecutive weeks into separate runs
  // (using integer UTC day numbers so DST transitions never break 7-day diffs).
  const groupConsecutiveWeeklySlots = (
    entries: Array<{ date: string; startTime: string; endTime: string }>,
  ) => {
    const groups: Record<
      string,
      { day: string; time: string; items: Array<{ date: Date; dayNum: number }> }
    > = {};

    for (const s of entries) {
      const d = parseLocalDate(s.date);
      const dayNum = Math.floor(
        Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) /
          86_400_000,
      );
      const weekday = d.toLocaleDateString("en-US", {
        weekday: "long",
        timeZone: "America/New_York",
      });
      const timeRange = `${formatTime12h(s.startTime)} - ${formatTime12h(s.endTime)}`;
      const key = `${weekday}-${timeRange}`;

      if (!groups[key]) {
        groups[key] = { day: weekday, time: timeRange, items: [] };
      }
      groups[key].items.push({ date: d, dayNum });
    }

    const formatDateShort = (d: Date) =>
      d.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        timeZone: "America/New_York",
      });

    const formattedRuns: Array<{
      dayLabel: string;
      timeRange: string;
      dateRange: string;
      count: number;
      firstTime: number;
    }> = [];

    for (const group of Object.values(groups)) {
      group.items.sort((a, b) => a.dayNum - b.dayNum);
      const runs: Array<Array<{ date: Date; dayNum: number }>> = [];
      for (const item of group.items) {
        const lastRun = runs[runs.length - 1];
        if (!lastRun) {
          runs.push([item]);
          continue;
        }
        const prev = lastRun[lastRun.length - 1];
        if (item.dayNum === prev.dayNum) {
          continue;
        }
        if (item.dayNum - prev.dayNum === 7) {
          lastRun.push(item);
        } else {
          runs.push([item]);
        }
      }

      for (const run of runs) {
        const firstDate = run[0].date;
        const lastDate = run[run.length - 1].date;
        formattedRuns.push({
          dayLabel: run.length > 1 ? `${group.day}s` : group.day,
          timeRange: group.time,
          dateRange:
            run.length > 1
              ? `${formatDateShort(firstDate)} - ${formatDateShort(lastDate)}`
              : formatDateShort(firstDate),
          count: run.length,
          firstTime: firstDate.getTime(),
        });
      }
    }

    formattedRuns.sort((a, b) => a.firstTime - b.firstTime);
    return formattedRuns.map(({ firstTime: _ft, ...rest }) => rest);
  };

  // Helper function to format session dates for display using Eastern Time
  const formatSessionSchedule = (scheduleJson: unknown) => {
    const schedule = parseSchedule(scheduleJson);
    if (!schedule || schedule.length === 0) {
      return null;
    }

    return {
      sessionCount: schedule.length,
      sessionGroups: groupConsecutiveWeeklySlots(schedule),
    };
  };

  // Helper to format slot metadata (private instruction + series)
  const formatSlotMetadata = (metadataJson: string | null) => {
    if (!metadataJson) return null;
    try {
      const metadata = JSON.parse(metadataJson);
      if (!metadata.slots || !Array.isArray(metadata.slots)) return null;

      return {
        duration: metadata.duration,
        totalHours: metadata.totalHours,
        sessionCount: metadata.slots.length,
        groups: groupConsecutiveWeeklySlots(metadata.slots),
        isOnCourse: metadata.isOnCourse,
        coachesCount: metadata.coachesCount,
      };
    } catch {
      return null;
    }
  };

  if (isLoading) {
    return <div className="min-h-[calc(100svh-5.5rem)] bg-gray-100" />;
  }

  if (items.length === 0) {
    return (
      <div className="min-h-[calc(100svh-5.5rem)] bg-gray-100 flex items-center">
        <div className="container mx-auto px-4 py-16">
          <div className="max-w-lg mx-auto text-center">
            <ShoppingCart
              className="w-14 h-14 sm:w-16 sm:h-16 mx-auto text-gray-900 mb-5"
              strokeWidth={1.6}
            />
            <h1 className="text-3xl sm:text-4xl font-bold text-gray-800 mb-3">
              Your Cart is Empty
            </h1>
            <p className="text-base sm:text-lg text-gray-600 mb-8">
              Looks like you haven&apos;t added any programs yet. Browse our
              programs to get started.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3">
              {adultBrowseHref ? (
                <Button
                  asChild
                  size="sm"
                  className="h-10 rounded-lg bg-orange-500 hover:bg-orange-600 text-white px-5 text-sm font-semibold shadow-sm cursor-pointer"
                >
                  <Link href={adultBrowseHref}>Browse Adult Programs</Link>
                </Button>
              ) : null}
              {juniorBrowseHref ? (
                <Button
                  asChild
                  variant="outline"
                  size="sm"
                  className="h-10 rounded-lg px-5 text-sm font-semibold cursor-pointer border border-gray-300 bg-white text-gray-700 shadow-sm hover:bg-gray-50 hover:text-gray-900"
                >
                  <Link href={juniorBrowseHref}>Browse Junior Programs</Link>
                </Button>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <TooltipProvider delayDuration={300}>
      <div className="min-h-[calc(100svh-5.5rem)] w-full overflow-x-clip bg-gray-100 flex flex-col">
        <div className="w-full px-4 sm:w-[92%] sm:px-0 max-w-6xl mx-auto py-5 md:py-10 flex-1">
          <div className="max-w-6xl mx-auto">
            {/* Header */}
            <div className="flex items-center justify-between gap-2 mb-4 md:mb-8">
              <h1 className="text-[clamp(1.25rem,5vw,2.25rem)] font-bold text-gray-800 whitespace-nowrap">
                Shopping Cart
              </h1>
              <Button
                variant="ghost"
                size="sm"
                disabled={isProceedingToCheckout || isMutating}
                className="text-gray-500 enabled:hover:text-red-600 enabled:hover:bg-red-50 text-xs sm:text-sm cursor-pointer px-2 sm:px-3"
                onClick={() => {
                  validateSeqRef.current += 1;
                  setIsValidating(false);
                  clearCart();
                }}
                type="button"
              >
                <Trash2 className="w-4 h-4 mr-1.5" />
                Clear Cart
              </Button>
            </div>

            {(generalValidationError || cartPricingUpdatedNotice) && (
              <div className="mb-6 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <p>
                  {generalValidationError ||
                    "Your cart pricing or applied discounts were updated. Please review your order before proceeding to checkout."}
                </p>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
              {/* Cart items: one card, separators between programs */}
              <div className="lg:col-span-2 min-w-0">
                <Card className="overflow-hidden bg-white shadow-md">
                  {items.map((item, index) => {
                    const scheduleInfo = item.session
                      ? formatSessionSchedule(item.session.schedule)
                      : null;

                    const isPrivate =
                      item.program?.schedulingType === "appointment" ||
                      PRIVATE_INSTRUCTION_IDS.includes(item.programId);

                    const privateInfo = isPrivate
                      ? formatSlotMetadata(item.metadata)
                      : null;

                    const isSeries =
                      item.program
                        ? item.program.schedulingType === "series"
                        : SERIES_PROGRAM_IDS.includes(item.programId);

                    const seriesInfo = isSeries
                      ? formatSlotMetadata(item.metadata)
                      : null;

                    const showMiddle = privateInfo
                      ? privateInfo.isOnCourse ||
                        (privateInfo.coachesCount ?? 0) > 0
                      : false;

                    const playerLimits = getCartItemOnCourseLimits(item);

                    const showFullSessionSchedule =
                      scheduleInfo && !seriesInfo && !privateInfo;

                    const programImage = resolveProgramImage(
                      item.program?.imageUrl,
                      item.programId,
                    );
                    const isContainImage = shouldContainProgramImage(
                      item.program?.imageUrl,
                      item.programId,
                    );

                    // Calculate availability
                    let maxQuantity = Infinity;
                    let isSoldOut = false;
                    let hasInsufficientQuantity = false;

                    if (typeof item.availability?.maxQuantity === "number") {
                      maxQuantity = item.availability.maxQuantity;
                      isSoldOut = maxQuantity === 0;
                      hasInsufficientQuantity = item.quantity > maxQuantity;
                    } else if (item.session && !isSeries) {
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
                              ? `bg-red-50/50 ring-2 ring-red-500 ring-inset ${
                                  index === 0 ? "rounded-t-xl" : ""
                                } ${
                                  index === items.length - 1
                                    ? "rounded-b-xl"
                                    : ""
                                }`
                              : ""
                          }`}
                        >
                          <div className="flex flex-col items-center text-center sm:flex-row sm:items-start sm:text-left gap-3 sm:gap-5">
                            {/* Program Image */}
                            <div
                              className={`relative h-20 w-20 sm:h-24 sm:w-24 shrink-0 overflow-hidden rounded-lg ${
                                isContainImage
                                  ? "bg-white border border-gray-100"
                                  : "bg-gray-100"
                              }`}
                            >
                              {programImage ? (
                                <Image
                                  src={programImage}
                                  alt={item.program?.name || "Program"}
                                  fill
                                  quality={95}
                                  unoptimized={
                                    typeof programImage === "string"
                                      ? programImage.toLowerCase().endsWith(".gif")
                                      : programImage.src.toLowerCase().endsWith(".gif")
                                  }
                                  className={
                                    isContainImage
                                      ? "object-contain p-1"
                                      : "object-cover"
                                  }
                                  sizes="640px"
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
                            <div className="w-full sm:flex-1 min-w-0">
                              <div className="min-w-0">
                                <h3 className="font-bold text-gray-800 text-base leading-snug">
                                  {item.program?.name || "Program"}
                                </h3>

                                {item.session && (
                                  <div className="mt-1 space-y-0.5 text-xs text-gray-600">
                                    <p className="font-medium text-gray-700 break-words">
                                      {item.session.name}
                                    </p>
                                    {showFullSessionSchedule &&
                                      scheduleInfo.sessionGroups.map(
                                        (group, idx) => (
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
                                      (group, idx) => (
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
                                      (group, idx) => (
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

                              <div className="flex flex-row items-center sm:items-end justify-between w-full mt-3 pt-3 sm:mt-3.5 sm:pt-3 border-t border-gray-100 gap-2 select-none text-left">
                                {/* Quantity Controls */}
                                <div
                                  className="flex items-center gap-2 sm:gap-2.5"
                                  onMouseDown={(e) => {
                                    if (e.detail > 1) e.preventDefault();
                                  }}
                                >
                                  {(() => {
                                    const minQuantity = isPrivate
                                      ? playerLimits.min
                                      : 1;
                                    const isAtMinimum =
                                      item.quantity <= minQuantity;

                                    return isAtMinimum ? (
                                      minQuantity > 1 ? (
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
                                              {`Minimum ${minQuantity} golfers for this package`}
                                            </p>
                                          </TooltipContent>
                                        </Tooltip>
                                      ) : (
                                        <span className="inline-flex cursor-not-allowed">
                                          <button
                                            disabled
                                            className="w-8 h-8 sm:w-9 sm:h-9 rounded-full border flex items-center justify-center transition-colors shrink-0 border-gray-200 text-gray-300 pointer-events-none"
                                            aria-label="Decrease quantity"
                                          >
                                            <Minus size={14} />
                                          </button>
                                        </span>
                                      )
                                    ) : (
                                      <button
                                        type="button"
                                        disabled={isProceedingToCheckout}
                                        onClick={async () => {
                                          if (isProceedingToCheckout) return;
                                          validateSeqRef.current += 1;
                                          setIsValidating(false);
                                          setValidationErrors((prev) => {
                                            if (!prev[item.id]) return prev;
                                            const next = { ...prev };
                                            delete next[item.id];
                                            return next;
                                          });
                                          setQuantityErrors((prev) => {
                                            if (!prev[item.id]) return prev;
                                            const next = { ...prev };
                                            delete next[item.id];
                                            return next;
                                          });
                                          setGeneralValidationError(null);
                                          const res = await updateQuantity(
                                            item.id,
                                            item.quantity - 1,
                                          );
                                          if (!res.success && res.error) {
                                            setQuantityErrors((prev) => ({
                                              ...prev,
                                              [item.id]: res.error!,
                                            }));
                                          }
                                        }}
                                        className="w-8 h-8 sm:w-9 sm:h-9 rounded-full border flex items-center justify-center transition-colors shrink-0 border-gray-300 enabled:hover:bg-gray-100 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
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
                                      Golfer{item.quantity !== 1 ? "s" : ""}
                                    </span>
                                  </div>
                                  {(() => {
                                    const isFixedPrivatePackage =
                                      isPrivate && !playerLimits.isOnCourse;
                                    let isDisabled = isFixedPrivatePackage;
                                    if (
                                      typeof item.availability?.maxQuantity ===
                                      "number"
                                    ) {
                                      isDisabled =
                                        isDisabled ||
                                        item.quantity >=
                                          item.availability.maxQuantity;
                                    } else if (item.session && !isSeries) {
                                      const enrolled =
                                        item.session.enrolledCount ?? 0;
                                      const maxAvailable =
                                        item.session.capacity - enrolled;
                                      isDisabled =
                                        isDisabled ||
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
                                            <p>
                                              {isFixedPrivatePackage
                                                ? "Golfer count is fixed for this package"
                                                : "Maximum capacity reached"}
                                            </p>
                                          </TooltipContent>
                                        </Tooltip>
                                      );
                                    }

                                    return (
                                      <button
                                        type="button"
                                        disabled={isProceedingToCheckout}
                                        onClick={async () => {
                                          if (isProceedingToCheckout || isFixedPrivatePackage) return;
                                          if (
                                            typeof item.availability
                                              ?.maxQuantity === "number" &&
                                            item.quantity + 1 >
                                              item.availability.maxQuantity
                                          ) {
                                            return;
                                          }
                                          if (
                                            !isSeries &&
                                            item.session &&
                                            typeof item.availability
                                              ?.maxQuantity !== "number"
                                          ) {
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
                                          validateSeqRef.current += 1;
                                          setIsValidating(false);
                                          const res = await updateQuantity(
                                            item.id,
                                            item.quantity + 1,
                                          );
                                          if (!res.success && res.error) {
                                            setQuantityErrors((prev) => ({
                                              ...prev,
                                              [item.id]: res.error!,
                                            }));
                                          } else {
                                            setValidationErrors((prev) => {
                                              if (!prev[item.id]) return prev;
                                              const next = { ...prev };
                                              delete next[item.id];
                                              return next;
                                            });
                                            setQuantityErrors((prev) => {
                                              if (!prev[item.id]) return prev;
                                              const next = { ...prev };
                                              delete next[item.id];
                                              return next;
                                            });
                                            setGeneralValidationError(null);
                                          }
                                        }}
                                        className="w-8 h-8 sm:w-9 sm:h-9 rounded-full border flex items-center justify-center transition-colors shrink-0 border-gray-300 enabled:hover:bg-gray-100 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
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
                                      <span className="text-[11px] text-gray-500 tabular-nums">
                                        ${formatPrice(Number(item.priceAtAdd))} ea
                                      </span>
                                    )}
                                    <button
                                      type="button"
                                      disabled={isProceedingToCheckout}
                                      onClick={() => {
                                        if (isProceedingToCheckout) return;
                                        validateSeqRef.current += 1;
                                        setIsValidating(false);
                                        setValidationErrors((prev) => {
                                          if (!prev[item.id]) return prev;
                                          const next = { ...prev };
                                          delete next[item.id];
                                          return next;
                                        });
                                        setQuantityErrors((prev) => {
                                          if (!prev[item.id]) return prev;
                                          const next = { ...prev };
                                          delete next[item.id];
                                          return next;
                                        });
                                        setGeneralValidationError(null);
                                        removeItem(item.id);
                                      }}
                                      className="text-xs text-gray-500 underline underline-offset-2 enabled:hover:text-red-600 transition-colors cursor-pointer py-1.5 px-1.5 -my-1 -mr-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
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
                                  {validationErrors[item.id] ||
                                    item.availability?.error ||
                                    (isSoldOut
                                      ? "This session is sold out."
                                      : `Only ${maxQuantity} ${maxQuantity === 1 ? "spot is" : "spots are"} available.`)}
                                </p>
                              </div>
                            </div>
                          )}
                          {!(
                            validationErrors[item.id] ||
                            hasInsufficientQuantity ||
                            isSoldOut
                          ) &&
                            quantityErrors[item.id] && (
                              <div className="mt-3 p-3 bg-amber-50 border border-amber-200 rounded-md flex items-start justify-between gap-2.5 text-amber-800 animate-in fade-in slide-in-from-top-2">
                                <div className="flex items-start gap-2.5">
                                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                                  <div>
                                    <p className="font-bold text-xs sm:text-sm">
                                      Quantity Limit
                                    </p>
                                    <p className="text-xs sm:text-sm mt-0.5">
                                      {quantityErrors[item.id]}
                                    </p>
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  aria-label="Dismiss notice"
                                  onClick={() =>
                                    setQuantityErrors((prev) => {
                                      const next = { ...prev };
                                      delete next[item.id];
                                      return next;
                                    })
                                  }
                                  className="text-xs font-medium text-amber-700 hover:text-amber-900 shrink-0 cursor-pointer px-1"
                                >
                                  Dismiss
                                </button>
                              </div>
                            )}
                        </div>
                      </React.Fragment>
                    );
                  })}
                  {/* Mobile: slim attached program location strip with expandable map */}
                  <div className="lg:hidden border-t border-gray-100 bg-gray-50/70">
                    <button
                      type="button"
                      onClick={() => setMobileMapOpen((prev) => !prev)}
                      aria-expanded={mobileMapOpen}
                      className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left transition-colors active:bg-gray-100 cursor-pointer"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <MapPin className="h-3.5 w-3.5 text-green-700 shrink-0" />
                        <p className="text-xs text-gray-600 truncate">
                          <span className="font-semibold text-gray-800">
                            {currentLocation.name}
                          </span>
                          <span className="text-gray-400 mx-1">·</span>
                          <span>{currentLocation.cityStateZip.split(",")[0]}</span>
                        </p>
                      </div>
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-green-700 shrink-0">
                        Map
                        <ChevronDown
                          className={`h-3.5 w-3.5 transition-transform duration-200 ${
                            mobileMapOpen ? "rotate-180" : ""
                          }`}
                        />
                      </span>
                    </button>

                    <AnimatePresence initial={false}>
                      {mobileMapOpen && (
                        <motion.div
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: "auto", opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          transition={{ duration: 0.2, ease: "easeOut" }}
                          className="overflow-hidden border-t border-gray-100 bg-white"
                        >
                          <EmbeddedLocationMap
                            title={`${currentLocation.name} map`}
                            src={currentLocation.embedMapUrl}
                            heightClass="h-40"
                          />
                          <div className="px-3.5 py-2 flex items-center justify-between gap-2 bg-gray-50/60">
                            <a
                              href={currentLocation.mapsHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-xs text-gray-600 underline underline-offset-2 hover:text-green-700 transition-colors truncate"
                            >
                              {currentLocation.address}, {currentLocation.cityStateZip}
                            </a>
                            <span className="text-[10px] font-semibold uppercase tracking-wide text-orange-600 shrink-0">
                              {currentLocation.season}
                            </span>
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                </Card>
              </div>

              {/* Order summary — desktop sidebar */}
              <div className="hidden lg:block lg:col-span-1">
                <div className="sticky top-8 space-y-4">
                  <Card className="p-8 bg-white shadow-md">
                  <h2 className="text-2xl font-bold text-gray-800 mb-6">
                    Order Summary
                  </h2>

                  <div className="space-y-4 mb-8">
                    <DiscountSection disabled={isProceedingToCheckout} />
                    
                    <div className="space-y-2 pt-2">
                      <div className="flex justify-between text-sm text-gray-600">
                        <span>Subtotal</span>
                        <span>${formatPrice(total)}</span>
                      </div>
                      {appliedPromo && promoDiscountAmount > 0 && (
                        <div className="flex items-start justify-between gap-2 text-sm text-green-600">
                          <span className="min-w-0 break-words">
                            Promo ({appliedPromo.code})
                          </span>
                          <span className="font-medium shrink-0 tabular-nums">
                            -${formatPrice(promoDiscountAmount)}
                          </span>
                        </div>
                      )}
                      {taxAmount > 0 && (
                        <div className="flex justify-between text-sm text-gray-600">
                          <span>
                            {taxInclusive ? "Sales tax (included)" : "Taxes & Fees"}
                          </span>
                          <span>${formatPrice(taxAmount)}</span>
                        </div>
                      )}
                      {giftCardAllocations
                        .filter((entry) => entry.amount > 0)
                        .map(({ card, amount }) => (
                          <div
                            key={card.discountId}
                            className="flex items-start justify-between gap-2 text-sm text-green-600"
                          >
                            <span className="leading-snug">
                              Gift Card{" "}
                              <span className="font-mono text-xs whitespace-nowrap">
                                ({formatGiftCardCode(card.code)})
                              </span>
                            </span>
                            <span className="font-medium shrink-0 tabular-nums">
                              -${formatPrice(amount)}
                            </span>
                          </div>
                        ))}
                      {waivedAmount > 0 && (
                        <div className="flex justify-between text-sm text-green-600">
                          <span>Balance Waived</span>
                          <span className="font-medium">
                            -${formatPrice(waivedAmount)}
                          </span>
                        </div>
                      )}
                      <div className="border-t border-gray-200 pt-3">
                        <div className="flex justify-between text-2xl font-bold text-gray-800">
                          <span>Total</span>
                          <span className="text-green-700">
                            ${formatPrice(displayFinalTotal)}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>

                  <Button
                    size="sm"
                    onClick={handleProceedToCheckout}
                    disabled={
                      isValidating ||
                      isProceedingToCheckout ||
                      isMutating ||
                      hasBlockingItemErrors
                    }
                    className="w-full h-11 rounded-lg bg-orange-500 enabled:hover:bg-orange-600 text-white px-5 text-sm font-semibold shadow-sm enabled:hover:shadow cursor-pointer transition-colors disabled:bg-gray-300 disabled:text-gray-500 disabled:opacity-100 disabled:shadow-none disabled:cursor-not-allowed"
                  >
                    Proceed to Checkout
                    <ArrowRight className="ml-1.5 w-4 h-4" />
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
          <div className="max-h-[55svh] overflow-y-auto">
          <div className="border-b border-gray-100 bg-gray-50/70">
            <div className="mx-auto w-full px-4 sm:w-[92%] sm:px-0 max-w-6xl py-2">
              <DiscountSection disabled={isProceedingToCheckout} />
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
                <div className="mx-auto w-full px-4 sm:w-[92%] sm:px-0 max-w-6xl py-2.5 space-y-1.5">
                  <div className="flex justify-between text-xs text-gray-600">
                    <span>Subtotal</span>
                    <span className="tabular-nums">${formatPrice(total)}</span>
                  </div>
                  {appliedPromo && promoDiscountAmount > 0 && (
                    <div className="flex items-start justify-between gap-2 text-xs text-green-600">
                      <span className="min-w-0 break-words">
                        Promo ({appliedPromo.code})
                      </span>
                      <span className="font-medium shrink-0 tabular-nums">
                        -${formatPrice(promoDiscountAmount)}
                      </span>
                    </div>
                  )}
                  {taxAmount > 0 && (
                    <div className="flex justify-between text-xs text-gray-600">
                      <span>
                        {taxInclusive ? "Sales tax (included)" : "Taxes & Fees"}
                      </span>
                      <span className="tabular-nums">
                        ${formatPrice(taxAmount)}
                      </span>
                    </div>
                  )}
                  {giftCardAllocations
                    .filter((entry) => entry.amount > 0)
                    .map(({ card, amount }) => (
                      <div
                        key={card.discountId}
                        className="flex items-start justify-between gap-2 text-xs text-green-600"
                      >
                        <span className="leading-snug">
                          Gift Card{" "}
                          <span className="font-mono whitespace-nowrap">
                            ({formatGiftCardCode(card.code)})
                          </span>
                        </span>
                        <span className="font-medium shrink-0 tabular-nums">
                          -${formatPrice(amount)}
                        </span>
                      </div>
                    ))}
                  {waivedAmount > 0 && (
                    <div className="flex justify-between text-xs text-green-600">
                      <span>Balance Waived</span>
                      <span className="font-medium tabular-nums">
                        -${formatPrice(waivedAmount)}
                      </span>
                    </div>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
          </div>

          <div className="mx-auto w-full px-4 sm:w-[92%] sm:px-0 max-w-6xl py-2.5">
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
                    ${formatPrice(displayFinalTotal)}
                  </p>
                </div>
              </button>
              <Button
                size="sm"
                onClick={handleProceedToCheckout}
                disabled={
                  isValidating ||
                  isProceedingToCheckout ||
                  isMutating ||
                  hasBlockingItemErrors
                }
                className="h-10 flex-1 rounded-lg bg-orange-500 enabled:hover:bg-orange-600 text-white px-4 text-sm font-semibold cursor-pointer shadow-sm enabled:hover:shadow transition-colors disabled:bg-gray-300 disabled:text-gray-500 disabled:opacity-100 disabled:shadow-none disabled:cursor-not-allowed"
              >
                Checkout
                <ArrowRight className="ml-1.5 w-4 h-4 shrink-0" />
              </Button>
            </div>
          </div>
        </div>
      </div>
    </TooltipProvider>
  );
}
