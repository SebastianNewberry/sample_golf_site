"use client";
import { motion, AnimatePresence } from "motion/react";

import { useState, useMemo, useRef, useEffect } from "react";
import {
  CheckCircle2,
  Phone,
  CalendarClock,
  Check,
} from "lucide-react";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useCart } from "@/app/components/cart/CartContext";
import { addToCart } from "@/app/actions/cart";
import {
  programCardImageClass,
  programCardImageContainer,
  programCardImageFrame,
  programPageClientGrid,
} from "@/app/components/program-page-layout";
import { ProgramFeaturesAndDetails } from "@/app/components/ProgramFeaturesAndDetails";
import { SafeHTML } from "@/app/components/SafeHTML";
import { SessionCalendar } from "@/app/components/SessionCalendar";
import {
  SeriesCalendar,
  type SeriesSlot,
  type SlotCapacity,
} from "@/app/components/SeriesCalendar";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { fromZonedTime } from "date-fns-tz";
import {
  formatSlotDateDisplay,
  formatTime12h,
  isUnlimitedCapacity,
  normalizeDateString,
  resolveSlotCapacity,
} from "@/lib/session-schedule";
import type { ProgramSession } from "@/lib/program-types";
import type { PricingOption } from "@/lib/pricing-options";
import type { ProgramDetail } from "@/lib/program-details";
import { PROGRAM_IMAGES, resolveProgramImage } from "@/lib/program-images";
import { ProgramPageTitle } from "@/app/components/ProgramPageTitle";
import { ProgramSidebarHeader } from "@/app/components/ProgramSidebarHeader";
import { ProgramSidebarNav } from "@/app/components/ProgramSidebarNav";
import { useProgramSidebarNav } from "@/lib/use-program-sidebar-nav";
import { SessionSchedulePanel } from "@/app/components/SessionSchedulePanel";
import { DisabledActionTooltip } from "@/app/components/DisabledActionTooltip";
import { MobileProgramStickyBar } from "@/app/components/MobileProgramStickyBar";
import { useProgramVisibility } from "@/app/components/ProgramVisibilityContext";
import {
  NO_SESSIONS_AVAILABLE,
  NOT_ENOUGH_SESSIONS_AVAILABLE,
  PROGRAM_NO_LONGER_AVAILABLE,
} from "@/lib/purchase-availability";

interface DevelopmentalSeriesClientProps {
  program: {
    id: string;
    name: string;
    description: string;
    price: string;
    duration: string;
    schedulingType: string;
    seriesCapacityPerSlot: number | null;
    features: string[] | null;
    details: string | ProgramDetail[] | null;
    pricingOptions: PricingOption[];
    imageUrl: string | null;
  };
  sessions: ProgramSession[];
  slotEnrollmentData: Record<
    string,
    {
      slotDate: string;
      slotStartTime: string;
      slotEndTime: string;
      enrolledCount: number;
    }[]
  >;
  initialSessionId?: string;
}

