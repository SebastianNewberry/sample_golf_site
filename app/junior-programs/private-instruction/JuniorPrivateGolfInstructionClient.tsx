"use client";

import { useState, useMemo, useRef, useEffect } from "react";
import {
  CheckCircle2,
  Phone,
  CalendarClock,
  Check,
} from "lucide-react";
import Image from "next/image";
import {
  programCardImageClass,
  programCardImageContainer,
  programCardImageFrameJuniorPrivate,
  programPageContent,
} from "@/app/components/program-page-layout";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCart } from "@/app/components/cart/CartContext";
import { addToCart } from "@/app/actions/cart";
import { motion, AnimatePresence } from "motion/react";
import defaultImage from "@/public/junior_private_instruction.webp";
import { SafeHTML } from "@/app/components/SafeHTML";
import { ProgramFeaturesAndDetails } from "@/app/components/ProgramFeaturesAndDetails";
import { SessionCalendar } from "@/app/components/SessionCalendar";
import { PrivateInstructionCalendar } from "@/app/components/PrivateInstructionCalendar";
import { Button } from "@/components/ui/button";
import { format } from "date-fns";
import { formatInTimeZone } from "date-fns-tz";
import { resolveProgramImage } from "@/lib/program-images";
import { ProgramPageTitle } from "@/app/components/ProgramPageTitle";
import { ProgramSidebarHeader } from "@/app/components/ProgramSidebarHeader";
import { ProgramSidebarNav } from "@/app/components/ProgramSidebarNav";
import { useProgramSidebarNav } from "@/lib/use-program-sidebar-nav";
import { SessionSchedulePanel } from "@/app/components/SessionSchedulePanel";
import { DisabledActionTooltip } from "@/app/components/DisabledActionTooltip";
import { MobileProgramStickyBar } from "@/app/components/MobileProgramStickyBar";
import { useProgramVisibility } from "@/app/components/ProgramVisibilityContext";
import { parsePricingOptions, type PricingOption } from "@/lib/pricing-options";
import type { TimeSlot } from "@/lib/availability";
import type { ProgramDetail } from "@/lib/program-details";
import {
  countBookablePrivateSessions,
  getBookablePrivateSchedule,
  NO_SESSIONS_AVAILABLE,
  NOT_ENOUGH_TIMES_AVAILABLE,
  PROGRAM_NO_LONGER_AVAILABLE,
} from "@/lib/purchase-availability";

interface PrivateProgramData {
  id: string;
  name: string;
  description: string;
  price?: string | number | null;
  duration?: string | null;
  features?: string[] | null;
  details?: string | ProgramDetail[] | null;
  pricingOptions?: unknown;
  imageUrl?: string | null;
}

interface SelectedPrivateSlot {
  date: Date;
  startTime: string;
  endTime: string;
}

interface JuniorPrivateGolfInstructionClientProps {
  program: PrivateProgramData;
  initialAvailableSlots: TimeSlot[];
}

