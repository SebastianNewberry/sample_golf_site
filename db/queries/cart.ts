import "server-only";

import { db, withTransaction, type DbTransaction } from "@/db/index";
import {
  cart,
  cartItem,
  program,
  programSession,
  adultRegistration,
  juniorProgramRegistration,
} from "@/db/schema";
import { eq, and, asc, isNull, inArray, sql } from "drizzle-orm";
import { fromZonedTime } from "date-fns-tz";
import {
  checkTimeSlotAvailability,
  isWithinInstructorAvailability,
} from "./bookings";
import { getSlotEnrollmentCount, sanitizePublicSchedule } from "./programs";
import {
  cartItemLineTotal,
  parseCartMetadata,
  parsePricingOptions,
} from "@/lib/pricing-options";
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

/**
 * Get cart by session ID
 */
export async function getCartBySessionId(sessionId: string) {
  const carts = await db
    .select()
    .from(cart)
    .where(eq(cart.sessionId, sessionId))
    .orderBy(asc(cart.createdAt))
    .limit(1);

  return carts[0] || null;
}

/**
 * Get cart with items by session ID
 */
export async function getCartWithItems(sessionId: string) {
  const cartData = await getCartBySessionId(sessionId);

  if (!cartData) {
    return null;
  }

  const items = await db
    .select({
      id: cartItem.id,
      cartId: cartItem.cartId,
      programId: cartItem.programId,
      programSessionId: cartItem.programSessionId,
      registrationType: cartItem.registrationType,
      quantity: cartItem.quantity,
      priceAtAdd: cartItem.priceAtAdd,
      createdAt: cartItem.createdAt,
      metadata: cartItem.metadata,
      program: {
        id: program.id,
        name: program.name,
        description: program.description,
        type: program.type,
        price: program.price,
        duration: program.duration,
        imageUrl: program.imageUrl,
        isActive: program.isActive,
        schedulingType: program.schedulingType,
        pricingOptions: program.pricingOptions,
        seriesCapacityPerSlot: program.seriesCapacityPerSlot,
      },
      session: {
        id: programSession.id,
        name: programSession.name,
        startDate: programSession.startDate,
        endDate: programSession.endDate,
        schedule: programSession.schedule,
        capacity: programSession.capacity,
        enrolledCount: programSession.enrolledCount,
        isActive: programSession.isActive,
      },
    })
    .from(cartItem)
    .leftJoin(program, eq(cartItem.programId, program.id))
    .leftJoin(programSession, eq(cartItem.programSessionId, programSession.id))
    .where(eq(cartItem.cartId, cartData.id))
    .orderBy(asc(cartItem.createdAt));

  // Calculate real-time enrolled counts for sessions in the cart
  const sessionIds = items
    .map((item) => item.programSessionId)
    // Filter out nulls and duplicates
    .filter((id): id is string => id !== null)
    .filter((id, index, self) => self.indexOf(id) === index);

  if (sessionIds.length > 0) {
    // Fetch counts in parallel
    // Logic: Count only confirmed (paid) registrations as we don't do holds
    // We replicate the logic from checkProgramSessionCapacity
    // We can't import the helper function easily so we reconstruct the condition
    // For raw SQL builder in simple select, it's slightly verbose but safer to correct the count

    const [adultCounts, juniorCounts] = await Promise.all([
      db
        .select({
          sessionId: adultRegistration.programSessionId,
          count: sql<number>`cast(count(*) as int)`,
        })
        .from(adultRegistration)
        .where(
          and(
            inArray(adultRegistration.programSessionId, sessionIds),
            eq(adultRegistration.paymentStatus, "paid"),
          ),
        )
        .groupBy(adultRegistration.programSessionId),
      db
        .select({
          sessionId: juniorProgramRegistration.programSessionId,
          count: sql<number>`cast(count(*) as int)`,
        })
        .from(juniorProgramRegistration)
        .where(
          and(
            inArray(juniorProgramRegistration.programSessionId, sessionIds),
            eq(juniorProgramRegistration.paymentStatus, "paid"),
          ),
        )
        .groupBy(juniorProgramRegistration.programSessionId),
    ]);

    // Create separate maps for adult and junior counts
    const adultCountMap = new Map<string, number>();
    const juniorCountMap = new Map<string, number>();

    // Helper to populate maps
    const populateMap = (
      source: { sessionId: string | null; count: number }[],
      targetMap: Map<string, number>,
    ) => {
      source.forEach((r) => {
        if (r.sessionId) {
          targetMap.set(
            r.sessionId,
            (targetMap.get(r.sessionId) || 0) + r.count,
          );
        }
      });
    };

    populateMap(adultCounts, adultCountMap);
    populateMap(juniorCounts, juniorCountMap);

    // Update items with real-time enrolledCount across both adult & junior tables
    // (mirrors checkProgramSessionCapacity, checkout.ts, and Stripe webhook)
    items.forEach((item) => {
      if (item.programSessionId && item.session && item.program) {
        const realtimeCount =
          (adultCountMap.get(item.programSessionId) || 0) +
          (juniorCountMap.get(item.programSessionId) || 0);

        item.session.enrolledCount = realtimeCount;
      }
    });
  }

  // Helper to extract normalized slots from metadata
  const extractSlots = (
    metadata?: string | null,
  ): Array<{ date: string; startTime: string; endTime: string }> => {
    if (!metadata) return [];
    const parsed = parseCartMetadata(metadata);
    const rawSlots = Array.isArray(parsed.slots)
      ? (parsed.slots as Array<{
          date?: string;
          startTime?: string;
          endTime?: string;
        }>)
      : parsed.date
        ? [
            {
              date: String(parsed.date),
              startTime: String(parsed.startTime ?? ""),
              endTime: String(parsed.endTime ?? ""),
            },
          ]
        : [];
    return rawSlots
      .filter((s) => s.date && s.startTime && s.endTime)
      .map((s) => ({
        date: normalizeDateString(String(s.date)),
        startTime: String(s.startTime),
        endTime: String(s.endTime),
      }));
  };

  // Pre-compute total quantities per session and per series slot across the entire cart
  const cartQtyBySessionId = new Map<string, number>();
  const cartQtyBySeriesSlot = new Map<string, number>();
  for (const item of items) {
    const isSeries = item.program?.schedulingType === "series";
    if (isSeries && item.programSessionId && item.metadata) {
      for (const slot of extractSlots(item.metadata)) {
        const key = `${item.programSessionId}|${slot.date}|${slot.startTime}`;
        cartQtyBySeriesSlot.set(
          key,
          (cartQtyBySeriesSlot.get(key) ?? 0) + item.quantity,
        );
      }
    } else if (item.programSessionId && !isSeries) {
      cartQtyBySessionId.set(
        item.programSessionId,
        (cartQtyBySessionId.get(item.programSessionId) ?? 0) + item.quantity,
      );
    }
  }

  const now = new Date();
  const seenPrivateIntervals: Array<{ startDate: Date; endDate: Date }> = [];

  // Check availability for Private Instruction, Series, and Group Session items
  for (const item of items) {
    const programName = item.program?.name || "This program";

    if (item.program && !item.program.isActive) {
      (item as Record<string, unknown>).availability = {
        isAvailable: false,
        maxQuantity: 0,
        error: "This program is no longer available.",
      };
      continue;
    }

    const isSeries = item.program?.schedulingType === "series";
    const isPrivate =
      !isSeries &&
      (item.program?.schedulingType === "appointment" ||
        item.program?.type === "private" ||
        item.program?.type === "junior_private" ||
        item.program?.id === "f89b62ee-ffda-421d-a525-8bd2a580f24e" ||
        item.program?.id === "754bf4be-0ef6-4123-b5ff-b107e03c2f10" ||
        (Boolean(item.metadata) && !item.session));

    if (isSeries) {
      if (!item.programSessionId || !item.session || !item.session.isActive) {
        (item as Record<string, unknown>).availability = {
          isAvailable: false,
          maxQuantity: 0,
          error: "This session is no longer available.",
        };
        continue;
      }

      try {
        const slots = extractSlots(item.metadata);
        const sessionSchedule = parseSchedule(item.session.schedule) ?? [];

        let minAllowedForThisItem = Infinity;
        let slotError: string | undefined;

        for (const slot of slots) {
          const matchedScheduleSlot = sessionSchedule.find(
            (s) =>
              normalizeDateString(s.date) === slot.date &&
              s.startTime === slot.startTime &&
              s.endTime === slot.endTime,
          );
          if (!matchedScheduleSlot) {
            slotError = `The session on ${formatSlotDateDisplay(slot.date)} at ${formatTime12h(slot.startTime)} is no longer scheduled.`;
            minAllowedForThisItem = 0;
            break;
          }

          const slotStart = fromZonedTime(
            `${slot.date} ${slot.startTime}`,
            "America/New_York",
          );
          if (Number.isNaN(slotStart.getTime()) || slotStart <= now) {
            slotError = `The session on ${formatSlotDateDisplay(slot.date)} at ${formatTime12h(slot.startTime)} has already started.`;
            minAllowedForThisItem = 0;
            break;
          }

          const slotCap = resolveSlotCapacity({
            slotCapacity: matchedScheduleSlot.capacity,
            isSeries: true,
            seriesCapacityPerSlot: item.program?.seriesCapacityPerSlot,
            sessionCapacity: item.session.capacity,
          });
          if (isUnlimitedCapacity(slotCap)) {
            continue;
          }

          const enrolledCount = await getSlotEnrollmentCount(
            item.programSessionId,
            slot.date,
            slot.startTime,
          );
          const slotKey = `${item.programSessionId}|${slot.date}|${slot.startTime}`;
          const totalInCartForSlot =
            cartQtyBySeriesSlot.get(slotKey) ?? item.quantity;
          const otherInCart = Math.max(0, totalInCartForSlot - item.quantity);
          const remainingForSlot = Math.max(0, slotCap - enrolledCount);
          const maxForThisItem = Math.max(
            0,
            remainingForSlot - otherInCart,
          );

          if (maxForThisItem < minAllowedForThisItem) {
            minAllowedForThisItem = maxForThisItem;
          }

          if (enrolledCount >= slotCap) {
            slotError = `The session on ${formatSlotDateDisplay(slot.date)} at ${formatTime12h(slot.startTime)} is sold out.`;
            break;
          } else if (item.quantity > maxForThisItem) {
            slotError = `Only ${remainingForSlot} ${remainingForSlot === 1 ? "spot is" : "spots are"} available on ${formatSlotDateDisplay(slot.date)} at ${formatTime12h(slot.startTime)}.`;
            break;
          }
        }

        const maxQuantity = Number.isFinite(minAllowedForThisItem)
          ? minAllowedForThisItem
          : 999999;

        if (slotError || maxQuantity === 0 || item.quantity > maxQuantity) {
          (item as Record<string, unknown>).availability = {
            isAvailable: false,
            maxQuantity,
            error:
              slotError ||
              (maxQuantity === 0
                ? "This session is sold out."
                : `Only ${maxQuantity} ${maxQuantity === 1 ? "spot is" : "spots are"} available.`),
          };
        } else {
          (item as Record<string, unknown>).availability = {
            isAvailable: true,
            maxQuantity,
          };
        }
      } catch (error) {
        console.error("Error checking series slot availability", error);
        (item as Record<string, unknown>).availability = {
          isAvailable: false,
          maxQuantity: 0,
          error: "Error validating slot.",
        };
      }
    } else if (isPrivate && item.metadata) {
      try {
        const meta = parseCartMetadata(item.metadata);
        const options = parsePricingOptions(item.program?.pricingOptions);
        const matchedOption =
          typeof meta.packageId === "string"
            ? options.find((o) => o.id === meta.packageId)
            : undefined;
        const isOnCourse = Boolean(meta.isOnCourse || matchedOption?.isOnCourse);
        const nonOnCourseMax = !isOnCourse
          ? Number(matchedOption?.playersCount) || 1
          : undefined;

        const availType: "adult" | "junior" =
          item.registrationType === "junior" ||
          item.program?.type === "junior" ||
          item.program?.type === "junior_private" ||
          item.program?.id === "754bf4be-0ef6-4123-b5ff-b107e03c2f10"
            ? "junior"
            : "adult";

        const slots = extractSlots(item.metadata);
        let privateError: string | undefined;
        const thisItemIntervals: Array<{ startDate: Date; endDate: Date }> = [];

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

          if (
            Number.isNaN(startDate.getTime()) ||
            Number.isNaN(endDate.getTime()) ||
            endDate <= startDate
          ) {
            privateError = "This time slot is invalid.";
            break;
          }

          if (startDate <= now) {
            privateError = `The time slot on ${formatSlotDateDisplay(slot.date)} at ${formatTime12h(slot.startTime)} has already passed.`;
            break;
          }

          const withinAvailability = await isWithinInstructorAvailability(
            availType,
            slot.date,
            slot.startTime,
            slot.endTime,
          );
          if (!withinAvailability) {
            privateError = `The time slot on ${formatSlotDateDisplay(slot.date)} at ${formatTime12h(slot.startTime)} is no longer available.`;
            break;
          }

          const intraOverlap =
            thisItemIntervals.some(
              (iv) => iv.startDate < endDate && iv.endDate > startDate,
            ) ||
            seenPrivateIntervals.some(
              (iv) => iv.startDate < endDate && iv.endDate > startDate,
            );
          if (intraOverlap) {
            privateError = `The time slot on ${formatSlotDateDisplay(slot.date)} at ${formatTime12h(slot.startTime)} overlaps with another private instruction slot in your cart.`;
            break;
          }

          const availability = await checkTimeSlotAvailability(
            startDate,
            endDate,
          );

          if (!availability.available) {
            privateError = `The time slot on ${formatSlotDateDisplay(slot.date)} at ${formatTime12h(slot.startTime)} is no longer available.`;
            break;
          }

          thisItemIntervals.push({ startDate, endDate });
        }

        if (!privateError) {
          seenPrivateIntervals.push(...thisItemIntervals);
        }

        if (privateError) {
          (item as Record<string, unknown>).availability = {
            isAvailable: false,
            ...(nonOnCourseMax !== undefined
              ? { maxQuantity: nonOnCourseMax }
              : {}),
            error: privateError,
          };
        } else if (
          nonOnCourseMax !== undefined &&
          item.quantity !== nonOnCourseMax
        ) {
          (item as Record<string, unknown>).availability = {
            isAvailable: false,
            maxQuantity: nonOnCourseMax,
            error:
              item.quantity > nonOnCourseMax
                ? `This private lesson package is limited to ${nonOnCourseMax} ${nonOnCourseMax === 1 ? "golfer" : "golfers"}.`
                : `This private lesson package requires ${nonOnCourseMax} ${nonOnCourseMax === 1 ? "golfer" : "golfers"}. Please remove and re-add it.`,
          };
        } else {
          (item as Record<string, unknown>).availability = {
            isAvailable: true,
            ...(nonOnCourseMax !== undefined
              ? { maxQuantity: nonOnCourseMax }
              : {}),
          };
        }
      } catch (error) {
        console.error("Error checking private instruction availability", error);
        (item as Record<string, unknown>).availability = {
          isAvailable: false,
          error: "Error validating slot.",
        };
      }
    } else if (item.session) {
      if (!item.session.isActive) {
        (item as Record<string, unknown>).availability = {
          isAvailable: false,
          maxQuantity: 0,
          error: "This session is no longer available.",
        };
        continue;
      }

      if (item.metadata) {
        const sessionMeta = parseCartMetadata(item.metadata);
        if (
          Boolean(sessionMeta.packageId) ||
          (Array.isArray(sessionMeta.slots) && sessionMeta.slots.length > 0)
        ) {
          (item as Record<string, unknown>).availability = {
            isAvailable: false,
            maxQuantity: 0,
            error: "This program's format has changed. Please remove it and re-add it.",
          };
          continue;
        }
      }

      if (hasSessionStarted(item.session.schedule, item.session.startDate, now)) {
        (item as Record<string, unknown>).availability = {
          isAvailable: false,
          maxQuantity: 0,
          error: "This session has already started.",
        };
        continue;
      }

      const enrolled = item.session.enrolledCount ?? 0;
      const remaining = isUnlimitedCapacity(item.session.capacity)
        ? 999999
        : Math.max(0, item.session.capacity - enrolled);
      const totalInCart =
        cartQtyBySessionId.get(item.programSessionId!) ?? item.quantity;
      const otherInCart = Math.max(0, totalInCart - item.quantity);
      const maxQuantity = Math.max(0, remaining - otherInCart);
      const isSoldOut = remaining <= 0;
      const hasInsufficientQuantity = item.quantity > maxQuantity;

      if (isSoldOut || hasInsufficientQuantity) {
        (item as Record<string, unknown>).availability = {
          isAvailable: false,
          maxQuantity,
          error: isSoldOut
            ? "This session is sold out."
            : `Only ${remaining} ${remaining === 1 ? "spot is" : "spots are"} available.`,
        };
      } else {
        (item as Record<string, unknown>).availability = {
          isAvailable: true,
          maxQuantity,
        };
      }
    } else if (item.program?.schedulingType === "session") {
      (item as Record<string, unknown>).availability = {
        isAvailable: false,
        maxQuantity: 0,
        error: "This session is no longer available.",
      };
    }
  }

  const sanitizedItems = items.map((item) =>
    item.session
      ? {
          ...item,
          session: {
            ...item.session,
            schedule: sanitizePublicSchedule(item.session.schedule),
          },
        }
      : item,
  );

  return {
    ...cartData,
    items: sanitizedItems,
  };
}

