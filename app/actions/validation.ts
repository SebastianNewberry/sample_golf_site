"use server";

import { cookies } from "next/headers";
import {
  checkTimeSlotAvailability,
  isWithinInstructorAvailability,
} from "@/db/queries/bookings";
import { getCartWithItems } from "@/db/queries/cart";
import {
  checkProgramSessionCapacity,
  getProgramById,
  getProgramSessionById,
  getSlotEnrollmentCount,
} from "@/db/queries/programs";
import { fromZonedTime } from "date-fns-tz";
import {
  formatSlotDateDisplay,
  formatTime12h,
  hasSessionStarted,
  normalizeDateString,
  parseSchedule,
} from "@/lib/session-schedule";
import {
  reconcileCartPricing,
  type CartItemForPricing,
  type PriceUpdate,
} from "@/lib/cart-pricing";
import { parseCartMetadata, parsePricingOptions } from "@/lib/pricing-options";

const CART_SESSION_COOKIE = "cart_session_id";

export interface ValidationItemError {
  itemId: string;
  programName: string;
  message: string;
}

export interface ValidationResult {
  valid: boolean;
  error?: string;
  errors?: Record<string, string>;
  itemErrors?: ValidationItemError[];
  priceUpdates?: PriceUpdate[];
}

interface NormalizedSlot {
  date: string;
  startTime: string;
  endTime: string;
}

function parseSlotsFromMetadata(metadata?: string | null): NormalizedSlot[] {
  if (!metadata) return [];
  const slotData = JSON.parse(metadata) as {
    slots?: Array<{ date?: string; startTime?: string; endTime?: string }>;
    date?: string;
    startTime?: string;
    endTime?: string;
  };
  const raw = Array.isArray(slotData.slots)
    ? slotData.slots
    : slotData.date
      ? [slotData]
      : [];

  return raw
    .filter((s) => s.date && s.startTime && s.endTime)
    .map((s) => ({
      date: normalizeDateString(String(s.date)),
      startTime: String(s.startTime),
      endTime: String(s.endTime),
    }));
}

