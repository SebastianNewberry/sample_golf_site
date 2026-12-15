"use client";
import { motion, AnimatePresence } from "motion/react";

import { useState, useMemo, useRef } from "react";
import {
  CheckCircle2,
  Phone,
  CalendarClock,
  Clock,
  Users,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCart } from "@/app/components/cart/CartContext";
import { addToCart } from "@/app/actions/cart";
import { CreditCard, ShoppingCart, Check } from "lucide-react";
import {
  CartButtonLabel,
  type CartButtonStatus,
} from "@/app/components/CartButtonLabel";
import {
  getAddToCartButtonClass,
  getBuyNowButtonClass,
  programCardImageClass,
  programCardImageContainer,
  programCardImageFrame,
  programPageClientGrid,
} from "@/app/components/program-page-layout";
import { ProgramFeaturesAndDetails } from "@/app/components/ProgramFeaturesAndDetails";
import { SessionCalendar } from "@/app/components/SessionCalendar";
import {
  SeriesCalendar,
  type SeriesSlot,
  type SlotCapacity,
} from "@/app/components/SeriesCalendar";
import { Button } from "@/components/ui/button";
import { format } from "date-fns";
import { normalizeDateString } from "@/lib/session-schedule";
import { ProgramSession } from "@/db/schema";
import { ProgramPageTitle } from "@/app/components/ProgramPageTitle";
import { ProgramSidebarHeader } from "@/app/components/ProgramSidebarHeader";
import { ProgramSidebarNav } from "@/app/components/ProgramSidebarNav";
import { useProgramSidebarNav } from "@/lib/use-program-sidebar-nav";
import { SessionSchedulePanel } from "@/app/components/SessionSchedulePanel";
import { DisabledActionTooltip } from "@/app/components/DisabledActionTooltip";
import { MobileProgramStickyBar } from "@/app/components/MobileProgramStickyBar";
import { useProgramVisibility } from "@/app/components/ProgramVisibilityContext";
import {
  getPurchaseBlockReason,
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
    details: string | any[] | null;
    pricingOptions: any[];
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
}