/**
 * Create a new cart for a session
 */
export async function createCart(sessionId: string, userId?: string) {
  const result = await db
    .insert(cart)
    .values({
      sessionId,
      userId,
    })
    .returning();

  return result[0];
}

/**
 * Get or create cart for a session
 */
export async function getOrCreateCart(sessionId: string, userId?: string) {
  const existingCart = await getCartBySessionId(sessionId);

  if (existingCart) {
    // Update expiry on access
    await db
      .update(cart)
      .set({ updatedAt: new Date() })
      .where(eq(cart.id, existingCart.id));

    return existingCart;
  }

  // Serialize concurrent first-creation requests for the same session cookie
  return await withTransaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${`cart_create_${sessionId}`}))`,
    );

    const [lockedExisting] = await tx
      .select()
      .from(cart)
      .where(eq(cart.sessionId, sessionId))
      .orderBy(asc(cart.createdAt))
      .limit(1);

    if (lockedExisting) {
      await tx
        .update(cart)
        .set({ updatedAt: new Date() })
        .where(eq(cart.id, lockedExisting.id));
      return lockedExisting;
    }

    const [created] = await tx
      .insert(cart)
      .values({
        sessionId,
        userId,
      })
      .returning();

    return created;
  });
}

/**
 * Add item to cart
 */
/**
 * Add item to cart
 */
export async function addItemToCart(
  data: {
    cartId: string;
    programId: string;
    programSessionId?: string;
    registrationType: "adult" | "junior";
    quantity?: number;
    priceAtAdd: string;
    metadata?: string;
  },
  tx?: DbTransaction,
) {
  const executor = tx ?? db;
  // Check if item already exists in cart (same program + session + same metadata)
  // For private instruction, metadata contains the slot time, so different slots = different items
  const existingItems = await executor
    .select()
    .from(cartItem)
    .where(
      and(
        eq(cartItem.cartId, data.cartId),
        eq(cartItem.programId, data.programId),
        data.programSessionId
          ? eq(cartItem.programSessionId, data.programSessionId)
          : isNull(cartItem.programSessionId),
      ),
    );

  // Filter in memory for metadata match since equating text/json in SQL can be tricky/strict
  const matchingItem = existingItems.find(
    (item) =>
      item.programSessionId === (data.programSessionId || null) &&
      item.metadata === (data.metadata || null),
  );

  if (matchingItem) {
    // Update quantity instead of adding duplicate
    const result = await executor
      .update(cartItem)
      .set({
        quantity: matchingItem.quantity + (data.quantity || 1),
        updatedAt: new Date(),
      })
      .where(eq(cartItem.id, matchingItem.id))
      .returning();

    return result[0];
  }

  // Add new item
  const result = await executor
    .insert(cartItem)
    .values({
      cartId: data.cartId,
      programId: data.programId,
      programSessionId: data.programSessionId,
      registrationType: data.registrationType,
      quantity: data.quantity || 1,
      priceAtAdd: data.priceAtAdd,
      metadata: data.metadata,
    })
    .returning();

  return result[0];
}

/**
 * Update cart item quantity
 */
export async function updateCartItemQuantity(
  itemId: string,
  quantity: number,
  tx?: DbTransaction,
) {
  if (quantity <= 0) {
    return await removeCartItem(itemId);
  }

  const executor = tx ?? db;
  const result = await executor
    .update(cartItem)
    .set({ quantity, updatedAt: new Date() })
    .where(eq(cartItem.id, itemId))
    .returning();

  return result[0];
}

/**
 * Update cart item price (after server-side reconciliation)
 */
export async function updateCartItemPrice(itemId: string, priceAtAdd: string) {
  const result = await db
    .update(cartItem)
    .set({ priceAtAdd, updatedAt: new Date() })
    .where(eq(cartItem.id, itemId))
    .returning();

  return result[0];
}

/**
 * Update cart item quantity, price, and/or metadata together.
 */
export async function updateCartItemDetails(
  itemId: string,
  data: {
    quantity?: number;
    priceAtAdd?: string;
    metadata?: string;
  },
) {
  const result = await db
    .update(cartItem)
    .set({
      ...(data.quantity !== undefined ? { quantity: data.quantity } : {}),
      ...(data.priceAtAdd !== undefined ? { priceAtAdd: data.priceAtAdd } : {}),
      ...(data.metadata !== undefined ? { metadata: data.metadata } : {}),
      updatedAt: new Date(),
    })
    .where(eq(cartItem.id, itemId))
    .returning();

  return result[0];
}

/**
 * Remove item from cart
 */
export async function removeCartItem(itemId: string) {
  await db.delete(cartItem).where(eq(cartItem.id, itemId));
  return { success: true };
}

/**
 * Clear all items from cart
 */
export async function clearCart(cartId: string) {
  await db.delete(cartItem).where(eq(cartItem.cartId, cartId));
  return { success: true };
}

/**
 * Get cart item count
 */
export async function getCartItemCount(sessionId: string) {
  const cartData = await getCartBySessionId(sessionId);

  if (!cartData) {
    return 0;
  }

  const items = await db
    .select({ quantity: cartItem.quantity })
    .from(cartItem)
    .where(eq(cartItem.cartId, cartData.id));

  return items.reduce((total, item) => total + item.quantity, 0);
}

/**
 * Delete cart (after successful checkout)
 */
export async function deleteCart(cartId: string) {
  await db.delete(cart).where(eq(cart.id, cartId));
  return { success: true };
}

/**
 * Calculate cart total
 */
export async function getCartTotal(cartId: string) {
  const rows = await db
    .select({
      quantity: cartItem.quantity,
      priceAtAdd: cartItem.priceAtAdd,
      metadata: cartItem.metadata,
      schedulingType: program.schedulingType,
    })
    .from(cartItem)
    .leftJoin(program, eq(cartItem.programId, program.id))
    .where(eq(cartItem.cartId, cartId));

  const rawTotal = rows.reduce((total, row) => {
    return (
      total +
      cartItemLineTotal({
        quantity: row.quantity,
        priceAtAdd: row.priceAtAdd,
        metadata: row.metadata,
        program: row.schedulingType
          ? { schedulingType: row.schedulingType }
          : null,
      })
    );
  }, 0);
  return Math.round(rawTotal * 100) / 100;
}