export async function validateCartAvailability(
  passedItems?: CartItemForPricing[],
  excludeCheckoutId?: string,
): Promise<ValidationResult> {
  // Always prefer authoritative server DB cart items from cookie to prevent
  // stale or tampered client-side cart state from bypassing validation.
  let items: CartItemForPricing[] = [];
  const cookieStore = await cookies();
  const sessionId = cookieStore.get(CART_SESSION_COOKIE)?.value;

  if (sessionId) {
    const dbCart = await getCartWithItems(sessionId);
    if (dbCart) {
      items = dbCart.items;
    } else if (passedItems && passedItems.length > 0) {
      return {
        valid: false,
        error: "Your cart is empty or has expired. Please review your cart.",
      };
    }
  } else if (passedItems) {
    items = passedItems;
  }

  const errors: Record<string, string> = {};
  const itemErrors: ValidationItemError[] = [];
  let isValid = true;
  let priceUpdates: PriceUpdate[] = [];

  const addError = (itemId: string, programName: string, message: string) => {
    isValid = false;
    if (!errors[itemId]) {
      errors[itemId] = message;
      itemErrors.push({ itemId, programName, message });
    }
  };

  const programCache = new Map<
    string,
    Awaited<ReturnType<typeof getProgramById>>
  >();

  const getCachedProgram = async (programId: string) => {
    let programData = programCache.get(programId);
    if (programData === undefined) {
      programData = await getProgramById(programId);
      programCache.set(programId, programData);
    }
    return programData;
  };

  if (items.length > 0) {
    const reconcileResult = await reconcileCartPricing(items);
    priceUpdates = reconcileResult.priceUpdates;

    for (const [itemId, message] of Object.entries(reconcileResult.errors)) {
      const matched = items.find((i) => i.id === itemId);
      const programData = matched
        ? await getCachedProgram(matched.programId)
        : null;
      addError(itemId, programData?.name || "Program", message);
    }
  }

  // Aggregate total requested quantities in the cart per session/slot
  const requestedBySessionId = new Map<string, number>();
  const requestedBySeriesSlot = new Map<string, number>();

  for (const item of items) {
    const qty = Math.max(1, Math.floor(Number(item.quantity) || 1));
    const programData = await getCachedProgram(item.programId);
    const isSeries = programData?.schedulingType === "series";

    if (isSeries && item.programSessionId && item.metadata) {
      try {
        const slots = parseSlotsFromMetadata(item.metadata);
        for (const slot of slots) {
          const key = `${item.programSessionId}|${slot.date}|${slot.startTime}`;
          requestedBySeriesSlot.set(
            key,
            (requestedBySeriesSlot.get(key) ?? 0) + qty,
          );
        }
      } catch {
        // Handled in main loop
      }
    } else if (item.programSessionId && !isSeries) {
      requestedBySessionId.set(
        item.programSessionId,
        (requestedBySessionId.get(item.programSessionId) ?? 0) + qty,
      );
    }
  }

  // Track private instruction time ranges across ALL items in this cart (adult & junior)
  // to prevent intra-cart overlapping private lessons.
  const seenPrivateIntervals: Array<{
    itemId: string;
    programName: string;
    startDate: Date;
    endDate: Date;
    date: string;
    startTime: string;
  }> = [];

  const now = new Date();

  for (const item of items) {
    if (errors[item.id]) continue;

    const qty = Math.max(1, Math.floor(Number(item.quantity) || 1));
    const programData = await getCachedProgram(item.programId);
    const programName = programData?.name || "This program";

    if (!programData || !programData.isActive) {
      addError(
        item.id,
        programName,
        `${programName} is no longer available. Please remove it from your cart.`,
      );
      continue;
    }

    const isSeries = programData.schedulingType === "series";
    const isAppointment =
      !isSeries &&
      (programData.schedulingType === "appointment" ||
        programData.type === "private" ||
        programData.type === "junior_private" ||
        programData.id === "f89b62ee-ffda-421d-a525-8bd2a580f24e" ||
        programData.id === "754bf4be-0ef6-4123-b5ff-b107e03c2f10" ||
        (Boolean(item.metadata) && !item.programSessionId));

    if (isSeries) {
      if (!item.programSessionId) {
        addError(
          item.id,
          programName,
          `${programName} is missing session details. Please remove it and re-add from the program page.`,
        );
        continue;
      }

      const session = await getProgramSessionById(item.programSessionId);
      if (!session || !session.isActive) {
        addError(
          item.id,
          programName,
          `${programName} is no longer active. Please remove it from your cart.`,
        );
        continue;
      }

      const sessionSchedule = parseSchedule(session.schedule) ?? [];
      const capacity =
        programData.seriesCapacityPerSlot != null
          ? programData.seriesCapacityPerSlot
          : session.capacity;

      try {
        const slots = parseSlotsFromMetadata(item.metadata);
        if (slots.length === 0) {
          addError(
            item.id,
            programName,
            `${programName} has no dates selected. Please remove it and re-select your dates.`,
          );
          continue;
        }

        // Reject duplicate slots within the same package
        const seenInItem = new Set<string>();
        let hasDuplicate = false;
        for (const slot of slots) {
          const dupKey = `${slot.date}|${slot.startTime}`;
          if (seenInItem.has(dupKey)) {
            hasDuplicate = true;
            addError(
              item.id,
              programName,
              `${programName} contains duplicate bookings for ${formatSlotDateDisplay(slot.date)} at ${formatTime12h(slot.startTime)}. Please remove it and re-select unique dates.`,
            );
            break;
          }
          seenInItem.add(dupKey);
        }
        if (hasDuplicate) continue;

        for (const slot of slots) {
          const existsInSchedule = sessionSchedule.some(
            (s) =>
              normalizeDateString(s.date) === slot.date &&
              s.startTime === slot.startTime &&
              s.endTime === slot.endTime,
          );
          if (!existsInSchedule) {
            addError(
              item.id,
              programName,
              `${programName} on ${formatSlotDateDisplay(slot.date)} at ${formatTime12h(slot.startTime)} is no longer on the schedule. Please remove it from your cart.`,
            );
            break;
          }

          const slotStart = fromZonedTime(
            `${slot.date} ${slot.startTime}`,
            "America/New_York",
          );
          if (slotStart <= now) {
            addError(
              item.id,
              programName,
              `${programName} on ${formatSlotDateDisplay(slot.date)} at ${formatTime12h(slot.startTime)} has already started. Please remove it from your cart.`,
            );
            break;
          }

          const enrolledCount = await getSlotEnrollmentCount(
            item.programSessionId,
            slot.date,
            slot.startTime,
          );
          const slotKey = `${item.programSessionId}|${slot.date}|${slot.startTime}`;
          const requestedCount = requestedBySeriesSlot.get(slotKey) ?? qty;

          if (enrolledCount >= capacity) {
            addError(
              item.id,
              programName,
              `${programName} on ${formatSlotDateDisplay(slot.date)} at ${formatTime12h(slot.startTime)} is now full (${capacity}/${capacity} spots taken). Please remove it from your cart or choose another time.`,
            );
            break;
          } else if (enrolledCount + requestedCount > capacity) {
            const spotsLeft = Math.max(0, capacity - enrolledCount);
            addError(
              item.id,
              programName,
              `Only ${spotsLeft} ${spotsLeft === 1 ? "spot is" : "spots are"} left for ${programName} on ${formatSlotDateDisplay(slot.date)} at ${formatTime12h(slot.startTime)}, but your cart requests ${requestedCount}.`,
            );
            break;
          }
        }
      } catch (e) {
        console.error("Error parsing series metadata during validation", e);
        addError(
          item.id,
          programName,
          `${programName} has invalid schedule data. Please remove it and re-add.`,
        );
      }
      continue;
    }

    if (isAppointment) {
      if (!item.metadata) {
        addError(
          item.id,
          programName,
          `${programName} is missing a selected time slot. Please remove it and re-add.`,
        );
        continue;
      }

      try {
        const meta = parseCartMetadata(item.metadata);
        const options = parsePricingOptions(programData.pricingOptions);
        const matchedOption =
          typeof meta.packageId === "string"
            ? options.find((o) => o.id === meta.packageId)
            : undefined;
        const isOnCourse = Boolean(meta.isOnCourse || matchedOption?.isOnCourse);
        if (!isOnCourse && matchedOption) {
          const maxPlayers = Number(matchedOption.playersCount) || 1;
          if (qty > maxPlayers) {
            addError(
              item.id,
              programName,
              `${programName} is limited to ${maxPlayers} ${maxPlayers === 1 ? "player" : "players"} per booking.`,
            );
            continue;
          }
        }

        const slots = parseSlotsFromMetadata(item.metadata);
        if (slots.length === 0) {
          addError(
            item.id,
            programName,
            `${programName} has no time slots selected. Please remove it from your cart.`,
          );
          continue;
        }

        const itemRegType = (item as { registrationType?: string })
          .registrationType;
        const availType: "adult" | "junior" =
          itemRegType === "junior" ||
          programData.type === "junior" ||
          programData.type === "junior_private" ||
          programData.id === "754bf4be-0ef6-4123-b5ff-b107e03c2f10"
            ? "junior"
            : "adult";

        for (const slot of slots) {
          const startDate = fromZonedTime(
            `${slot.date} ${slot.startTime}`,
            "America/New_York",
          );
          const endDate = fromZonedTime(
            `${slot.date} ${slot.endTime}`,
            "America/New_York",
          );
          const timeStr = `${formatSlotDateDisplay(slot.date)} at ${formatTime12h(slot.startTime)}`;

          if (
            Number.isNaN(startDate.getTime()) ||
            Number.isNaN(endDate.getTime()) ||
            endDate <= startDate
          ) {
            addError(
              item.id,
              programName,
              `${programName} has an invalid time slot (${timeStr}). Please remove it from your cart.`,
            );
            break;
          }

          if (startDate <= now) {
            addError(
              item.id,
              programName,
              `${programName} on ${timeStr} has already passed. Please remove it from your cart and select a future time.`,
            );
            break;
          }

          const withinAvailability = await isWithinInstructorAvailability(
            availType,
            slot.date,
            slot.startTime,
            slot.endTime,
          );
          if (!withinAvailability) {
            addError(
              item.id,
              programName,
              `${programName} on ${timeStr} is no longer within instructor availability. Please remove it from your cart and select another time.`,
            );
            break;
          }

          // Check overlap with earlier private slots in the same cart (including Adult vs Junior)
          const intraConflict = seenPrivateIntervals.find(
            (seen) => seen.startDate < endDate && seen.endDate > startDate,
          );
          if (intraConflict) {
            addError(
              item.id,
              programName,
              `${programName} on ${timeStr} overlaps with another private instruction slot in your cart. Please remove one of the conflicting times.`,
            );
            break;
          }

          const availability = await checkTimeSlotAvailability(
            startDate,
            endDate,
            undefined,
            excludeCheckoutId,
          );

          if (!availability.available) {
            addError(
              item.id,
              programName,
              `${programName} on ${timeStr} is no longer available — this time has already been booked. Please remove it from your cart and select another time.`,
            );
            break;
          }

          seenPrivateIntervals.push({
            itemId: item.id,
            programName,
            startDate,
            endDate,
            date: slot.date,
            startTime: slot.startTime,
          });
        }
      } catch (e) {
        console.error("Error parsing private metadata during validation", e);
        addError(
          item.id,
          programName,
          `${programName} has invalid booking data. Please remove it from your cart.`,
        );
      }
      continue;
    }

    // Group session capacity
    if (item.programSessionId) {
      const session = await getProgramSessionById(item.programSessionId);
      if (!session || !session.isActive) {
        addError(
          item.id,
          programName,
          `${programName} session is no longer available. Please remove it from your cart.`,
        );
        continue;
      }

      if (hasSessionStarted(session.schedule, session.startDate, now)) {
        addError(
          item.id,
          programName,
          `${programName} (${session.name}) has already started. Please remove it from your cart.`,
        );
        continue;
      }

      const capacityCheck = await checkProgramSessionCapacity(
        item.programSessionId,
        excludeCheckoutId,
      );
      const requestedCount =
        requestedBySessionId.get(item.programSessionId) ?? qty;

      if (!capacityCheck.available || capacityCheck.remaining <= 0) {
        addError(
          item.id,
          programName,
          `${programName} (${session.name}) is now full. Please remove it from your cart or select another session.`,
        );
      } else if (requestedCount > capacityCheck.remaining) {
        addError(
          item.id,
          programName,
          `Only ${capacityCheck.remaining} ${capacityCheck.remaining === 1 ? "spot is" : "spots are"} available for ${programName} (${session.name}), but your cart requests ${requestedCount}.`,
        );
      }
    }
  }

  return {
    valid: isValid,
    errors: isValid ? undefined : errors,
    itemErrors: isValid ? undefined : itemErrors,
    error: isValid
      ? undefined
      : itemErrors.length === 1
        ? itemErrors[0].message
        : "One or more items in your cart are no longer available. Please review your cart.",
    priceUpdates: priceUpdates.length > 0 ? priceUpdates : undefined,
  };
}