export function DevelopmentalSeriesClient({
  program,
  sessions,
  slotEnrollmentData,
}: DevelopmentalSeriesClientProps) {
  const router = useRouter();
  const { addItem, isAddingToCart, refreshCart } = useCart();

  // Local state
  const [showSuccess, setShowSuccess] = useState(false);
  const [isBuyNowLoading, setIsBuyNowLoading] = useState(false);

  // Package selection state
  const [selectedPackageId, setSelectedPackageId] = useState<string>("");
  const [selectedPrice, setSelectedPrice] = useState<number>(0);
  const [selectedSessionCount, setSelectedSessionCount] = useState<number>(1);
  const [selectedSlots, setSelectedSlots] = useState<SeriesSlot[]>([]);
  const [isCalendarOpen, setIsCalendarOpen] = useState(false);
  const bookingSectionRef = useRef<HTMLDivElement>(null);
  const { showNav, toggleNav } = useProgramSidebarNav();
  const { isIdActive } = useProgramVisibility();
  const isProgramActive = isIdActive(program.id);

  // Only select an ACTIVE session (never fall back to an inactive session!)
  const activeSession = useMemo(() => {
    return sessions.find((s) => s.isActive) ?? null;
  }, [sessions]);

  const { items } = useCart();

  // Parse pricing options (already parsed from server)
  const pricingOptions = program.pricingOptions || [];

  const stickyPriceLabel = useMemo(() => {
    if (selectedPrice > 0) return `$${selectedPrice}`;
    const prices = pricingOptions
      .map((p: any) => Number(p.price))
      .filter((n: number) => Number.isFinite(n) && n > 0);
    if (prices.length > 0) return `From $${Math.min(...prices)}`;
    return "Series Packages";
  }, [selectedPrice, pricingOptions]);

  // Max slots based on selected package
  const maxSlots = selectedSessionCount || 1;

  // Helper to get current EST time
  const getNowEST = () => {
    const d = new Date();
    const estString = d.toLocaleString("en-US", {
      timeZone: "America/New_York",
    });
    return new Date(estString);
  };

  // Build available slots from the session schedule
  const availableSlots = useMemo<SeriesSlot[]>(() => {
    if (!activeSession?.schedule) return [];

    try {
      const schedule =
        typeof activeSession.schedule === "string"
          ? JSON.parse(activeSession.schedule)
          : activeSession.schedule;

      if (!Array.isArray(schedule)) return [];

      const nowEST = getNowEST();

      return schedule
        .map(
          (entry: { date: string; startTime: string; endTime: string }) => ({
            date: normalizeDateString(entry.date),
            startTime: entry.startTime,
            endTime: entry.endTime,
          }),
        )
        .filter((slot) => {
          // Filter out past slots
          const [y, m, d] = slot.date.split("-").map(Number);
          const slotDate = new Date(y, m - 1, d);
          const [h, min] = slot.startTime.split(":").map(Number);
          slotDate.setHours(h, min, 0, 0);
          return slotDate > nowEST;
        });
    } catch (e) {
      console.error("Failed to parse session schedule", e);
      return [];
    }
  }, [activeSession]);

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

  // Build slot capacity map (accounts for DB enrollments + items already in user's cart)
  const slotCapacities = useMemo<Record<string, SlotCapacity>>(() => {
    if (!activeSession) return {};

    const enrollments = slotEnrollmentData[activeSession.id] || [];
    const capacity =
      program.seriesCapacityPerSlot != null
        ? program.seriesCapacityPerSlot
        : activeSession.capacity;

    const result: Record<string, SlotCapacity> = {};

    // Initialize all available slots with 0 enrolled
    for (const slot of availableSlots) {
      const key = `${slot.date}|${slot.startTime}`;
      result[key] = {
        enrolled: 0,
        capacity,
        inCart: inCartCountBySlot[key] ?? 0,
      };
    }

    // Overlay actual DB enrollment data
    for (const enrollment of enrollments) {
      const key = `${normalizeDateString(enrollment.slotDate)}|${enrollment.slotStartTime}`;
      if (result[key]) {
        result[key].enrolled = enrollment.enrolledCount;
      } else {
        result[key] = {
          enrolled: enrollment.enrolledCount,
          capacity,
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

  // Calculate slots currently in the cart for this program
  const cartSlots = useMemo<SeriesSlot[]>(() => {
    return items
      .filter(
        (item) =>
          item.programId === program.id && item.registrationType === "junior",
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
  }, [items, program.id]);

  const handlePriceSelect = (pkg: any) => {
    setSelectedPackageId(pkg.id);
    setSelectedPrice(Number(pkg.price));
    setSelectedSessionCount(Number(pkg.sessionCount) || 1);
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

  // Cart Actions
  const handleAddToCart = async () => {
    if (
      isAddingToCart ||
      selectedSlots.length !== maxSlots ||
      !selectedPackageId ||
      !activeSession
    ) {
      return;
    }

    const metadata = JSON.stringify({
      packageId: selectedPackageId,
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
      setTimeout(() => setShowSuccess(false), 3000);
    } else {
      alert(
        result.error ||
          "Could not add to cart — one or more selected slots may now be full.",
      );
      router.refresh();
    }
  };

  const handleBuyNow = async () => {
    if (
      isAddingToCart ||
      selectedSlots.length !== maxSlots ||
      !selectedPackageId ||
      !activeSession
    ) {
      return;
    }

    setIsBuyNowLoading(true);

    const metadata = JSON.stringify({
      packageId: selectedPackageId,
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

    const result = await addToCart({
      programId: program.id,
      programSessionId: activeSession.id,
      registrationType: "junior",
      price: selectedPrice,
      metadata,
      quantity: 1,
    });

    if (result.success) {
      await refreshCart();
      router.push("/cart");
    } else {
      setIsBuyNowLoading(false);
      alert(
        result.error ||
          "Could not complete selection — one or more selected slots may now be full.",
      );
      router.refresh();
    }
  };

  // Count slots that still have remaining capacity (accounting for DB enrollments + cart items)
  const bookableSlotsCount = useMemo(() => {
    return availableSlots.filter((slot) => {
      const key = `${slot.date}|${slot.startTime}`;
      const cap = slotCapacities[key];
      if (cap && cap.enrolled + (cap.inCart ?? 0) >= cap.capacity) return false;
      return true;
    }).length;
  }, [availableSlots, slotCapacities]);

  const noBookableSessions = bookableSlotsCount === 0;

  const getPackageBlockReason = (pkg: { sessionCount?: number | string }) => {
    if (!isProgramActive) return PROGRAM_NO_LONGER_AVAILABLE;
    if (noBookableSessions) return NO_SESSIONS_AVAILABLE;
    const needed = Number(pkg.sessionCount) || 1;
    if (bookableSlotsCount < needed) return NOT_ENOUGH_SESSIONS_AVAILABLE;
    return null;
  };

  const calendarBlockReason = !isProgramActive
    ? PROGRAM_NO_LONGER_AVAILABLE
    : noBookableSessions
      ? NO_SESSIONS_AVAILABLE
      : !selectedPackageId
        ? "Please select a package above first"
        : bookableSlotsCount < maxSlots
          ? NOT_ENOUGH_SESSIONS_AVAILABLE
          : null;

  const purchaseBlockReason =
    selectedPackageId && !noBookableSessions && bookableSlotsCount < maxSlots
      ? NOT_ENOUGH_SESSIONS_AVAILABLE
      : getPurchaseBlockReason({
          isProgramActive,
          noSessions: noBookableSessions,
          needsSelection: selectedSlots.length < maxSlots || !selectedPackageId,
          selectionLabel: selectedPackageId
            ? "Please select your session dates first"
            : "Please select a package above first",
        });
  const addToCartStatus: CartButtonStatus = isAddingToCart
    ? "adding"
    : showSuccess
      ? "success"
      : "idle";
  // Selected slots are cleared after a successful add; keep the success state visible until it times out.
  const cartBlockReason = addToCartStatus === "idle" ? purchaseBlockReason : null;

  return (
    <div className={programPageClientGrid}>
      <SeriesCalendar
        open={isCalendarOpen}
        onOpenChange={setIsCalendarOpen}
        availableSlots={availableSlots}
        onSelectSlot={handleSlotSelect}
        onRemoveSlot={handleRemoveSlot}
        selectedSlots={selectedSlots}
        maxSlots={maxSlots}
        inCartSlots={cartSlots}
        programName="Junior Developmental Series"
        slotCapacities={slotCapacities}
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
              schedule={availableSlots
                .filter((s) => {
                  const cap = slotCapacities[`${s.date}|${s.startTime}`];
                  return !cap || cap.enrolled + (cap.inCart ?? 0) < cap.capacity;
                })
                .map((s) => ({
                  date: s.date,
                  startTime: s.startTime,
                  endTime: s.endTime,
                }))}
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
                <div data-program-reveal className="h-full w-full">
                  <img
                    src="/junior_development_series.gif"
                    alt="Junior Developmental Series"
                    className={programCardImageClass}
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
                <p className="text-sm text-gray-600 leading-relaxed">
                  Our <strong>Junior Developmental Series</strong> is designed
                  for intermediate to advanced junior golfers looking to expand
                  their golf skills and improve on-course play, and for those
                  players who aspire to play or are already playing competitive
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
              </div>

              <div ref={bookingSectionRef} className="scroll-mt-20">
              {/* Step 1: Select Package */}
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
                    {pricingOptions.map((pkg: any) => {
                      const packageBlockReason = getPackageBlockReason(pkg);
                      const isUnavailable = Boolean(packageBlockReason);
                      const content = (
                        <div
                          onClick={() => {
                            if (!isUnavailable) handlePriceSelect(pkg);
                          }}
                          className={`p-4 rounded-xl border-2 transition-all flex flex-col items-center justify-center text-center gap-1 min-h-[8rem]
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
                            {pkg.sessionCount === 1
                              ? "Single Session"
                              : `${pkg.sessionCount} Sessions`}
                          </p>
                        </div>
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

              {/* Step 2 & 3: Schedule & Checkout */}
              <div className="bg-white border-t pt-8">
                <div className="flex flex-col md:flex-row gap-8 items-start">
                  {/* Step 2: Schedule */}
                  <div className="flex-1 w-full">
                    <h3 className="text-base font-bold text-gray-800 mb-4 flex items-center gap-2">
                      <span className="w-8 h-8 rounded-full bg-green-100 text-green-700 flex items-center justify-center text-sm font-bold">
                        2
                      </span>
                      Select Session Dates
                    </h3>

                    <div
                      data-program-reveal
                      className="bg-gray-50 rounded-xl p-6 border border-gray-100 h-full flex flex-col justify-center"
                    >
                      <div className="flex items-center gap-4 mb-6">
                        <div className="flex-1">
                          <p className="text-sm font-medium text-gray-900">
                            {selectedSlots.length > 0
                              ? `${selectedSlots.length} of ${maxSlots} sessions selected`
                              : "Schedule your session(s)"}
                          </p>
                          <p className="text-xs text-gray-500 mt-1">
                            {selectedPackageId
                              ? "Ready to schedule"
                              : "Select a package above first"}
                          </p>
                        </div>
                        {selectedSlots.length >= maxSlots && (
                          <CheckCircle2 className="w-6 h-6 text-green-600" />
                        )}
                      </div>

                      {calendarBlockReason ? (
                        <DisabledActionTooltip reason={calendarBlockReason}>
                          <Button
                            className="w-full h-14 bg-white border-2 border-gray-200 text-gray-400 pointer-events-none text-sm font-bold flex items-center justify-center gap-3 rounded-xl shadow-sm"
                            disabled
                          >
                            <CalendarClock className="w-6 h-6" />
                            Open Calendar
                          </Button>
                        </DisabledActionTooltip>
                      ) : (
                        <Button
                          onClick={() => setIsCalendarOpen(true)}
                          className="w-full h-14 bg-white border-2 border-green-600 text-green-700 enabled:hover:bg-green-50 text-sm font-bold flex items-center justify-center gap-3 rounded-xl shadow-sm"
                        >
                          <CalendarClock className="w-6 h-6" />
                          {selectedSlots.length > 0
                            ? "Edit Dates"
                            : "Open Calendar"}
                        </Button>
                      )}
                    </div>
                  </div>

                  {/* Step 3: Buy */}
                  <div className="flex-1 w-full">
                    <h3 className="text-base font-bold text-gray-800 mb-4 flex items-center gap-2">
                      <span className="w-8 h-8 rounded-full bg-green-100 text-green-700 flex items-center justify-center text-sm font-bold">
                        3
                      </span>
                      Checkout
                    </h3>

                    <div data-program-reveal className="space-y-2.5">
                      <div className="grid grid-cols-2 gap-2.5">
                        <DisabledActionTooltip reason={cartBlockReason}>
                          <button
                            disabled={Boolean(cartBlockReason) || isBuyNowLoading || isAddingToCart}
                            onClick={handleAddToCart}
                            aria-busy={isAddingToCart}
                            className={`${getAddToCartButtonClass(
                              Boolean(cartBlockReason) ||
                                isBuyNowLoading ||
                                isAddingToCart,
                            )} ${cartBlockReason ? "pointer-events-none" : ""}`}
                          >
                            Add to Cart
                          </button>
                        </DisabledActionTooltip>

                        <DisabledActionTooltip reason={cartBlockReason}>
                          <button
                            disabled={Boolean(purchaseBlockReason) || isBuyNowLoading}
                            onClick={handleBuyNow}
                            className={`${getBuyNowButtonClass(
                              Boolean(purchaseBlockReason) || isBuyNowLoading,
                            )} ${cartBlockReason ? "pointer-events-none" : ""}`}
                          >
                            Buy Now
                          </button>
                        </DisabledActionTooltip>
                      </div>

                      {showSuccess && (
                        <div className="flex items-center justify-center gap-1.5 text-xs font-medium text-green-700 animate-in fade-in slide-in-from-top-1">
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
                    </div>
                  </div>
                </div>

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
        targetRef={bookingSectionRef}
        priceLabel={stickyPriceLabel}
        sublabel="Junior Developmental Series"
        ctaLabel="Select Package & Dates"
        enabled={isProgramActive && !noBookableSessions && pricingOptions.length > 0}
      />
    </div>
  );
}
