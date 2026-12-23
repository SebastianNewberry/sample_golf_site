"use server";

import { cookies } from "next/headers";
import {
  checkTimeSlotAvailability,
  isWithinInstructorAvailability,
} from "@/db/queries/bookings";
import { getCartWithItems } from "@/db/queries/cart";
import { getCheckoutSessionByCheckoutId } from "@/db/queries/checkout-sessions";
import { getGiftCardById } from "@/db/queries/gift-cards";
import { getPromoCodeById } from "@/db/queries/promo-codes";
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
  isUnlimitedCapacity,
  normalizeDateString,
  parseSchedule,
  resolveSlotCapacity,
  zonedSlotTimeToUtc,
} from "@/lib/session-schedule";
import {
  reconcileCartPricing,
  type CartItemForPricing,
  type PriceUpdate,
} from "@/lib/cart-pricing";
import {
  cartItemLineTotal,
  parseCartMetadata,
  parsePricingOptions,
} from "@/lib/pricing-options";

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

  if (!sessionId) {
    if (passedItems && passedItems.length > 0) {
      return {
        valid: false,
        error: "Your cart session has expired or is empty. Please review your cart.",
      };
    }
    return { valid: true };
  }

  const dbCart = await getCartWithItems(sessionId);
  if (!dbCart || dbCart.items.length === 0) {
    if (passedItems && passedItems.length > 0) {
      return {
        valid: false,
        error: "Your cart is empty or has already been checked out. Please review your cart.",
      };
    }
    return { valid: true };
  }

  items = dbCart.items;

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
        "This program is no longer available.",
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
          "This session is no longer available.",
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

        // The package may have been edited (number of classes) since it was added
        const seriesMeta = parseCartMetadata(item.metadata);
        if (typeof seriesMeta.packageId === "string" && seriesMeta.packageId) {
          const seriesOption = parsePricingOptions(programData.pricingOptions).find(
            (o) => o.id === seriesMeta.packageId,
          );
          if (!seriesOption) {
            addError(
              item.id,
              programName,
              `The ${programName} package you picked is no longer offered. Please remove it and choose again.`,
            );
            continue;
          }
          const rawExpectedCount = Number(seriesOption.sessionCount);
          const expectedCount =
            Number.isFinite(rawExpectedCount) && rawExpectedCount > 0
              ? rawExpectedCount
              : 1;
          if (slots.length !== expectedCount) {
            addError(
              item.id,
              programName,
              `${programName} package changed: it now includes ${expectedCount} ${expectedCount === 1 ? "class" : "classes"}, but you picked ${slots.length}. Please remove it and re-select your dates.`,
            );
            continue;
          }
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
          const matchedScheduleSlot = sessionSchedule.find(
            (s) =>
              normalizeDateString(s.date) === slot.date &&
              s.startTime === slot.startTime &&
              s.endTime === slot.endTime,
          );
          if (!matchedScheduleSlot) {
            addError(
              item.id,
              programName,
              `The session on ${formatSlotDateDisplay(slot.date)} at ${formatTime12h(slot.startTime)} is no longer scheduled.`,
            );
            break;
          }

          const slotStart = fromZonedTime(
            `${slot.date} ${slot.startTime}`,
            "America/New_York",
          );
          if (Number.isNaN(slotStart.getTime()) || slotStart <= now) {
            addError(
              item.id,
              programName,
              `The session on ${formatSlotDateDisplay(slot.date)} at ${formatTime12h(slot.startTime)} has already started.`,
            );
            break;
          }

          const slotCap = resolveSlotCapacity({
            slotCapacity: matchedScheduleSlot.capacity,
            isSeries: true,
            seriesCapacityPerSlot: capacity,
            sessionCapacity: session.capacity,
          });
          if (isUnlimitedCapacity(slotCap)) continue;

          const enrolledCount = await getSlotEnrollmentCount(
            item.programSessionId,
            slot.date,
            slot.startTime,
          );
          const slotKey = `${item.programSessionId}|${slot.date}|${slot.startTime}`;
          const requestedCount = requestedBySeriesSlot.get(slotKey) ?? qty;

          if (enrolledCount >= slotCap) {
            addError(
              item.id,
              programName,
              `The session on ${formatSlotDateDisplay(slot.date)} at ${formatTime12h(slot.startTime)} is sold out.`,
            );
            break;
          } else if (enrolledCount + requestedCount > slotCap) {
            const spotsLeft = Math.max(0, slotCap - enrolledCount);
            addError(
              item.id,
              programName,
              `Only ${spotsLeft} ${spotsLeft === 1 ? "spot is" : "spots are"} available on ${formatSlotDateDisplay(slot.date)} at ${formatTime12h(slot.startTime)}.`,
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
        const hasPackageId =
          typeof meta.packageId === "string" && meta.packageId.length > 0;
        const matchedOption = hasPackageId
          ? options.find((o) => o.id === meta.packageId)
          : undefined;
        if (hasPackageId && !matchedOption) {
          addError(
            item.id,
            programName,
            `The selected pricing package for ${programName} is no longer available. Please remove it from your cart.`,
          );
          continue;
        }
        const isOnCourse = Boolean(meta.isOnCourse || matchedOption?.isOnCourse);
        if (!isOnCourse && matchedOption) {
          const expectedPlayers = Number(matchedOption.playersCount) || 1;
          if (qty !== expectedPlayers) {
            addError(
              item.id,
              programName,
              qty > expectedPlayers
                ? `This private lesson package is limited to ${expectedPlayers} ${expectedPlayers === 1 ? "golfer" : "golfers"}.`
                : `This private lesson package requires ${expectedPlayers} ${expectedPlayers === 1 ? "golfer" : "golfers"}. Please remove and re-add it.`,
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

        if (matchedOption) {
          const expectedSessionCount = Number(matchedOption.sessionCount) || 1;
          if (slots.length !== expectedSessionCount) {
            addError(
              item.id,
              programName,
              `${programName} package requirements changed (expects ${expectedSessionCount} ${expectedSessionCount === 1 ? "session" : "sessions"}). Please remove it and re-select.`,
            );
            continue;
          }
          const expectedDuration = Number(matchedOption.durationMinutes) || 60;
          const badDurationSlot = slots.find((slot) => {
            const [sH, sM] = slot.startTime.split(":").map(Number);
            const [eH, eM] = slot.endTime.split(":").map(Number);
            let dur = eH * 60 + eM - (sH * 60 + sM);
            if (dur < 0) dur += 24 * 60;
            return dur !== expectedDuration;
          });
          if (badDurationSlot) {
            addError(
              item.id,
              programName,
              `${programName} package duration changed. Please remove it from your cart and re-select your time.`,
            );
            continue;
          }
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
          const startDate = zonedSlotTimeToUtc(
            slot.date,
            slot.startTime,
            "America/New_York",
          );
          const endDate = zonedSlotTimeToUtc(
            slot.date,
            slot.endTime,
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
              "This time slot is invalid.",
            );
            break;
          }

          if (startDate <= now) {
            addError(
              item.id,
              programName,
              `The time slot on ${timeStr} has already passed.`,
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
              `The time slot on ${timeStr} is no longer available.`,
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
              `The time slot on ${timeStr} overlaps with another private instruction slot in your cart.`,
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
              `The time slot on ${timeStr} is no longer available.`,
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
    if (item.metadata) {
      const sessionMeta = parseCartMetadata(item.metadata);
      if (
        Boolean(sessionMeta.packageId) ||
        (Array.isArray(sessionMeta.slots) && sessionMeta.slots.length > 0)
      ) {
        addError(
          item.id,
          programName,
          "This program's format has changed. Please remove it and re-add it.",
        );
        continue;
      }
    }

    if (!item.programSessionId) {
      addError(
        item.id,
        programName,
        "This session is no longer available.",
      );
      continue;
    }

    if (item.programSessionId) {
      const session = await getProgramSessionById(item.programSessionId);
      if (!session || !session.isActive) {
        addError(
          item.id,
          programName,
          "This session is no longer available.",
        );
        continue;
      }

      if (hasSessionStarted(session.schedule, session.startDate, now)) {
        addError(
          item.id,
          programName,
          "This session has already started.",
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
          "This session is sold out.",
        );
      } else if (requestedCount > capacityCheck.remaining) {
        addError(
          item.id,
          programName,
          `Only ${capacityCheck.remaining} ${capacityCheck.remaining === 1 ? "spot is" : "spots are"} available.`,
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

export interface PreChargeValidationResult {
  valid: boolean;
  conflictType?: "availability" | "cart_changed" | "price_changed" | "discount";
  error?: string;
  itemErrors?: string[];
}

/**
 * Final pre-charge validation bound to the exact checkout_session being paid.
 * Ensures:
 * 1. The user's cookie cart still exists, is non-empty, and matches the checkout snapshot.
 * 2. Every item/slot/session is still available and prices have not changed.
 * 3. Any applied promo code or gift card still has valid uses / sufficient balance.
 */
export async function validateCheckoutSessionBeforeCharge(
  checkoutId: string,
): Promise<PreChargeValidationResult> {
  const cookieStore = await cookies();
  const sessionId = cookieStore.get(CART_SESSION_COOKIE)?.value;

  if (!sessionId) {
    return {
      valid: false,
      conflictType: "cart_changed",
      error: "Your cart session has expired or is empty. Please return to your cart.",
    };
  }

  const [dbCart, checkout] = await Promise.all([
    getCartWithItems(sessionId),
    getCheckoutSessionByCheckoutId(checkoutId),
  ]);

  if (!dbCart || dbCart.items.length === 0) {
    return {
      valid: false,
      conflictType: "cart_changed",
      error: "Your cart is empty or has already been checked out. Please return to your cart.",
    };
  }

  if (!checkout || (checkout.cartId && checkout.cartId !== dbCart.id)) {
    return {
      valid: false,
      conflictType: "cart_changed",
      error: "This checkout session no longer matches your current cart. Please return to your cart.",
    };
  }

  if (checkout.status !== "pending" && checkout.status !== "failed") {
    return {
      valid: false,
      conflictType: "cart_changed",
      error: "This order has already been processed or expired. Please check your email or return to your cart.",
    };
  }

  // Verify exact cart item ID & quantity parity against the frozen checkout snapshot
  const snapshotCounts = new Map<string, number>();
  for (const item of checkout.formData.items) {
    snapshotCounts.set(
      item.cartItemId,
      (snapshotCounts.get(item.cartItemId) ?? 0) + 1,
    );
  }

  let matchesExactly = snapshotCounts.size === dbCart.items.length;
  if (matchesExactly) {
    for (const dbItem of dbCart.items) {
      if (snapshotCounts.get(dbItem.id) !== dbItem.quantity) {
        matchesExactly = false;
        break;
      }
    }
  }

  if (!matchesExactly) {
    return {
      valid: false,
      conflictType: "cart_changed",
      error:
        "Your cart was modified in another tab since you started checkout. Please return to your cart to review your updated order.",
    };
  }

  // Re-validate availability & prices against live DB state
  const availability = await validateCartAvailability(dbCart.items, checkoutId);
  if (!availability.valid) {
    const detailed =
      availability.itemErrors?.map((e) => e.message) ??
      (availability.errors ? Object.values(availability.errors) : []);
    return {
      valid: false,
      conflictType: "availability",
      error:
        detailed.length === 1
          ? detailed[0]
          : availability.error ||
            "One or more items in your cart are no longer available.",
      itemErrors: detailed,
    };
  }

  // Reject stale PaymentIntent if program prices changed since Step 1
  if (availability.priceUpdates && availability.priceUpdates.length > 0) {
    return {
      valid: false,
      conflictType: "price_changed",
      error:
        "One or more program prices have been updated since you started checkout. Please return to your cart to review the updated total.",
    };
  }

  const currentSubtotal = dbCart.items.reduce(
    (sum, item) => sum + cartItemLineTotal(item),
    0,
  );
  const snapshotSubtotal = parseFloat(checkout.subtotalAmount || "0");
  if (Math.abs(currentSubtotal - snapshotSubtotal) > 0.01) {
    return {
      valid: false,
      conflictType: "price_changed",
      error:
        "Your order total has changed since payment was initialized. Please return to your cart to review the updated total.",
    };
  }

  // Re-validate applied promo code before charging the card (including hard-deleted
  // promos where FK ON DELETE SET NULL cleared checkout.promoCodeId)
  const summaryPromoLabel = checkout.formData.orderSummary?.promoLabel;
  const summaryPromoAmount = parseFloat(
    checkout.formData.orderSummary?.promoAmount || "0",
  );
  if (!checkout.promoCodeId && (summaryPromoLabel || summaryPromoAmount > 0)) {
    return {
      valid: false,
      conflictType: "discount",
      error:
        "Your applied promo code is no longer active. Please return to your cart to remove it and try again.",
    };
  }
  if (checkout.promoCodeId) {
    const promo = await getPromoCodeById(checkout.promoCodeId);
    const now = new Date();
    if (!promo || !promo.isActive) {
      return {
        valid: false,
        conflictType: "discount",
        error:
          "Your applied promo code is no longer active. Please return to your cart to remove it and try again.",
      };
    }
    if (promo.validFrom && now < new Date(promo.validFrom)) {
      return {
        valid: false,
        conflictType: "discount",
        error:
          "Your applied promo code is not yet valid. Please return to your cart and try again.",
      };
    }
    if (promo.validUntil && now > new Date(promo.validUntil)) {
      return {
        valid: false,
        conflictType: "discount",
        error:
          "Your applied promo code has expired. Please return to your cart to remove it and try again.",
      };
    }
    if (promo.maxUses !== null && promo.currentUses >= promo.maxUses) {
      return {
        valid: false,
        conflictType: "discount",
        error:
          "Your applied promo code has reached its maximum number of uses. Please return to your cart to remove it and try again.",
      };
    }

    // Also verify the promo's discountType/discountValue still yields the same discount
    // baked into this checkout session / PaymentIntent.
    const promoFormData = checkout.formData as {
      orderSummary?: { promoAmount?: string; promoDiscount?: string };
    } | null;
    const rawPromoAmount =
      promoFormData?.orderSummary?.promoAmount ??
      promoFormData?.orderSummary?.promoDiscount;
    const snapshotPromoDiscount = rawPromoAmount
      ? parseFloat(rawPromoAmount)
      : !checkout.giftCardId
        ? parseFloat(checkout.discountAmount || "0")
        : null;
    if (snapshotPromoDiscount !== null && Number.isFinite(snapshotPromoDiscount)) {
      const livePromoVal = parseFloat(promo.discountValue);
      const expectedPromoDiscount =
        Math.round(
          (promo.discountType === "percentage"
            ? Math.min(currentSubtotal, (currentSubtotal * livePromoVal) / 100)
            : Math.min(currentSubtotal, livePromoVal)) * 100,
        ) / 100;
      if (Math.abs(expectedPromoDiscount - snapshotPromoDiscount) > 0.01) {
        return {
          valid: false,
          conflictType: "discount",
          error:
            "Your applied promo code's discount amount has changed. Please return to your cart to review the updated total.",
        };
      }
    }
  }

  // Re-validate every applied gift card balance before charging the card
  const formDataObj = checkout.formData as {
    giftCards?: Array<{ id: string; amount: string }>;
    orderSummary?: { giftCardAmount?: string };
  } | null;
  const giftCardEntries: Array<{ id: string; requiredAmount: number }> =
    formDataObj?.giftCards && formDataObj.giftCards.length > 0
      ? formDataObj.giftCards
          .map((g) => ({ id: g.id, requiredAmount: parseFloat(g.amount) || 0 }))
          .filter((g) => g.id && g.requiredAmount > 0)
      : checkout.giftCardId
        ? [
            {
              id: checkout.giftCardId,
              requiredAmount: parseFloat(
                formDataObj?.orderSummary?.giftCardAmount ??
                  (checkout.promoCodeId ? "0" : checkout.discountAmount || "0"),
              ),
            },
          ]
        : [];

  for (const entry of giftCardEntries) {
    const card = await getGiftCardById(entry.id);
    if (
      !card ||
      !card.isActive ||
      card.status !== "active" ||
      parseFloat(card.currentBalance) + 0.001 < entry.requiredAmount
    ) {
      return {
        valid: false,
        conflictType: "discount",
        error:
          "Your applied gift card no longer has sufficient balance. Please return to your cart to remove or update it.",
      };
    }
  }

  return { valid: true };
}