export function DevelopmentalSeriesClient({
  program,
  sessions,
  slotEnrollmentData,
  initialSessionId,
}: DevelopmentalSeriesClientProps) {
  const router = useRouter();
  const { addItem, isAddingToCart, refreshCart, items } = useCart();

  // Local state
  const [showSuccess, setShowSuccess] = useState(false);
  const [isBuyNowLoading, setIsBuyNowLoading] = useState(false);

  // Package selection state (price & sessionCount derived live from pricingOptions)
  const [selectedPackageId, setSelectedPackageId] = useState<string>("");
  const [selectedSlots, setSelectedSlots] = useState<SeriesSlot[]>([]);
  const [isCalendarOpen, setIsCalendarOpen] = useState(false);
  const bookingSectionRef = useRef<HTMLDivElement>(null);
  const scheduleSectionRef = useRef<HTMLDivElement>(null);
  const successTimerRef = useRef<number | null>(null);
  const { showNav, toggleNav } = useProgramSidebarNav();
  const { isIdActive } = useProgramVisibility();
  const isProgramActive = isIdActive(program.id);

  // Check if a series session still has at least one upcoming slot in America/New_York
  const sessionHasFutureSlots = (sess: ProgramSession): boolean => {
    if (!sess.schedule) return false;
    try {
      const parsed =
        typeof sess.schedule === "string"
          ? JSON.parse(sess.schedule)
          : sess.schedule;
      if (!Array.isArray(parsed)) return false;
      const now = new Date();
      return parsed.some(
        (entry: { date?: string; startTime?: string }) => {
          if (!entry?.date || !entry?.startTime) return false;
          const dt = fromZonedTime(
            `${normalizeDateString(entry.date)} ${entry.startTime}`,
            "America/New_York",
          );
          return !Number.isNaN(dt.getTime()) && dt > now;
        },
      );
    } catch {
      return false;
    }
  };

  // Only select ACTIVE sessions, sorting sessions with upcoming bookable slots first
  const activeSessions = useMemo(() => {
    const active = sessions.filter((s) => s.isActive);
    return [...active].sort((a, b) => {
      const aHas = sessionHasFutureSlots(a);
      const bHas = sessionHasFutureSlots(b);
      if (aHas === bHas) return 0;
      return aHas ? -1 : 1;
    });
  }, [sessions]);

  const [selectedSessionId, setSelectedSessionId] = useState<string>(() => {
    if (
      initialSessionId &&
      activeSessions.some((s) => s.id === initialSessionId)
    ) {
      return initialSessionId;
    }
    return activeSessions[0]?.id ?? "";
  });

  const lastAppliedInitialSessionRef = useRef<string | undefined>(
    initialSessionId,
  );
  const [prunedNotice, setPrunedNotice] = useState<string | null>(null);

  useEffect(() => {
    if (
      initialSessionId &&
      initialSessionId !== lastAppliedInitialSessionRef.current &&
      activeSessions.some((s) => s.id === initialSessionId)
    ) {
      lastAppliedInitialSessionRef.current = initialSessionId;
      setSelectedSessionId(initialSessionId);
      setSelectedSlots([]);
      setPrunedNotice(null);
    } else if (
      activeSessions.length > 0 &&
      !activeSessions.some((s) => s.id === selectedSessionId)
    ) {
      setSelectedSessionId(activeSessions[0].id);
      setSelectedSlots([]);
      setPrunedNotice(null);
    }
  }, [initialSessionId, activeSessions, selectedSessionId]);

  const activeSession = useMemo(() => {
    return (
      activeSessions.find((s) => s.id === selectedSessionId) ??
      activeSessions[0] ??
      null
    );
  }, [activeSessions, selectedSessionId]);

  const lastFocusRefreshRef = useRef(0);

  // Keep availability fresh on window focus, tab visibility return, and when opening the calendar modal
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

  // Parse pricing options (already parsed from server)
  const pricingOptions = useMemo(
    () => program.pricingOptions || [],
    [program.pricingOptions],
  );

  const selectedPackage = useMemo(
    () =>
      pricingOptions.find(
        (p: { id?: string }) => p.id === selectedPackageId,
      ) ?? null,
    [pricingOptions, selectedPackageId],
  );
  const selectedPrice = selectedPackage ? Number(selectedPackage.price) || 0 : 0;
  const selectedSessionCount = selectedPackage
    ? Number(selectedPackage.sessionCount) || 1
    : 1;

  // Reset selected slots if the selected package is removed or its sessionCount changes on refresh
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
      ? `${selectedPackageId}|${selectedSessionCount}`
      : "";
    if (prevPackageSpecRef.current && prevPackageSpecRef.current !== nextSpec) {
      setSelectedSlots([]);
    }
    prevPackageSpecRef.current = nextSpec;
  }, [selectedPackageId, selectedPackage, selectedSessionCount]);

  const stickyPriceLabel = useMemo(() => {
    if (selectedPrice > 0) return `$${selectedPrice}`;
    const prices = pricingOptions
      .map((p: PricingOption) => Number(p.price))
      .filter((n: number) => Number.isFinite(n) && n > 0);
    if (prices.length > 0) return `From $${Math.min(...prices)}`;
    return "Series Packages";
  }, [selectedPrice, pricingOptions]);

  // Max slots based on selected package
  const maxSlots = selectedSessionCount || 1;

  // Re-check "now" every minute so a page left open stops offering times
  // that have already passed.
  const [nowTick, setNowTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setNowTick((t) => t + 1), 60_000);
    return () => clearInterval(id);
  }, []);

  const suppressPruneNoticeRef = useRef(false);

  // Build available slots from the session schedule (DST-safe America/New_York comparison)
  const availableSlots = useMemo<SeriesSlot[]>(() => {
    if (!activeSession?.schedule) return [];

    try {
      const schedule =
        typeof activeSession.schedule === "string"
          ? JSON.parse(activeSession.schedule)
          : activeSession.schedule;

      if (!Array.isArray(schedule)) return [];

      const now = new Date();

      return schedule
        .map(
          (entry: {
            date: string;
            startTime: string;
            endTime: string;
            capacity?: number;
          }) => ({
            date: normalizeDateString(entry.date),
            startTime: entry.startTime,
            endTime: entry.endTime,
            ...(typeof entry.capacity === "number"
              ? { capacity: entry.capacity }
              : {}),
          }),
        )
        .filter((slot) => {
          const slotStart = fromZonedTime(
            `${slot.date} ${slot.startTime}`,
            "America/New_York",
          );
          return !Number.isNaN(slotStart.getTime()) && slotStart > now;
        });
    } catch (e) {
      console.error("Failed to parse session schedule", e);
      return [];
    }
  }, [activeSession, nowTick]);

  // Count how many seats for each slot are already in the user's cart
  const inCartCountBySlot = useMemo<Record<string, number>>(() => {
    const counts: Record<string, number> = {};
    for (const item of items) {
      if (item.programId !== program.id) continue;
      if (activeSession && item.programSessionId && item.programSessionId !== activeSession.id) {
        continue;
      }
      if (!item.metadata) continue;
      try {
        const data = JSON.parse(item.metadata);
        const itemSlots: SeriesSlot[] = Array.isArray(data.slots)
          ? data.slots
          : data.date && data.startTime
            ? [{ date: data.date, startTime: data.startTime, endTime: data.endTime || "" }]
            : [];
        for (const s of itemSlots) {
          if (!s.date || !s.startTime) continue;
          const key = `${normalizeDateString(s.date)}|${s.startTime}`;
          counts[key] = (counts[key] ?? 0) + (item.quantity || 1);
        }
      } catch (e) {
        console.error("Failed to parse cart item metadata", e);
      }
    }
    return counts;
  }, [items, program.id, activeSession]);

  // Build slot capacity map (accounts for per-slot overrides, DB enrollments + items already in user's cart; 0 = unlimited)
  const slotCapacities = useMemo<Record<string, SlotCapacity>>(() => {
    if (!activeSession) return {};

    const enrollments = slotEnrollmentData[activeSession.id] || [];
    const defaultCapacity = resolveSlotCapacity({
      isSeries: true,
      seriesCapacityPerSlot: program.seriesCapacityPerSlot,
      sessionCapacity: activeSession.capacity,
    });

    const result: Record<string, SlotCapacity> = {};

    // Initialize all available slots with 0 enrolled
    for (const slot of availableSlots) {
      const key = `${slot.date}|${slot.startTime}`;
      const slotCap = resolveSlotCapacity({
        slotCapacity: (slot as SeriesSlot & { capacity?: number }).capacity,
        isSeries: true,
        seriesCapacityPerSlot: program.seriesCapacityPerSlot,
        sessionCapacity: activeSession.capacity,
      });
      result[key] = {
        enrolled: 0,
        capacity: slotCap,
        inCart: inCartCountBySlot[key] ?? 0,
      };
    }

    // Overlay actual DB enrollment data (sum across any legacy/normalized date variants)
    for (const enrollment of enrollments) {
      const key = `${normalizeDateString(enrollment.slotDate)}|${enrollment.slotStartTime}`;
      if (result[key]) {
        result[key].enrolled += enrollment.enrolledCount;
      } else {
        result[key] = {
          enrolled: enrollment.enrolledCount,
          capacity: defaultCapacity,
          inCart: inCartCountBySlot[key] ?? 0,
        };
      }
    }

    return result;
  }, [
    activeSession,
    slotEnrollmentData,
    availableSlots,
    program.seriesCapacityPerSlot,
    inCartCountBySlot,
  ]);

  // Prune any selectedSlots that became full or unavailable after a live refresh
  useEffect(() => {
    if (isBuyNowLoading || selectedSlots.length === 0) return;
    const availableKeys = new Set(
      availableSlots.map((s) => `${normalizeDateString(s.date)}|${s.startTime}`),
    );
    const removedLabels: string[] = [];
    const kept = selectedSlots.filter((slot) => {
      const normDate = normalizeDateString(slot.date);
      const key = `${normDate}|${slot.startTime}`;
      const cap = slotCapacities[key];
      const stillOpen =
        availableKeys.has(key) &&
        (!cap ||
          isUnlimitedCapacity(cap.capacity) ||
          cap.enrolled + (cap.inCart ?? 0) < cap.capacity);
      if (!stillOpen) {
        removedLabels.push(
          `${formatSlotDateDisplay(normDate)} at ${formatTime12h(slot.startTime)}`,
        );
      }
      return stillOpen;
    });
    if (kept.length === selectedSlots.length) return;
    // Compute first, then update both pieces of state (no setState inside an updater)
    setSelectedSlots(kept);
    if (!suppressPruneNoticeRef.current) {
      setPrunedNotice(
        `Removed ${removedLabels.join(", ")} because ${removedLabels.length === 1 ? "that slot is" : "those slots are"} now full or unavailable.`,
      );
    }
  }, [availableSlots, slotCapacities, selectedSlots, isBuyNowLoading]);

  // Calculate slots currently in the cart for this active session
  const cartSlots = useMemo<SeriesSlot[]>(() => {
    return items
      .filter(
        (item) =>
          item.programId === program.id &&
          item.registrationType === "junior" &&
          (!activeSession ||
            !item.programSessionId ||
            item.programSessionId === activeSession.id),
      )
      .flatMap((item) => {
        try {
          if (item.metadata) {
            const data = JSON.parse(item.metadata);
            return (data.slots || []).map((s: SeriesSlot) => ({
              ...s,
              date: normalizeDateString(s.date),
            }));
          }
        } catch (e) {
          console.error("Failed to parse cart item metadata", e);
        }
        return [];
      });
  }, [items, program.id, activeSession]);

  const handlePriceSelect = (pkg: PricingOption) => {
    if (successTimerRef.current) window.clearTimeout(successTimerRef.current);
    setShowSuccess(false);
    setPrunedNotice(null);
    setSelectedPackageId(pkg.id);
    setSelectedSlots([]); // Reset selection
  };

  const handleSlotSelect = (slot: SeriesSlot) => {
    const isAlreadySelected = selectedSlots.some(
      (s) => s.date === slot.date && s.startTime === slot.startTime,
    );

    if (isAlreadySelected) {
      handleRemoveSlot(slot);
    } else {
      if (selectedSlots.length < maxSlots) {
        setSelectedSlots([...selectedSlots, slot]);
      }
    }
  };

  const handleRemoveSlot = (slotToRemove: SeriesSlot) => {
    setSelectedSlots(
      selectedSlots.filter(
        (s) =>
          !(
            s.date === slotToRemove.date &&
            s.startTime === slotToRemove.startTime
          ),
      ),
    );
  };

  const submittingRef = useRef(false);

  // Cart Actions
  const handleAddToCart = async () => {
    if (
      submittingRef.current ||
      isAddingToCart ||
      isBuyNowLoading ||
      selectedSlots.length !== maxSlots ||
      !selectedPackage ||
      !activeSession
    ) {
      return;
    }

    submittingRef.current = true;
    const metadata = JSON.stringify({
      packageId: selectedPackage.id,
      slots: selectedSlots.map((s) => ({
        date: s.date,
        startTime: s.startTime,
        endTime: s.endTime,
      })),
      date: selectedSlots[0].date,
      startTime: selectedSlots[0].startTime,
      endTime: selectedSlots[0].endTime,
      count: selectedSlots.length,
      playersCount: 1,
    });

    suppressPruneNoticeRef.current = true;
    try {
      const result = await addItem({
        programId: program.id,
        programSessionId: activeSession.id,
        registrationType: "junior",
        price: selectedPrice,
        metadata,
        quantity: 1,
      });

      if (result.success) {
        setShowSuccess(true);
        setSelectedSlots([]);
        setPrunedNotice(null);
        if (successTimerRef.current) window.clearTimeout(successTimerRef.current);
        successTimerRef.current = window.setTimeout(
          () => setShowSuccess(false),
          4000,
        );
      } else {
        alert(
          result.error ||
            "Could not add to cart — one or more selected slots may now be full.",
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
      !selectedPackage ||
      !activeSession
    ) {
      return;
    }

    submittingRef.current = true;
    setIsBuyNowLoading(true);

    try {
      const metadata = JSON.stringify({
        packageId: selectedPackage.id,
        slots: selectedSlots.map((s) => ({
          date: s.date,
          startTime: s.startTime,
          endTime: s.endTime,
        })),
        date: selectedSlots[0].date,
        startTime: selectedSlots[0].startTime,
        endTime: selectedSlots[0].endTime,
        count: selectedSlots.length,
        playersCount: 1,
      });

      suppressPruneNoticeRef.current = true;
      const result = await addToCart({
        programId: program.id,
        programSessionId: activeSession.id,
        registrationType: "junior",
        price: selectedPrice,
        metadata,
        quantity: 1,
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
            "Could not complete selection — one or more selected slots may now be full.",
        );
        router.refresh();
      }
    } catch (error) {
      suppressPruneNoticeRef.current = false;
      submittingRef.current = false;
      console.error("Error during series buy now:", error);
      setIsBuyNowLoading(false);
      alert("An unexpected error occurred. Please try again.");
      router.refresh();
    }
  };

  // Count slots that still have remaining capacity (accounting for DB enrollments + cart items; 0 = unlimited)
  const bookableSlotsCount = useMemo(() => {
    return availableSlots.filter((slot) => {
      const key = `${slot.date}|${slot.startTime}`;
      const cap = slotCapacities[key];
      if (
        cap &&
        !isUnlimitedCapacity(cap.capacity) &&
        cap.enrolled + (cap.inCart ?? 0) >= cap.capacity
      ) {
        return false;
      }
      return true;
    }).length;
  }, [availableSlots, slotCapacities]);

  const minPackageSessionCount = useMemo(() => {
    if (pricingOptions.length === 0) return Infinity;
    return Math.min(
      ...pricingOptions.map((p: { sessionCount?: number | string }) => {
        const n = Number(p.sessionCount);
        return Number.isFinite(n) && n > 0 ? n : 1;
      }),
    );
  }, [pricingOptions]);

  const noBookableSessions =
    pricingOptions.length === 0 ||
    bookableSlotsCount === 0 ||
    bookableSlotsCount < minPackageSessionCount;

  // Clean up success toast timer on unmount
  useEffect(() => {
    return () => {
      if (successTimerRef.current) window.clearTimeout(successTimerRef.current);
    };
  }, []);

  // Clear stale package selection when switching sessions or when remaining slots drop below package size (wait until modal closes)
  useEffect(() => {
    if (
      !isCalendarOpen &&
      selectedPackageId &&
      (!isProgramActive || noBookableSessions || bookableSlotsCount < maxSlots)
    ) {
      setSelectedPackageId("");
      setSelectedSlots([]);
    }
  }, [
    isCalendarOpen,
    selectedPackageId,
    isProgramActive,
    noBookableSessions,
    bookableSlotsCount,
    maxSlots,
  ]);

  const getPackageBlockReason = (pkg: { sessionCount?: number | string }) => {
    if (!isProgramActive) return PROGRAM_NO_LONGER_AVAILABLE;
    if (bookableSlotsCount === 0) return NO_SESSIONS_AVAILABLE;
    const rawNeeded = Number(pkg.sessionCount);
    const needed = Number.isFinite(rawNeeded) && rawNeeded > 0 ? rawNeeded : 1;
    if (bookableSlotsCount < needed) return NOT_ENOUGH_SESSIONS_AVAILABLE;
    return null;
  };

  const calendarBlockReason = !isProgramActive
    ? PROGRAM_NO_LONGER_AVAILABLE
    : pricingOptions.length === 0 || bookableSlotsCount === 0
      ? NO_SESSIONS_AVAILABLE
      : bookableSlotsCount < minPackageSessionCount
        ? NOT_ENOUGH_SESSIONS_AVAILABLE
        : !selectedPackage
          ? "Select a package above first"
          : bookableSlotsCount < maxSlots
            ? NOT_ENOUGH_SESSIONS_AVAILABLE
            : null;

  return (
    <div className={programPageClientGrid}>
      <SeriesCalendar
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
        programName="Junior Developmental Series"
        slotCapacities={slotCapacities}
        onAddToCart={handleAddToCart}
        onBuyNow={handleBuyNow}
        isAddingToCart={isAddingToCart}
        isBuyNowLoading={isBuyNowLoading}
        showAddedSuccess={showSuccess}
        remainingBookableCount={bookableSlotsCount}
        prunedNotice={prunedNotice}
        onDismissPrunedNotice={() => setPrunedNotice(null)}
      />

      {/* Left Sidebar */}
      <div className="lg:col-span-3 space-y-2">
        <ProgramSidebarHeader
          title="Junior Developmental Series"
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
              schedule={
                noBookableSessions
                  ? []
                  : availableSlots
                      .filter((s) => {
                        const cap = slotCapacities[`${s.date}|${s.startTime}`];
                        return (
                          !cap ||
                          isUnlimitedCapacity(cap.capacity) ||
                          cap.enrolled + (cap.inCart ?? 0) < cap.capacity
                        );
                      })
                      .map((s) => ({
                        date: s.date,
                        startTime: s.startTime,
                        endTime: s.endTime,
                      }))
              }
            />
          </SessionSchedulePanel>
      </div>

      {/* Main Card */}
      <div className="lg:col-span-6">
        <div className="bg-white rounded-xl shadow-lg overflow-hidden">
          <div className="flex flex-col">
            {/* Image */}
            <div className={programCardImageContainer}>
              <div className={programCardImageFrame}>
                <div data-program-reveal className="relative h-full w-full">
                  <Image
                    src={
                      resolveProgramImage(program.imageUrl, program.id) ||
                      PROGRAM_IMAGES.juniorDevelopmentSeries
                    }
                    alt={program.name || "Junior Developmental Series"}
                    fill
                    sizes="(max-width: 1024px) 100vw, 600px"
                    className={programCardImageClass}
                    unoptimized
                    priority
                  />
                </div>
              </div>
            </div>

            {/* Content */}
            <div className="p-6 lg:p-8">
              <ProgramPageTitle
                variant="junior"
                fallback="Junior Developmental Series"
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
                      Our <strong>Junior Developmental Series</strong> is designed
                      for intermediate to advanced junior golfers looking to expand
                      their golf skills and improve on-course play, and for those
                      golfers who aspire to play or are already playing competitive
                      golf.
                    </p>
                    <p className="text-sm text-gray-600 leading-relaxed">
                      The <strong>Junior Developmental Series</strong> builds on
                      principles learned in <strong>Junior Beginner Series</strong>.
                    </p>
                    <p className="text-sm text-gray-600 leading-relaxed">
                      Choose a package below and pick your preferred session dates
                      from the calendar. A personalized improvement plan will be
                      developed for each student based on his or her goals, ability
                      and commitment level.
                    </p>
                  </>
                )}
              </div>

              <div ref={bookingSectionRef} className="scroll-mt-20">
              {activeSessions.length > 1 && (
                <div className="mb-6 w-full sm:max-w-xs">
                  <label className="block text-sm font-semibold text-gray-700 mb-2">
                    Select Series Session:
                  </label>
                  <Select
                    value={activeSession?.id ?? ""}
                    onValueChange={(value) => {
                      setSelectedSessionId(value);
                      setSelectedSlots([]);
                      setPrunedNotice(null);
                    }}
                  >
                    <SelectTrigger className="h-11 sm:h-9 w-full min-w-0 touch-manipulation bg-gray-50 focus:ring-2 focus:ring-green-500 focus:border-green-500 focus:bg-white [&>span]:truncate">
                      <SelectValue placeholder="Choose a series session..." />
                    </SelectTrigger>
                    <SelectContent
                      collisionPadding={12}
                      className="max-w-[calc(100vw-2rem)]"
                    >
                      {activeSessions.map((sess) => {
                        const ended = !sessionHasFutureSlots(sess);
                        return (
                          <SelectItem
                            key={sess.id}
                            value={sess.id}
                            className="py-2.5 sm:py-1.5"
                          >
                            {sess.name}
                            {ended ? " (Ended)" : ""}
                          </SelectItem>
                        );
                      })}
                    </SelectContent>
                  </Select>
                </div>
              )}
              {/* Step 1: Select Package */}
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
              <div className="mb-10">
                <h3 className="text-base font-bold text-gray-800 mb-4 flex items-center gap-2">
                  <span className="w-8 h-8 rounded-full bg-green-100 text-green-700 flex items-center justify-center text-sm font-bold">
                    1
                  </span>
                  Select Series Package
                </h3>

                {pricingOptions.length > 0 ? (
                  <div
                    data-program-reveal
                    className="grid grid-cols-2 md:grid-cols-3 gap-4"
                  >
                    {pricingOptions.map((pkg: PricingOption) => {
                      const packageBlockReason = getPackageBlockReason(pkg);
                      const isUnavailable = Boolean(packageBlockReason);
                      const content = (
                        <button
                          type="button"
                          disabled={isUnavailable}
                          aria-pressed={!isUnavailable && selectedPackageId === pkg.id}
                          onClick={() => {
                            if (!isUnavailable) handlePriceSelect(pkg);
                          }}
                          className={`w-full p-4 rounded-xl border-2 transition-all flex flex-col items-center justify-center text-center gap-1 min-h-[8rem] select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--golf-orange))]/60
                            ${isUnavailable ? "opacity-50 pointer-events-none bg-gray-50 border-gray-200" : "cursor-pointer"}
                            ${
                              !isUnavailable && selectedPackageId === pkg.id
                                ? "bg-[hsl(var(--golf-orange))]/5 border-[hsl(var(--golf-orange))] shadow-sm"
                                : !isUnavailable ? "bg-white border-gray-100 hover:border-green-200 hover:bg-green-50 shadow-sm" : ""
                            }`}
                        >
                          <p className="text-gray-600 font-medium">{pkg.title}</p>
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
                ) : (
                  <p className="text-sm text-gray-500 italic">
                    No pricing options are currently available for this program.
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
                  Select Session Dates
                </h3>

                <div
                  data-program-reveal
                  className="bg-gray-50 rounded-xl p-5 sm:p-6 border border-gray-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 sm:gap-6"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-gray-900">
                        {selectedSlots.length > 0
                          ? `${selectedSlots.length} of ${maxSlots} sessions selected`
                          : "Schedule your session(s)"}
                      </p>
                      <p className="text-xs text-gray-500 mt-1">
                        {calendarBlockReason
                          ? calendarBlockReason
                          : selectedPackage
                            ? "Pick your dates and add to cart or buy now inside the calendar"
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
          features={program.features}
          details={program.details}
        />
      </div>

      <MobileProgramStickyBar
        targetRef={selectedPackage ? scheduleSectionRef : bookingSectionRef}
        priceLabel={stickyPriceLabel}
        sublabel="Junior Developmental Series"
        ctaLabel={
          selectedPackage ? "Select Session Dates" : "Select Package & Dates"
        }
        showBeforeScroll={Boolean(selectedPackage)}
        enabled={
          isProgramActive &&
          !noBookableSessions &&
          pricingOptions.length > 0 &&
          !isCalendarOpen
        }
      />
    </div>
  );
}