export function JuniorPrivateGolfInstructionClient({
  program,
  initialAvailableSlots,
}: JuniorPrivateGolfInstructionClientProps) {
  const router = useRouter();
  const { addItem, isAddingToCart, refreshCart, items } = useCart();

  // Local state for animations and loading
  const [showSuccess, setShowSuccess] = useState(false);
  const [prunedNotice, setPrunedNotice] = useState<string | null>(null);
  const [isBuyNowLoading, setIsBuyNowLoading] = useState(false);

  // State (package details derived live from pricingOptions so router.refresh() updates price/rules)
  const [selectedPackageId, setSelectedPackageId] = useState<string>("");
  const [selectedSlots, setSelectedSlots] = useState<SelectedPrivateSlot[]>([]); // Array of slots
  const [isCalendarOpen, setIsCalendarOpen] = useState(false);
  const bookingSectionRef = useRef<HTMLDivElement>(null);
  const scheduleSectionRef = useRef<HTMLDivElement>(null);
  const suppressPruneNoticeRef = useRef(false);
  const successTimerRef = useRef<number | null>(null);
  const { showNav, toggleNav } = useProgramSidebarNav();
  const { isIdActive } = useProgramVisibility();
  const isProgramActive = isIdActive(program.id);

  // Helper to parse local date string YYYY-MM-DD
  const parseLocalDate = (dateStr: string) => {
    // Accept "YYYY-MM-DD" or a full ISO timestamp
    const [y, m, d] = dateStr.slice(0, 10).split("-").map(Number);
    return new Date(y, m - 1, d);
  };

  // Parse all available sessions into flat slots for the calendar, filtering out what's in cart
  // Calculate ALL private instruction slots currently in the cart (Adult & Junior share the instructor)
  const cartSlots = useMemo(() => {
    return items
      .filter(
        (item) =>
          item.program?.schedulingType === "appointment" ||
          item.programId === program.id ||
          (Boolean(item.metadata) &&
            !item.programSessionId &&
            item.program?.schedulingType !== "series"),
      )
      .flatMap((item) => {
        try {
          if (item.metadata) {
            const data = JSON.parse(item.metadata);
            const raw = Array.isArray(data.slots)
              ? data.slots
              : data.date
                ? [data]
                : [];
            return raw.map((s: { date: string; startTime: string; endTime: string }) => ({
              ...s,
              date:
                typeof s.date === "string" && s.date.includes("-")
                  ? parseLocalDate(s.date.split("T")[0])
                  : new Date(s.date),
            }));
          }
        } catch (e) {
          console.error("Failed to parse cart item metadata", e);
        }
        return [];
      });
  }, [items, program.id]);

  // Re-check "now" every minute so a page left open stops offering times
  // that have already passed.
  const [nowTick, setNowTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setNowTick((t) => t + 1), 60_000);
    return () => clearInterval(id);
  }, []);

  // Use the pre-calculated available slots passed from server; trim today's window
  // using DST-safe America/New_York wall clock time.
  const availableSlots = useMemo(() => {
    const now = new Date();
    const todayKey = formatInTimeZone(now, "America/New_York", "yyyy-MM-dd");
    const [nowHour, nowMinute] = formatInTimeZone(
      now,
      "America/New_York",
      "HH:mm",
    )
      .split(":")
      .map(Number);
    const nowMinutes = nowHour * 60 + nowMinute;
    const nextBookableMinutes = Math.ceil((nowMinutes + 1) / 30) * 30;
    const toHHMM = (mins: number) =>
      `${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;

    const result: Array<{ date: Date; startTime: string; endTime: string }> = [];
    for (const slot of initialAvailableSlots) {
      const dateStr =
        typeof slot.date === "string"
          ? slot.date
          : formatInTimeZone(new Date(slot.date), "America/New_York", "yyyy-MM-dd");
      const dateObj = parseLocalDate(dateStr);
      const dateKey = format(dateObj, "yyyy-MM-dd");
      if (dateKey < todayKey) continue;

      if (dateKey === todayKey) {
        const [sH, sM] = slot.startTime.split(":").map(Number);
        const [eH, eM] = slot.endTime.split(":").map(Number);
        const clampedStart = Math.max(sH * 60 + sM, nextBookableMinutes);
        if (clampedStart >= eH * 60 + eM) continue;
        result.push({
          ...slot,
          date: dateObj,
          startTime: toHHMM(clampedStart),
        });
      } else {
        result.push({ ...slot, date: dateObj });
      }
    }
    return result;
  }, [initialAvailableSlots, nowTick]);

  // Parse DB Pricing Options
  const pricingOptions = useMemo(
    () => parsePricingOptions(program?.pricingOptions),
    [program?.pricingOptions],
  );

  const selectedPackage = useMemo(
    () =>
      pricingOptions.find(
        (p: { id?: string }) => p.id === selectedPackageId,
      ) ?? null,
    [pricingOptions, selectedPackageId],
  );
  const selectedDuration = selectedPackage?.title ?? "";
  const selectedPrice = selectedPackage ? Number(selectedPackage.price) || 0 : 0;
  const selectedSessionCount = selectedPackage
    ? Number(selectedPackage.sessionCount) || 1
    : 1;
  const selectedDurationMinutes = selectedPackage
    ? Number(selectedPackage.durationMinutes) || 60
    : 60;
  const selectedPlayersCount = selectedPackage
    ? Number(selectedPackage.playersCount) || 1
    : 1;
  const selectedIsOnCourse = Boolean(selectedPackage?.isOnCourse);
  const selectedCoachesCount = selectedPackage
    ? Number(selectedPackage.coachesCount) || 0
    : 0;

  // Reset selected slots if the selected package is removed or its session/duration rules change
  const prevPackageSpecRef = useRef<string>("");
  useEffect(() => {
    if (selectedPackageId && !selectedPackage) {
      setSelectedPackageId("");
      setSelectedSlots([]);
      setIsCalendarOpen(false);
      setPrunedNotice(
        "The selected package is no longer available. Please choose another package.",
      );
      prevPackageSpecRef.current = "";
      return;
    }
    const nextSpec = selectedPackage
      ? `${selectedPackageId}|${selectedSessionCount}|${selectedDurationMinutes}`
      : "";
    if (prevPackageSpecRef.current && prevPackageSpecRef.current !== nextSpec) {
      setSelectedSlots([]);
    }
    prevPackageSpecRef.current = nextSpec;
  }, [
    selectedPackageId,
    selectedPackage,
    selectedSessionCount,
    selectedDurationMinutes,
  ]);

  const sidebarBookableSchedule = useMemo(
    () => getBookablePrivateSchedule(availableSlots, pricingOptions, cartSlots),
    [availableSlots, pricingOptions, cartSlots],
  );

  const noOpenTimes = sidebarBookableSchedule.length === 0;

  const stickyPriceLabel = useMemo(() => {
    if (selectedPrice > 0) return `$${selectedPrice}`;
    const prices = pricingOptions
      .map((p: PricingOption) => Number(p.price))
      .filter((n: number) => Number.isFinite(n) && n > 0);
    if (prices.length > 0) return `From $${Math.min(...prices)}`;
    return "Private Instruction";
  }, [selectedPrice, pricingOptions]);

  // Determine Max Slots based on selected package
  const maxSlots = selectedSessionCount || 1;

  // Invalidate selected slot if duration changes
  const handlePriceSelect = (pkg: PricingOption) => {
    if (successTimerRef.current) window.clearTimeout(successTimerRef.current);
    setShowSuccess(false);
    setPrunedNotice(null);
    setSelectedPackageId(pkg.id);
    setSelectedSlots([]); // Reset date selection
  };

  const handleSlotSelect = (slot: SelectedPrivateSlot) => {
    // Check if slot is already selected
    const isAlreadySelected = selectedSlots.some(
      (s) =>
        s.date.getTime() === slot.date.getTime() &&
        s.startTime === slot.startTime,
    );

    if (isAlreadySelected) {
      // Remove it
      handleRemoveSlot(slot);
    } else {
      // Add it if space
      if (maxSlots === 1) {
        setSelectedSlots([slot]);
      } else {
        if (selectedSlots.length < maxSlots) {
          setSelectedSlots([...selectedSlots, slot]);
        }
      }
    }
  };

  const handleRemoveSlot = (slotToRemove: SelectedPrivateSlot) => {
    setSelectedSlots(
      selectedSlots.filter(
        (s) =>
          s !== slotToRemove &&
          // Compare unique properties to be safe
          !(
            s.date.getTime() === slotToRemove.date.getTime() &&
            s.startTime === slotToRemove.startTime
          ),
      ),
    );
  };

  const hasCartOverlap = (
    slotsToCheck: Array<{ date: Date; startTime: string; endTime: string }>,
  ) => {
    const toMins = (t: string) => {
      const [h, m] = t.split(":").map(Number);
      return h * 60 + m;
    };
    return slotsToCheck.some((slot) => {
      const slotDateStr = format(slot.date, "yyyy-MM-dd");
      const slotStart = toMins(slot.startTime);
      const slotEnd = toMins(slot.endTime);
      return cartSlots.some((c) => {
        const cDateStr = format(c.date, "yyyy-MM-dd");
        if (cDateStr !== slotDateStr) return false;
        const cStart = toMins(c.startTime);
        const cEnd = toMins(c.endTime);
        return slotStart < cEnd && slotEnd > cStart;
      });
    });
  };

  const submittingRef = useRef(false);

  // Cart Actions
  const handleAddToCart = async () => {
    if (
      submittingRef.current ||
      isAddingToCart ||
      isBuyNowLoading ||
      selectedSlots.length !== maxSlots ||
      !selectedPackage
    ) {
      return;
    }

    if (hasCartOverlap(selectedSlots)) {
      alert(
        "One or more selected times overlap with a private instruction slot already in your cart.",
      );
      return;
    }

    submittingRef.current = true;
    // Calculate total hours
    const totalHours = (selectedDurationMinutes * selectedSlots.length) / 60;

    // Serialize slot details into metadata
    const metadata = JSON.stringify({
      packageId: selectedPackageId,
      duration: selectedDuration,
      totalHours,
      isOnCourse: selectedIsOnCourse,
      coachesCount: selectedCoachesCount,
      slots: selectedSlots.map((s) => ({
        date: format(s.date, "yyyy-MM-dd"),
        startTime: s.startTime,
        endTime: s.endTime,
      })),
      date: format(selectedSlots[0].date, "yyyy-MM-dd"),
      startTime: selectedSlots[0].startTime,
      endTime: selectedSlots[0].endTime,
      count: selectedSlots.length,
      playersCount: selectedPlayersCount,
    });

    suppressPruneNoticeRef.current = true;
    try {
      const result = await addItem({
        programId: program.id,
        registrationType: "junior",
        price: selectedPrice,
        metadata,
        quantity: selectedPlayersCount,
      });

      if (result.success) {
        setShowSuccess(true);
        setSelectedSlots([]); // Clear selection
        setPrunedNotice(null);
        if (successTimerRef.current) window.clearTimeout(successTimerRef.current);
        successTimerRef.current = window.setTimeout(
          () => setShowSuccess(false),
          4000,
        );
      } else {
        alert(
          result.error ||
            "Could not add to cart — this time slot may no longer be available.",
        );
        router.refresh();
      }
    } finally {
      suppressPruneNoticeRef.current = false;
      submittingRef.current = false;
    }
  };

  const handleBuyNow = async () => {
    if (
      submittingRef.current ||
      isAddingToCart ||
      isBuyNowLoading ||
      selectedSlots.length !== maxSlots ||
      !selectedPackage
    ) {
      return;
    }

    if (hasCartOverlap(selectedSlots)) {
      alert(
        "One or more selected times overlap with a private instruction slot already in your cart.",
      );
      return;
    }

    submittingRef.current = true;
    setIsBuyNowLoading(true);

    try {
      // Calculate total hours
      const totalHours = (selectedDurationMinutes * selectedSlots.length) / 60;

      // Serialize slot details into metadata
      const metadata = JSON.stringify({
        packageId: selectedPackageId,
        duration: selectedDuration,
        totalHours,
        isOnCourse: selectedIsOnCourse,
        coachesCount: selectedCoachesCount,
        slots: selectedSlots.map((s) => ({
          date: format(s.date, "yyyy-MM-dd"),
          startTime: s.startTime,
          endTime: s.endTime,
        })),
        date: format(selectedSlots[0].date, "yyyy-MM-dd"),
        startTime: selectedSlots[0].startTime,
        endTime: selectedSlots[0].endTime,
        count: selectedSlots.length,
        playersCount: selectedPlayersCount,
      });

      suppressPruneNoticeRef.current = true;
      const result = await addToCart({
        programId: program.id,
        registrationType: "junior",
        price: selectedPrice,
        metadata,
        quantity: selectedPlayersCount,
      });

      if (result.success) {
        setPrunedNotice(null);
        await refreshCart({ force: true });
        router.push("/cart");
      } else {
        suppressPruneNoticeRef.current = false;
        submittingRef.current = false;
        setIsBuyNowLoading(false);
        alert(
          result.error ||
            "Could not complete selection — this time slot may no longer be available.",
        );
        router.refresh();
      }
    } catch (error) {
      suppressPruneNoticeRef.current = false;
      submittingRef.current = false;
      console.error("Error during junior private buy now:", error);
      setIsBuyNowLoading(false);
      alert("An unexpected error occurred. Please try again.");
      router.refresh();
    }
  };

  const lastFocusRefreshRef = useRef(0);

  useEffect(() => {
    const refreshIfStale = () => {
      if (document.visibilityState === "hidden") return;
      const now = Date.now();
      if (now - lastFocusRefreshRef.current < 1500) return;
      lastFocusRefreshRef.current = now;
      router.refresh();
    };
    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        refreshIfStale();
      }
    };
    window.addEventListener("focus", refreshIfStale);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      window.removeEventListener("focus", refreshIfStale);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [router]);

  // Reset Buy Now lock if browser restores this page from bfcache (Back button)
  useEffect(() => {
    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        suppressPruneNoticeRef.current = false;
        submittingRef.current = false;
        setIsBuyNowLoading(false);
        setSelectedSlots([]);
        setIsCalendarOpen(false);
      }
    };
    window.addEventListener("pageshow", handlePageShow);
    return () => window.removeEventListener("pageshow", handlePageShow);
  }, []);

  useEffect(() => {
    if (isCalendarOpen) {
      router.refresh();
    }
  }, [isCalendarOpen, router]);

  // Automatically prune any selectedSlots taken by another customer or already in cart
  useEffect(() => {
    if (isBuyNowLoading || selectedSlots.length === 0) return;
    const toMins = (hhmm: string) => {
      const [h, m] = hhmm.split(":").map(Number);
      return h * 60 + m;
    };
    const dateKeyOf = (d: Date | string) => {
      if (typeof d === "string") return d.split("T")[0];
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    };
    const byDay = new Map<string, Array<{ start: number; end: number }>>();
    for (const av of availableSlots) {
      const k = dateKeyOf(av.date);
      const list = byDay.get(k) ?? [];
      list.push({ start: toMins(av.startTime), end: toMins(av.endTime) });
      byDay.set(k, list);
    }
    const mergedByDay = new Map<string, Array<{ start: number; end: number }>>();
    byDay.forEach((intervals, k) => {
      intervals.sort((a, b) => a.start - b.start);
      const merged: Array<{ start: number; end: number }> = [intervals[0]];
      for (let i = 1; i < intervals.length; i++) {
        const last = merged[merged.length - 1];
        if (intervals[i].start <= last.end) {
          last.end = Math.max(last.end, intervals[i].end);
        } else {
          merged.push({ ...intervals[i] });
        }
      }
      mergedByDay.set(k, merged);
    });

    const kept = selectedSlots.filter((sel) => {
      const k = dateKeyOf(sel.date);
      const sStart = toMins(sel.startTime);
      const sEnd = toMins(sel.endTime);
      const wins = mergedByDay.get(k) ?? [];
      const stillOpen = wins.some((w) => sStart >= w.start && sEnd <= w.end);
      if (!stillOpen) return false;
      const overlapsCart = cartSlots.some((cs) => {
        if (dateKeyOf(cs.date) !== k) return false;
        return sStart < toMins(cs.endTime) && sEnd > toMins(cs.startTime);
      });
      return !overlapsCart;
    });
    if (kept.length !== selectedSlots.length) {
      setSelectedSlots(kept);
      if (!suppressPruneNoticeRef.current) {
        setPrunedNotice(
          "One or more of your selected times are no longer available and were removed. Please pick another open time.",
        );
      }
    }
  }, [availableSlots, cartSlots, selectedSlots, isBuyNowLoading]);

  const getPackageBlockReason = (pkg: {
    durationMinutes?: number | string;
    sessionCount?: number | string;
  }) => {
    if (!isProgramActive) return PROGRAM_NO_LONGER_AVAILABLE;
    if (noOpenTimes) return NO_SESSIONS_AVAILABLE;
    const durationMin = Number(pkg.durationMinutes) || 60;
    const needed = Number(pkg.sessionCount) || 1;
    const bookable = countBookablePrivateSessions(
      availableSlots,
      durationMin,
      cartSlots,
    );
    if (bookable < needed) return NOT_ENOUGH_TIMES_AVAILABLE;
    return null;
  };

  const selectedBookableCount = useMemo(() => {
    return countBookablePrivateSessions(
      availableSlots,
      selectedDurationMinutes,
      cartSlots,
    );
  }, [availableSlots, selectedDurationMinutes, cartSlots]);

  const hasEnoughTimesForSelected =
    !selectedPackage || selectedBookableCount >= maxSlots;

  // Clean up success toast timer on unmount
  useEffect(() => {
    return () => {
      if (successTimerRef.current) window.clearTimeout(successTimerRef.current);
    };
  }, []);

  // Clear stale package selection if it becomes unavailable (wait until calendar modal closes)
  useEffect(() => {
    if (
      !isCalendarOpen &&
      selectedPackageId &&
      (!isProgramActive || noOpenTimes || !hasEnoughTimesForSelected)
    ) {
      setSelectedPackageId("");
      setSelectedSlots([]);
    }
  }, [
    isCalendarOpen,
    selectedPackageId,
    isProgramActive,
    noOpenTimes,
    hasEnoughTimesForSelected,
  ]);

  const calendarBlockReason = !isProgramActive
    ? PROGRAM_NO_LONGER_AVAILABLE
    : noOpenTimes
      ? NO_SESSIONS_AVAILABLE
      : !selectedPackage
        ? "Select a package above first"
        : !hasEnoughTimesForSelected
          ? NOT_ENOUGH_TIMES_AVAILABLE
          : null;

  return (
    <>
      <PrivateInstructionCalendar
        open={isCalendarOpen}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            if (successTimerRef.current) window.clearTimeout(successTimerRef.current);
            setShowSuccess(false);
            setPrunedNotice(null);
          }
          setIsCalendarOpen(nextOpen);
        }}
        availableSlots={availableSlots}
        onSelectSlot={(slot) => {
          setShowSuccess(false);
          handleSlotSelect(slot);
        }}
        onRemoveSlot={handleRemoveSlot}
        selectedSlots={selectedSlots}
        maxSlots={maxSlots}
        inCartSlots={cartSlots}
        programName="Junior Private Instruction"
        durationMinutes={selectedDurationMinutes}
        onAddToCart={handleAddToCart}
        onBuyNow={handleBuyNow}
        isAddingToCart={isAddingToCart}
        isBuyNowLoading={isBuyNowLoading}
        showAddedSuccess={showSuccess}
        remainingBookableCount={selectedBookableCount}
        prunedNotice={prunedNotice}
        onDismissPrunedNotice={() => setPrunedNotice(null)}
      />

      {/* Main Content Grid - Centered */}
      <div className={programPageContent}>
        <div className="grid lg:grid-cols-13 gap-6">
          {/* Left Sidebar - Program Links + Calendar */}
          <div className="lg:col-span-3 space-y-2">
            {/* Header with program name */}
            <ProgramSidebarHeader
              title="Junior Private Golf Instruction"
              showNav={showNav}
              onToggle={toggleNav}
            />

            <ProgramSidebarNav variant="junior" mode="desktop" />

            {/* Mobile animated nav */}
            <AnimatePresence initial={false}>
              {showNav && (
                <motion.div
                  initial={{ opacity: 0, y: -10, height: 0 }}
                  animate={{ opacity: 1, y: 0, height: "auto" }}
                  exit={{ opacity: 0, y: -10, height: 0 }}
                  transition={{ duration: 0.25, ease: "easeOut" }}
                  className="lg:hidden overflow-hidden mb-2"
                >
                  <ProgramSidebarNav variant="junior" mode="mobile" />
                </motion.div>
              )}
            </AnimatePresence>

            <SessionSchedulePanel
                footnote={
                  <p className="text-xs text-gray-500 mt-2 px-1">
                    * Dates above are available dates, but you only sign up for
                    individual sessions.
                  </p>
                }
              >
                <SessionCalendar
                  embedded
                  hideSessionCount
                  compactByDate
                  schedule={sidebarBookableSchedule}
                />
              </SessionSchedulePanel>
          </div>

          {/* Main Card: Image + Description + Price */}
          <div className="lg:col-span-6">
            <div className="bg-white rounded-xl shadow-lg overflow-hidden">
              {/* Two-column layout: Image + Description | Pricing */}
              <div className="flex flex-col">
                {/* Image */}
                <div className={programCardImageContainer}>
                  <div className={programCardImageFrameJuniorPrivate}>
                    <div data-program-reveal className="relative h-full w-full">
                      <Image
                        src={
                          resolveProgramImage(program.imageUrl, program.id) ||
                          defaultImage
                        }
                        alt={program.name || "Junior Private Golf Instruction"}
                        fill
                        quality={95}
                        sizes="(max-width: 1024px) 100vw, 1200px"
                        className={`${programCardImageClass} object-bottom`}
                        priority
                      />
                    </div>
                  </div>
                </div>

                {/* Content */}
                <div className="p-6 lg:p-8">
                  <ProgramPageTitle
                    variant="junior"
                    fallback="Junior Private Golf Instruction"
                    className="text-lg font-bold text-gray-900 mb-2"
                  />

                  <div data-program-reveal className="space-y-4 mb-8">
                    {program.description && program.description.trim() ? (
                      <SafeHTML
                        html={program.description}
                        className="prose prose-sm max-w-none text-gray-600 leading-relaxed space-y-3"
                      />
                    ) : (
                      <>
                        <p className="text-sm text-gray-600 leading-relaxed">
                          Our junior private golf lesson offers individual
                          instruction with
                          <strong> Paul Toski, PGA Professional</strong>. We start
                          with an interview about the current state of your child&apos;s game
                          and goals they aspire to achieve in golf. High-speed video
                          will be taken of their swing and after a review of video,
                          they will be introduced to specific drills and training
                          aids designed to improve their golf skills.
                        </p>
                        <p className="text-sm text-gray-600 leading-relaxed">
                          At the end of each lesson we will review key points,
                          prioritize skills that still need development, and
                          together lay out a plan for practice and on-course play.
                        </p>
                      </>
                    )}
                  </div>

                  <div ref={bookingSectionRef} className="scroll-mt-20">
                  {prunedNotice && (
                    <div className="mb-6 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 flex items-center justify-between gap-3">
                      <span>{prunedNotice}</span>
                      <button
                        type="button"
                        onClick={() => setPrunedNotice(null)}
                        className="text-xs font-semibold text-amber-800 underline shrink-0"
                      >
                        Dismiss
                      </button>
                    </div>
                  )}
                  {/* Private Instruction Packages */}
                  <div className="mb-10">
                    <h3 className="text-base font-bold text-gray-800 mb-4 flex items-center gap-2">
                      <span className="w-8 h-8 rounded-full bg-green-100 text-green-700 flex items-center justify-center text-sm font-bold">
                        1
                      </span>
                      Select Private Instruction Package
                    </h3>

                    {pricingOptions.filter((p: PricingOption) => !p.isOnCourse).length >
                      0 && (
                      <div data-program-reveal className="mb-8">
                        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                          {pricingOptions
                            .filter((p: PricingOption) => !p.isOnCourse)
                            .map((pkg: PricingOption) => {
                              const packageBlockReason =
                                getPackageBlockReason(pkg);
                              const isUnavailable = Boolean(packageBlockReason);
                              const content = (
                                <button
                                  type="button"
                                  disabled={isUnavailable}
                                  aria-pressed={!isUnavailable && selectedPackageId === pkg.id}
                                  onClick={() => {
                                    if (!isUnavailable) handlePriceSelect(pkg);
                                  }}
                                  className={`w-full p-2 rounded-xl border-2 transition-all flex flex-col items-center justify-center text-center gap-1 min-h-[8rem] select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--golf-orange))]/60
                                    ${isUnavailable ? "opacity-50 pointer-events-none bg-gray-50 border-gray-200" : "cursor-pointer"}
                                    ${
                                      !isUnavailable &&
                                      selectedPackageId === pkg.id
                                        ? "bg-[hsl(var(--golf-orange))]/5 border-[hsl(var(--golf-orange))] shadow-sm"
                                        : !isUnavailable
                                          ? "bg-white border-gray-100 hover:border-green-200 hover:bg-green-50 shadow-sm"
                                          : ""
                                    }`}
                                >
                                  <p className="text-gray-600 font-medium">
                                    {pkg.title}
                                  </p>
                                  <p
                                    className={`text-2xl font-bold my-1 ${selectedPackageId === pkg.id ? "text-[hsl(var(--golf-orange))]" : "text-[hsl(var(--golf-green))]"}`}
                                  >
                                    ${pkg.price}
                                  </p>
                                  <p className="text-xs text-gray-400">
                                    {(Number(pkg.sessionCount) || 1) === 1
                                      ? "Single Session"
                                      : `${Number(pkg.sessionCount)} Sessions`}
                                  </p>
                                </button>
                              );

                              return (
                                <DisabledActionTooltip
                                  key={pkg.id}
                                  reason={packageBlockReason}
                                >
                                  {content}
                                </DisabledActionTooltip>
                              );
                            })}
                        </div>
                      </div>
                    )}

                    {pricingOptions.filter((p: PricingOption) => p.isOnCourse).length >
                      0 && (
                      <div
                        data-program-reveal
                        className="bg-gray-50/80 rounded-2xl p-6 lg:p-8 border border-gray-100 mt-8 mb-4"
                      >
                        <h4 className="text-lg font-bold text-gray-900 mb-3">
                          On-Course Coaching (9 Hole Lesson)
                        </h4>
                        <p className="text-sm text-gray-600 leading-relaxed mb-6">
                          Our <strong>on-course coaching session</strong>{" "}
                          teaches your child how to take their game from the
                          practice area to the golf course. They will learn
                          under real playing conditions and receive invaluable
                          instruction on all aspects of their game. Includes
                          30-minute evaluation, improvement plan, green fees,
                          cart, and practice balls.{" "}
                          <strong>Approx. 3 Hours.</strong>
                        </p>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          {pricingOptions
                            .filter((p: PricingOption) => p.isOnCourse)
                            .map((pkg: PricingOption) => {
                              const packageBlockReason =
                                getPackageBlockReason(pkg);
                              const isUnavailable = Boolean(packageBlockReason);
                              const content = (
                                <button
                                  type="button"
                                  disabled={isUnavailable}
                                  aria-pressed={!isUnavailable && selectedPackageId === pkg.id}
                                  onClick={() => {
                                    if (!isUnavailable) handlePriceSelect(pkg);
                                  }}
                                  className={`w-full p-4 rounded-xl border-2 transition-all flex items-center justify-between text-left select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--golf-orange))]/60
                                    ${isUnavailable ? "opacity-50 pointer-events-none bg-gray-50 border-gray-200" : "cursor-pointer"}
                                    ${
                                      !isUnavailable &&
                                      selectedPackageId === pkg.id
                                        ? "bg-[hsl(var(--golf-orange))]/5 border-[hsl(var(--golf-orange))] shadow-sm"
                                        : !isUnavailable
                                          ? "bg-white border-gray-100 hover:border-green-200 hover:bg-green-50 shadow-sm"
                                          : ""
                                    }`}
                                >
                                  <div>
                                    <p className="text-gray-900 font-bold text-lg">
                                      {pkg.title}
                                    </p>
                                    <p className="text-xs text-gray-500 mt-1">
                                      {pkg.playersCount === 1
                                        ? "1 Golfer"
                                        : `${pkg.playersCount} Golfers`}
                                    </p>
                                    {(pkg.coachesCount ?? 0) > 0 ? (
                                      <p className="text-xs text-[hsl(var(--golf-green))] font-semibold mt-1">
                                        {pkg.coachesCount === 1
                                          ? "1 Coach"
                                          : `${pkg.coachesCount} Coaches`}
                                      </p>
                                    ) : null}
                                  </div>
                                  <p
                                    className={`text-2xl font-bold ${selectedPackageId === pkg.id ? "text-[hsl(var(--golf-orange))]" : "text-[hsl(var(--golf-green))]"}`}
                                  >
                                    ${pkg.price}
                                  </p>
                                </button>
                              );

                              return (
                                <DisabledActionTooltip
                                  key={pkg.id}
                                  reason={packageBlockReason}
                                >
                                  {content}
                                </DisabledActionTooltip>
                              );
                            })}
                        </div>
                      </div>
                    )}

                    {pricingOptions.length === 0 && (
                      <p className="text-sm text-gray-500 italic col-span-full">
                        No pricing options are currently available for this
                        program.
                      </p>
                    )}
                  </div>

                  {/* Step 2: Schedule & Checkout in Calendar Modal */}
                  <div
                    ref={scheduleSectionRef}
                    className="bg-white border-t pt-8 scroll-mt-20"
                  >
                    <h3 className="text-base font-bold text-gray-800 mb-4 flex items-center gap-2">
                      <span className="w-8 h-8 rounded-full bg-green-100 text-green-700 flex items-center justify-center text-sm font-bold">
                        2
                      </span>
                      Select Dates & Times
                    </h3>

                    <div
                      data-program-reveal
                      className="bg-gray-50 rounded-xl p-5 sm:p-6 border border-gray-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 sm:gap-6"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-gray-900">
                            {selectedSlots.length > 0
                              ? `${selectedSlots.length} of ${maxSlots} slots selected`
                              : "Schedule your session(s)"}
                          </p>
                          <p className="text-xs text-gray-500 mt-1">
                            {calendarBlockReason
                              ? calendarBlockReason
                              : selectedPackage
                                ? "Pick your times and add to cart or buy now inside the calendar"
                                : "Select a package above first"}
                          </p>
                        </div>
                        {selectedSlots.length >= maxSlots && (
                          <CheckCircle2 className="w-5 h-5 text-green-600 shrink-0" />
                        )}
                      </div>

                      <div className="w-full sm:w-auto sm:min-w-[220px] shrink-0">
                        {calendarBlockReason ? (
                          <DisabledActionTooltip reason={calendarBlockReason}>
                            <Button
                              className="w-full h-12 sm:h-14 bg-white border-2 border-gray-200 text-gray-400 pointer-events-none text-sm font-bold flex items-center justify-center gap-2.5 rounded-xl shadow-sm"
                              disabled
                            >
                              <CalendarClock className="w-5 h-5" />
                              Open Calendar
                            </Button>
                          </DisabledActionTooltip>
                        ) : (
                          <Button
                            onClick={() => setIsCalendarOpen(true)}
                            className="w-full h-12 sm:h-14 bg-white border-2 border-green-600 text-green-700 enabled:hover:bg-green-50 text-sm font-bold flex items-center justify-center gap-2.5 rounded-xl shadow-sm"
                          >
                            <CalendarClock className="w-5 h-5" />
                            {selectedSlots.length > 0
                              ? "Edit Dates"
                              : "Open Calendar"}
                          </Button>
                        )}
                      </div>
                    </div>

                    {showSuccess && (
                      <div className="mt-3 flex items-center justify-center gap-1.5 text-xs font-medium text-green-700 animate-in fade-in slide-in-from-top-1">
                        <Check className="h-3.5 w-3.5 shrink-0" />
                        <span>Added to cart</span>
                        <span className="text-gray-300">·</span>
                        <Link
                          href="/cart"
                          className="underline underline-offset-2 hover:text-green-800"
                        >
                          View cart
                        </Link>
                      </div>
                    )}

                    {/* Call Option */}
                    <div
                      data-program-reveal
                      className="mt-8 pt-6 border-t flex flex-col items-center justify-center text-center"
                    >
                      <span className="text-sm text-gray-500 mb-3 bg-white px-3 -mt-9">
                        OR
                      </span>
                      <a
                        href="tel:+12485633561"
                        className="flex items-center gap-2 text-gray-500 hover:text-green-700 transition-colors font-medium cursor-pointer"
                      >
                        <Phone className="w-4 h-4" />
                        Call to Schedule: (248) 563-3561
                      </a>
                    </div>
                  </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Right: Features & Details */}
          <div className="lg:col-span-4 space-y-6">
            <ProgramFeaturesAndDetails
              features={program.features || []}
              details={program.details || []}
            />
          </div>
        </div>
      </div>

      <MobileProgramStickyBar
        targetRef={selectedPackage ? scheduleSectionRef : bookingSectionRef}
        priceLabel={stickyPriceLabel}
        sublabel={selectedDuration || "Junior Private Lessons"}
        ctaLabel={
          selectedPackage ? "Select Dates & Times" : "Select Package & Times"
        }
        showBeforeScroll={Boolean(selectedPackage)}
        enabled={
          isProgramActive &&
          !noOpenTimes &&
          pricingOptions.length > 0 &&
          !isCalendarOpen
        }
      />
    </>
  );
}
