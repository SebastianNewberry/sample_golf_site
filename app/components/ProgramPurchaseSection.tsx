"use client";

import { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { AddToCartButton } from "@/app/components/AddToCartButton";
import { BuyNowButton } from "@/app/components/BuyNowButton";
import { QuantitySelect } from "@/app/components/QuantitySelect";
import { ArrowRight, Calendar, Check, Phone } from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { checkSessionAvailability } from "@/app/actions/cart";
import { useCart } from "@/app/components/cart/CartContext";
import { formatPrice } from "@/lib/utils";
import { useProgramVisibility } from "@/app/components/ProgramVisibilityContext";
import { DisabledActionTooltip } from "@/app/components/DisabledActionTooltip";
import { MobileProgramStickyBar } from "@/app/components/MobileProgramStickyBar";
import {
  getAddToCartButtonClass,
  getBuyNowButtonClass,
} from "@/app/components/program-page-layout";
import { getPurchaseBlockReason } from "@/lib/purchase-availability";
import {
  type SessionDate,
  formatTime12h,
  hasSessionStarted,
  parseLocalDate,
} from "@/lib/session-schedule";

export interface ProgramPurchaseSession {
  id: string;
  name: string;
  startDate?: string | Date;
  isBooked?: boolean;
  schedule?: SessionDate[] | null;
}

type Session = ProgramPurchaseSession;

function CompactMobileSessionSchedule({
  schedule,
}: {
  schedule: SessionDate[];
}) {
  const sorted = [...schedule].sort((a, b) => {
    const dateCmp = a.date.localeCompare(b.date);
    return dateCmp !== 0 ? dateCmp : a.startTime.localeCompare(b.startTime);
  });

  // Merge adjacent slots on the same date (e.g. 09:00-10:00 + 10:00-11:00)
  const slotsByDate = new Map<string, { startTime: string; endTime: string }[]>();
  for (const s of sorted) {
    const existing = slotsByDate.get(s.date) ?? [];
    existing.push({ startTime: s.startTime, endTime: s.endTime });
    slotsByDate.set(s.date, existing);
  }

  const mergedEntries: { dateKey: string; date: Date; timeRange: string }[] = [];
  for (const [dateKey, slots] of slotsByDate.entries()) {
    const ranges: { start: string; end: string }[] = [];
    let curStart = slots[0].startTime;
    let curEnd = slots[0].endTime;
    for (let i = 1; i < slots.length; i++) {
      if (slots[i].startTime === curEnd) {
        curEnd = slots[i].endTime;
      } else {
        ranges.push({ start: curStart, end: curEnd });
        curStart = slots[i].startTime;
        curEnd = slots[i].endTime;
      }
    }
    ranges.push({ start: curStart, end: curEnd });

    const date = parseLocalDate(dateKey);
    for (const r of ranges) {
      mergedEntries.push({
        dateKey,
        date,
        timeRange: `${formatTime12h(r.start)} – ${formatTime12h(r.end)}`,
      });
    }
  }

  const groupsMap = new Map<
    string,
    { day: string; timeRange: string; dates: Date[] }
  >();

  for (const entry of mergedEntries) {
    const dayName = entry.date.toLocaleDateString("en-US", {
      weekday: "long",
      timeZone: "America/New_York",
    });
    const key = `${dayName}-${entry.timeRange}`;
    const group = groupsMap.get(key);
    if (group) {
      group.dates.push(entry.date);
    } else {
      groupsMap.set(key, {
        day: dayName,
        timeRange: entry.timeRange,
        dates: [entry.date],
      });
    }
  }

  const groups = Array.from(groupsMap.values());
  const sessionCount = mergedEntries.length;

  return (
    <div className="lg:hidden mb-4 w-full min-w-0 max-w-full overflow-hidden rounded-xl border border-gray-200 bg-gray-50/80 px-3 py-2.5">
      <div className="flex items-center justify-between gap-2 pb-1.5 mb-1.5 border-b border-gray-200/70">
        <div className="flex items-center gap-1.5 min-w-0">
          <Calendar className="h-3.5 w-3.5 text-green-700 shrink-0" />
          <span className="text-xs font-semibold text-gray-800 truncate">
            Session Schedule
          </span>
        </div>
        <span className="text-[11px] font-medium text-gray-500 shrink-0">
          {sessionCount} {sessionCount === 1 ? "session" : "sessions"}
        </span>
      </div>

      <div className="space-y-1.5 min-w-0">
        {groups.map((group, idx) => {
          const dayLabel = group.dates.length > 1 ? `${group.day}s` : group.day;
          const formattedDates = group.dates
            .map((d) =>
              d.toLocaleDateString("en-US", {
                month: "short",
                day: "numeric",
                timeZone: "America/New_York",
              }),
            )
            .join(", ");

          return (
            <div key={idx} className="min-w-0">
              <p className="text-xs font-medium text-gray-800 leading-snug break-words">
                {dayLabel}
                <span className="text-gray-500 font-normal">
                  {" "}
                  · {group.timeRange}
                </span>
              </p>
              <p className="text-[11px] text-gray-600 leading-relaxed break-words">
                {formattedDates}
              </p>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function isSessionSelectedCheck(sessionId: string): boolean {
  return Boolean(sessionId && sessionId.trim() !== "");
}

function isSessionUnavailable(session: Session): boolean {
  const isStarted = hasSessionStarted(session.schedule, session.startDate);
  return isStarted || (session.isBooked ?? false);
}

function sortSessionsAvailableFirst(sessions: Session[]): Session[] {
  return [...sessions].sort((a, b) => {
    const aUnavailable = isSessionUnavailable(a);
    const bUnavailable = isSessionUnavailable(b);
    if (aUnavailable === bUnavailable) return 0;
    return aUnavailable ? 1 : -1;
  });
}

interface ProgramPurchaseSectionProps {
  programId: string;
  programName: string;
  programPrice: number;
  duration: string;
  sessions: Session[];
  registrationType?: "adult" | "junior";
  showContactButton?: boolean;
  contactPhone?: string;
  selectedSessionId?: string;
  onSessionChange?: (sessionId: string) => void;
}

export function ProgramPurchaseSection({
  programId,
  programName,
  programPrice,
  duration,
  sessions,
  registrationType = "adult",
  showContactButton = false,
  contactPhone = "(248) 563-3561",
  selectedSessionId: controlledSessionId,
  onSessionChange,
}: ProgramPurchaseSectionProps) {
  const [internalSessionId, setInternalSessionId] = useState<string>("");
  const [quantity, setQuantity] = useState(1);
  const [availabilityState, setAvailabilityState] = useState<{
    sessionId: string;
    available: boolean;
    remaining: number;
  } | null>(null);
  const [isCheckingAvailability, setIsCheckingAvailability] = useState(false);
  const [showAdded, setShowAdded] = useState(false);
  const addedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (addedTimerRef.current) window.clearTimeout(addedTimerRef.current);
    };
  }, []);

  const handleAddedToCart = () => {
    setShowAdded(true);
    if (addedTimerRef.current) window.clearTimeout(addedTimerRef.current);
    addedTimerRef.current = window.setTimeout(() => setShowAdded(false), 3000);
  };

  const selectedSession = controlledSessionId ?? internalSessionId;
  const setSelectedSession = onSessionChange ?? setInternalSessionId;

  const { items, isLoading: isCartLoading } = useCart();
  const { isIdActive } = useProgramVisibility();
  const isProgramActive = isIdActive(programId);
  const purchaseSectionRef = useRef<HTMLDivElement>(null);

  // Only treat availability as resolved when it matches the currently selected session
  const availability =
    isSessionSelectedCheck(selectedSession) &&
    availabilityState?.sessionId === selectedSession
      ? availabilityState
      : null;

  // Fetch availability when selected session changes
  useEffect(() => {
    if (!selectedSession || selectedSession.trim() === "") {
      setIsCheckingAvailability(false);
      return;
    }

    let cancelled = false;
    const fetchAvailability = async () => {
      setIsCheckingAvailability(true);
      const result = await checkSessionAvailability(selectedSession);
      if (cancelled) return;
      if (result.success) {
        setAvailabilityState({
          sessionId: selectedSession,
          available: result.available!,
          remaining: result.remaining!,
        });
      }
      setIsCheckingAvailability(false);
    };
    fetchAvailability();
    return () => {
      cancelled = true;
    };
  }, [selectedSession]);

  const hasSessions = sessions.length > 0;
  const allSessionsUnavailable = !hasSessions || sessions.every((s) => isSessionUnavailable(s));
  const isSessionSelected = isSessionSelectedCheck(selectedSession);

  // Calculate if the session is full considering cart items
  const currentInCart =
    items
      .filter((i) => i.programSessionId === selectedSession)
      .reduce((sum, i) => sum + i.quantity, 0) || 0;

  const maxQuantity = availability
    ? Math.max(0, availability.remaining - currentInCart)
    : 0;

  const selectedSessionMeta = sessions.find((s) => s.id === selectedSession);
  const selectedSessionUnavailable = selectedSessionMeta
    ? isSessionUnavailable(selectedSessionMeta)
    : false;

  const isAvailabilityResolved = !isCartLoading && !isCheckingAvailability && availability !== null;
  const isFull = Boolean(isSessionSelected && isAvailabilityResolved && maxQuantity <= 0);
  const isDisabled =
    !isProgramActive ||
    !hasSessions ||
    !isSessionSelected ||
    !isAvailabilityResolved ||
    isFull ||
    selectedSessionUnavailable ||
    allSessionsUnavailable;

  const isQuantityDisabled = isDisabled || maxQuantity <= 0;
  const purchaseBlockReason = getPurchaseBlockReason({
    isProgramActive,
    noSessions: allSessionsUnavailable,
    needsSelection: !isSessionSelected,
  });



  // Reset quantity when session or available spots change
  useEffect(() => {
    if (maxQuantity <= 0) {
      setQuantity(1);
      return;
    }
    setQuantity((prev) => (prev > maxQuantity ? maxQuantity : prev < 1 ? 1 : prev));
  }, [selectedSession, maxQuantity]);

  return (
    <>
      <div ref={purchaseSectionRef} className="scroll-mt-20">
      {/* Price Header */}
      <div className="text-center pb-4 border-b border-gray-100 mb-4">
        <p className="text-5xl font-bold text-green-700">
          ${formatPrice(programPrice)}
        </p>
        <p className="text-sm text-gray-500 mt-1 font-medium">{duration}</p>
      </div>

      {isSessionSelected &&
        selectedSessionMeta?.schedule &&
        selectedSessionMeta.schedule.length > 0 && (
          <CompactMobileSessionSchedule
            schedule={selectedSessionMeta.schedule}
          />
        )}

      <div className="mb-5 w-full min-w-0">
        <div className="flex items-start gap-2 w-full min-w-0">
          <div className="min-w-0 flex-1">
            <label className="block text-sm font-semibold text-gray-700 mb-2">
              Select Session:
            </label>
            <Select
              value={selectedSession}
              onValueChange={setSelectedSession}
              disabled={!isProgramActive || !hasSessions || allSessionsUnavailable}
            >
              <SelectTrigger className="h-11 sm:h-9 w-full min-w-0 touch-manipulation bg-gray-50 focus:ring-2 focus:ring-green-500 focus:border-green-500 focus:bg-white disabled:opacity-50 [&>span]:truncate">
                <SelectValue placeholder={!isProgramActive ? "Program no longer available" : !hasSessions || allSessionsUnavailable ? "No sessions available" : "Choose your dates..."} />
              </SelectTrigger>
              <SelectContent
                collisionPadding={12}
                className="max-w-[calc(100vw-2rem)]"
              >
                {sortSessionsAvailableFirst(sessions).map((session) => {
                  const isStarted = hasSessionStarted(
                    session.schedule,
                    session.startDate,
                  );
                  const isBooked = session.isBooked ?? false;
                  const unavailable = isSessionUnavailable(session);
                  return (
                    <SelectItem
                      key={session.id}
                      value={session.id}
                      disabled={unavailable}
                      className={
                        unavailable
                          ? "py-2.5 sm:py-1.5 text-gray-400 cursor-not-allowed data-[disabled]:pointer-events-auto data-[disabled]:cursor-not-allowed focus:bg-transparent focus:text-gray-400"
                          : "py-2.5 sm:py-1.5"
                      }
                    >
                      {session.name}
                      {isStarted && " (Started)"}
                      {!isStarted && isBooked && " (Sold Out)"}
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
          </div>
          <div className="w-24 shrink-0">
            <label
              htmlFor="quantity"
              className="block text-sm font-semibold text-gray-700 mb-2"
            >
              Quantity:
            </label>
            <QuantitySelect
              inline
              value={quantity}
              onChange={setQuantity}
              maxQuantity={Math.max(maxQuantity, 1)}
              disabled={isQuantityDisabled}
            />
          </div>
        </div>
      </div>

      {isSessionSelected && isAvailabilityResolved && availability && (
        <div
          className={`mb-4 px-3 py-2 rounded-lg border ${
            isFull
              ? "bg-red-50 border-red-300 text-red-700"
              : availability.remaining <= 3
                ? "bg-amber-50 border-amber-300 text-amber-800"
                : "bg-gray-50 border-gray-300 text-gray-800"
          }`}
        >
          <p className="font-semibold text-xs leading-tight">
            {isFull
              ? "Session Full"
              : availability.remaining <= 3
                ? "Limited Availability"
                : "Spots Available"}
          </p>
          <p className="text-[11px] mt-0.5 text-current/80 leading-tight">
            {isFull
              ? currentInCart > 0
                ? `You have ${currentInCart} ${currentInCart === 1 ? "spot" : "spots"} in your cart, which fills the remaining capacity.`
                : "All spots for this session have been booked."
              : `${availability.remaining - currentInCart} ${
                  availability.remaining - currentInCart === 1
                    ? "spot remains"
                    : "spots remain"
                }${currentInCart > 0 ? ` (${currentInCart} in cart)` : ""}`}
          </p>
        </div>
      )}

      <div className="grid grid-cols-2 gap-2.5">
        <DisabledActionTooltip reason={purchaseBlockReason}>
          <AddToCartButton
            programId={programId}
            programSessionId={selectedSession || undefined}
            registrationType={registrationType}
            price={programPrice}
            quantity={quantity}
            onAdded={handleAddedToCart}
            className={`${getAddToCartButtonClass(isDisabled)} ${
              purchaseBlockReason ? "pointer-events-none" : ""
            }`}
            size="sm"
            disabled={isDisabled}
          >
            Add to Cart
          </AddToCartButton>
        </DisabledActionTooltip>

        <DisabledActionTooltip reason={purchaseBlockReason}>
          <BuyNowButton
            programId={programId}
            programSessionId={selectedSession || undefined}
            registrationType={registrationType}
            price={programPrice}
            quantity={quantity}
            className={`${getBuyNowButtonClass(isDisabled)} ${
              purchaseBlockReason ? "pointer-events-none" : ""
            }`}
            size="sm"
            disabled={isDisabled}
          >
            Buy Now
          </BuyNowButton>
        </DisabledActionTooltip>
      </div>

      {showAdded && (
        <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg border border-green-200 bg-green-50/80 px-3 py-2 text-xs animate-in fade-in slide-in-from-top-1">
          <span className="flex items-center gap-1.5 font-medium text-green-800">
            <Check className="h-3.5 w-3.5 text-green-600 shrink-0" />
            Added to cart
          </span>
          <Link
            href="/cart"
            className="inline-flex items-center gap-1 font-semibold text-green-700 hover:text-green-900 transition-colors shrink-0"
          >
            View Cart
            <ArrowRight className="h-3 w-3" />
          </Link>
        </div>
      )}

      {/* Call Option */}
      <div className="mt-8 pt-6 border-t flex flex-col items-center justify-center text-center">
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

      <MobileProgramStickyBar
        targetRef={purchaseSectionRef}
        priceLabel={`$${formatPrice(programPrice)}`}
        sublabel={duration}
        ctaLabel="Select Session"
        enabled={isProgramActive && !allSessionsUnavailable}
      />
    </>
  );
}
