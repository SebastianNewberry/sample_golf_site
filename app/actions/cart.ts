"use server";

import { cookies } from "next/headers";
import { eq, sql } from "drizzle-orm";
import { withTransaction } from "@/db";
import { cartItem as cartItemTable } from "@/db/schema";
import {
  getOrCreateCart,
  addItemToCart,
  getCartWithItems,
  removeCartItem,
  updateCartItemQuantity,
  clearCart,
  getCartItemCount,
  getCartTotal,
} from "@/db/queries/cart";
import {
  getProgramById,
  getProgramSessionById,
  getSlotEnrollmentCount,
  checkProgramSessionCapacity,
} from "@/db/queries/programs";
import {
  checkTimeSlotAvailability,
  isWithinInstructorAvailability,
} from "@/db/queries/bookings";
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
import { reconcileCartPricing } from "@/lib/cart-pricing";
import {
  applyPackageToMetadata,
  findOnCoursePackageForPlayers,
  getOnCoursePlayerRange,
  parseCartMetadata,
  parsePricingOptions,
  perPlayerUnitPrice,
} from "@/lib/pricing-options";

const CART_SESSION_COOKIE = "cart_session_id";
const COOKIE_MAX_AGE = 30 * 24 * 60 * 60; // 30 days in seconds

function resolveProgramRegistrationType(programData: {
  id?: string;
  type?: string | null;
}): "adult" | "junior" {
  const normalizedType = (programData.type || "").toLowerCase();
  if (
    normalizedType === "junior" ||
    normalizedType === "junior_private" ||
    programData.id === "754bf4be-0ef6-4123-b5ff-b107e03c2f10"
  ) {
    return "junior";
  }
  return "adult";
}

/**
 * Get or create a cart session ID from cookies
 *
 * NOTE: In Next.js 15, cookies can be set in Server Actions.
 * The cookie will be included in the response to the client.
 */
async function getOrCreateSessionId(): Promise<string> {
  const cookieStore = await cookies();
  const existingSessionId = cookieStore.get(CART_SESSION_COOKIE)?.value;

  if (existingSessionId) {
    return existingSessionId;
  }

  // Generate a new session ID using built-in crypto
  const newSessionId = crypto.randomUUID();

  // Set the cookie - this works in Server Actions in Next.js 15
  // The cookie is included in the Set-Cookie header of the response
  cookieStore.set(CART_SESSION_COOKIE, newSessionId, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: COOKIE_MAX_AGE,
    path: "/",
  });

  return newSessionId;
}

/**
 * Get the current session ID (for read-only operations)
 */
async function getSessionId(): Promise<string | null> {
  const cookieStore = await cookies();
  return cookieStore.get(CART_SESSION_COOKIE)?.value ?? null;
}

/**
 * Add a program to the cart
 */
export async function addToCart(data: {
  programId: string;
  programSessionId?: string;
  registrationType: "adult" | "junior";
  price: number;
  metadata?: string;
  quantity?: number;
}) {
  try {
    const sessionId = await getOrCreateSessionId();
    const cart = await getOrCreateCart(sessionId);

    // Fetch the program to validate price and rules
    const programData = await getProgramById(data.programId);
    if (!programData) {
      return { success: false, error: "Program not found" };
    }

    if (!programData.isActive) {
      return { success: false, error: "Program no longer available" };
    }

    // Derive registrationType strictly from authoritative DB program data so
    // adult/junior capacity tables can never be bypassed by mismatched client input.
    const authoritativeRegistrationType =
      resolveProgramRegistrationType(programData);

    let finalPrice = data.price; // Start with frontend price

    // Determine if this is a Series or Private Instruction / Appointment
    const isSeries = programData.schedulingType === "series";
    const isPrivateAppointment =
      !isSeries &&
      (programData.schedulingType === "appointment" ||
        programData.type === "private" ||
        programData.type === "junior_private" ||
        programData.id === "f89b62ee-ffda-421d-a525-8bd2a580f24e" || // Adult Private ID
        programData.id === "754bf4be-0ef6-4123-b5ff-b107e03c2f10"); // Junior Private ID

    const isPackageProgram = isPrivateAppointment || isSeries;
    // Private lessons are never tied to a class session; drop any session id a
    // client sends so it can't skip overlap checks or count against class seats.
    if (isPrivateAppointment) {
      data = { ...data, programSessionId: undefined };
    }

    // Secure Validation logic for Private Instructions (Appointments) and Series
    if (isPackageProgram) {
      if (!programData.pricingOptions) {
        return {
          success: false,
          error: isSeries
            ? "This series program has no pricing packages configured."
            : "This private instruction program has no packages configured.",
        };
      } else {
        const options = parsePricingOptions(programData.pricingOptions);
        const metadataObj = parseCartMetadata(data.metadata);
        const packageId = metadataObj.packageId;
        let matchedOption =
          typeof packageId === "string" && packageId
            ? (options.find((o) => o.id === packageId) ?? null)
            : (options.find((o) => Number(o.price) === Number(data.price)) ??
              null);

        if (!matchedOption) {
          return { success: false, error: "Invalid pricing package selected." };
        }

        const requestedPlayers = Math.max(
          1,
          Math.floor(
            Number(data.quantity) || Number(matchedOption.playersCount) || 1,
          ),
        );

        if (matchedOption.isOnCourse) {
          const initialOption = matchedOption;
          const resolved = findOnCoursePackageForPlayers(
            options,
            matchedOption,
            requestedPlayers,
          );
          if (!resolved) {
            const range = getOnCoursePlayerRange(options, matchedOption);
            return {
              success: false,
              error: range
                ? `On-course coaching is limited to ${range.max} golfer${range.max === 1 ? "" : "s"}.`
                : "No on-course package is available for this number of golfers.",
            };
          }
          matchedOption = resolved;
          if (resolved.id === initialOption.id) {
            const clientPrice = Math.round(Number(data.price) * 100);
            const serverPrice = Math.round(Number(matchedOption.price) * 100);
            if (clientPrice !== serverPrice) {
              return {
                success: false,
                error: "Price mismatch. Security validation failed.",
              };
            }
          }
        } else {
          const clientPrice = Math.round(Number(data.price) * 100);
          const serverPrice = Math.round(Number(matchedOption.price) * 100);
          if (clientPrice !== serverPrice) {
            return {
              success: false,
              error: "Price mismatch. Security validation failed.",
            };
          }
        }

        // Extract and normalize slots for validation
        const rawSlots: Array<{
          date?: string;
          startTime?: string;
          endTime?: string;
        }> = Array.isArray(metadataObj.slots)
          ? (metadataObj.slots as Array<{
              date?: string;
              startTime?: string;
              endTime?: string;
            }>)
          : metadataObj.date && metadataObj.startTime && metadataObj.endTime
            ? [
                {
                  date: String(metadataObj.date),
                  startTime: String(metadataObj.startTime),
                  endTime: String(metadataObj.endTime),
                },
              ]
            : [];

        const slotsToValidate = rawSlots
          .filter((s) => s.date && s.startTime && s.endTime)
          .map((s) => ({
            date: normalizeDateString(String(s.date)),
            startTime: String(s.startTime),
            endTime: String(s.endTime),
          }));

        const numSlots = slotsToValidate.length;

        // Validate session count (default omitted/non-positive sessionCount to 1)
        const rawSessionCount = Number(matchedOption.sessionCount);
        const expectedSessionCount =
          Number.isFinite(rawSessionCount) && rawSessionCount > 0
            ? rawSessionCount
            : 1;
        if (numSlots !== expectedSessionCount) {
          return {
            success: false,
            error: `This package requires exactly ${expectedSessionCount} ${expectedSessionCount === 1 ? "session" : "sessions"}.`,
          };
        }

        const now = new Date();
        const existingCart = await getCartWithItems(sessionId);

        // Strict Private Instruction Validation
        if (isPrivateAppointment) {
          const expectedDurationMinutes =
            Number(matchedOption.durationMinutes) || 60;
          const availabilityType: "adult" | "junior" =
            authoritativeRegistrationType;

          // Gather all existing private instruction intervals in this user's cart (Adult + Junior)
          const existingPrivateIntervals: Array<{
            startDate: Date;
            endDate: Date;
          }> = [];
          for (const existingItem of existingCart?.items ?? []) {
            const existingIsPrivate =
              existingItem.program?.schedulingType === "appointment" ||
              existingItem.program?.type === "private" ||
              existingItem.program?.type === "junior_private" ||
              (Boolean(existingItem.metadata) &&
                !existingItem.session &&
                existingItem.program?.schedulingType !== "series");
            if (!existingIsPrivate || !existingItem.metadata) continue;
            const eMeta = parseCartMetadata(existingItem.metadata);
            const eSlots = Array.isArray(eMeta.slots)
              ? (eMeta.slots as Array<{
                  date?: string;
                  startTime?: string;
                  endTime?: string;
                }>)
              : eMeta.date
                ? [
                    {
                      date: String(eMeta.date),
                      startTime: String(eMeta.startTime ?? ""),
                      endTime: String(eMeta.endTime ?? ""),
                    },
                  ]
                : [];
            for (const es of eSlots) {
              if (!es.date || !es.startTime || !es.endTime) continue;
              const d = normalizeDateString(String(es.date));
              const sDt = zonedSlotTimeToUtc(
                d,
                es.startTime,
                "America/New_York",
              );
              const eDt = zonedSlotTimeToUtc(
                d,
                es.endTime,
                "America/New_York",
              );
              if (!Number.isNaN(sDt.getTime()) && !Number.isNaN(eDt.getTime())) {
                existingPrivateIntervals.push({ startDate: sDt, endDate: eDt });
              }
            }
          }

          const newIntervals: Array<{ startDate: Date; endDate: Date }> = [];

          for (const slot of slotsToValidate) {
            const [startHour, startMinute] = slot.startTime
              .split(":")
              .map(Number);
            const [endHour, endMinute] = slot.endTime.split(":").map(Number);

            const startTotalMinutes = startHour * 60 + startMinute;
            const endTotalMinutes = endHour * 60 + endMinute;

            let duration = endTotalMinutes - startTotalMinutes;
            if (duration < 0) duration += 24 * 60;

            if (duration !== expectedDurationMinutes) {
              return {
                success: false,
                error: `Invalid session duration. Expected ${expectedDurationMinutes} minutes, but requested ${duration} minutes.`,
              };
            }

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
            const timeLabel = `${formatSlotDateDisplay(slot.date)} at ${formatTime12h(slot.startTime)}`;

            if (
              Number.isNaN(startDate.getTime()) ||
              Number.isNaN(endDate.getTime()) ||
              endDate <= startDate
            ) {
              return {
                success: false,
                error: `Invalid time slot selected (${timeLabel}).`,
              };
            }

            if (startDate <= now) {
              return {
                success: false,
                error: `The slot on ${timeLabel} has already passed. Please choose a future time.`,
              };
            }

            // Prevent duplicate or overlapping slots within the same package
            const overlapsSelf = newIntervals.some(
              (iv) => iv.startDate < endDate && iv.endDate > startDate,
            );
            if (overlapsSelf) {
              return {
                success: false,
                error: `Your selected times overlap on ${timeLabel}. Please select non-overlapping times.`,
              };
            }

            // Prevent overlapping any private lesson already in the user's cart (Adult or Junior)
            const overlapsCart = existingPrivateIntervals.some(
              (iv) => iv.startDate < endDate && iv.endDate > startDate,
            );
            if (overlapsCart) {
              return {
                success: false,
                error: `You already have a private instruction slot in your cart that overlaps with ${timeLabel}.`,
              };
            }

            // Verify slot falls within instructor availability
            const withinAvailability = await isWithinInstructorAvailability(
              availabilityType,
              slot.date,
              slot.startTime,
              slot.endTime,
            );
            if (!withinAvailability) {
              return {
                success: false,
                error: `The instructor is not available on ${timeLabel}. Please choose an available time slot.`,
              };
            }

            // Verify no confirmed booking or active group/series session overlaps
            const availability = await checkTimeSlotAvailability(
              startDate,
              endDate,
            );
            if (!availability.available) {
              return {
                success: false,
                error: `The time slot on ${timeLabel} is no longer available. Please select another time.`,
              };
            }

            newIntervals.push({ startDate, endDate });
          }
        }

        // Strict Per-Slot Validation for Series programs
        if (isSeries) {
          if (!data.programSessionId) {
            return {
              success: false,
              error: "A valid program session is required for series bookings.",
            };
          }

          const session = await getProgramSessionById(data.programSessionId);
          if (
            !session ||
            !session.isActive ||
            session.programId !== programData.id
          ) {
            return {
              success: false,
              error: "This series session is no longer available.",
            };
          }

          const sessionSchedule = parseSchedule(session.schedule) ?? [];
          const capacity =
            programData.seriesCapacityPerSlot != null
              ? programData.seriesCapacityPerSlot
              : session.capacity;

          const requestedPlayersForSeries = Math.max(
            1,
            Math.floor(
              Number(data.quantity) || Number(matchedOption.playersCount) || 1,
            ),
          );

          const seenSlots = new Set<string>();
          for (const slot of slotsToValidate) {
            const slotIdentity = `${slot.date}|${slot.startTime}`;
            const timeLabel = `${formatSlotDateDisplay(slot.date)} at ${formatTime12h(slot.startTime)}`;

            if (seenSlots.has(slotIdentity)) {
              return {
                success: false,
                error: `You cannot select the same date and time twice (${timeLabel}).`,
              };
            }
            seenSlots.add(slotIdentity);

            const existsInSchedule = sessionSchedule.some(
              (s) =>
                normalizeDateString(s.date) === slot.date &&
                s.startTime === slot.startTime &&
                s.endTime === slot.endTime,
            );
            if (!existsInSchedule) {
              return {
                success: false,
                error: `The selected slot on ${timeLabel} is not on the schedule.`,
              };
            }

            const slotStart = fromZonedTime(
              `${slot.date} ${slot.startTime}`,
              "America/New_York",
            );
            if (Number.isNaN(slotStart.getTime()) || slotStart <= now) {
              return {
                success: false,
                error: `The session on ${timeLabel} has already started.`,
              };
            }

            const enrolledCount = await getSlotEnrollmentCount(
              data.programSessionId,
              slot.date,
              slot.startTime,
            );
            const inCartForSlot =
              existingCart?.items
                .filter((i) => i.programSessionId === data.programSessionId)
                .reduce((sum, i) => {
                  const meta = parseCartMetadata(i.metadata);
                  const iSlots = Array.isArray(meta.slots)
                    ? (meta.slots as Array<{
                        date?: string;
                        startTime?: string;
                      }>)
                    : meta.date
                      ? [
                          {
                            date: String(meta.date),
                            startTime: String(meta.startTime ?? ""),
                          },
                        ]
                      : [];
                  const matches = iSlots.some(
                    (s) =>
                      normalizeDateString(String(s.date ?? "")) === slot.date &&
                      s.startTime === slot.startTime,
                  );
                  return matches ? sum + i.quantity : sum;
                }, 0) || 0;

            if (
              enrolledCount + inCartForSlot + requestedPlayersForSeries >
              capacity
            ) {
              const remainingForSlot = Math.max(
                0,
                capacity - enrolledCount - inCartForSlot,
              );
              return {
                success: false,
                error:
                  enrolledCount >= capacity
                    ? `The session on ${timeLabel} is full (${capacity}/${capacity} spots taken).`
                    : `Only ${remainingForSlot} ${remainingForSlot === 1 ? "spot is" : "spots are"} available on ${timeLabel}${inCartForSlot > 0 ? ` (${inCartForSlot} already in your cart)` : ""}.`,
              };
            }
          }
        }

        finalPrice = Number(matchedOption.price);

        const basePlayersCount = Number(matchedOption.playersCount) || 1;
        const totalPlayers = isSeries
          ? requestedPlayers
          : matchedOption.isOnCourse
            ? basePlayersCount
            : basePlayersCount;

        if (
          !isSeries &&
          !matchedOption.isOnCourse &&
          requestedPlayers !== basePlayersCount
        ) {
          return {
            success: false,
            error: `This private lesson package is for ${basePlayersCount} ${basePlayersCount === 1 ? "golfer" : "golfers"}.`,
          };
        }

        const perPlayerPrice = isSeries
          ? finalPrice.toFixed(2)
          : perPlayerUnitPrice(finalPrice, basePlayersCount);

        // Ensure metadata slots store normalized YYYY-MM-DD dates
        const normalizedMetaInput = JSON.stringify({
          ...metadataObj,
          date: slotsToValidate[0]?.date,
          startTime: slotsToValidate[0]?.startTime,
          endTime: slotsToValidate[0]?.endTime,
          slots: slotsToValidate,
        });
        const metadata = applyPackageToMetadata(
          normalizedMetaInput,
          matchedOption,
          isSeries,
        );

        // Serialize same-cart mutations so rapid double-clicks or parallel tabs
        // cannot insert overlapping private slots or exceed per-slot series capacity.
        const txResult = await withTransaction(async (tx) => {
          await tx.execute(
            sql`SELECT pg_advisory_xact_lock(hashtext(${`cart_lock_${cart.id}`}))`,
          );

          const lockedItems = await tx
            .select()
            .from(cartItemTable)
            .where(eq(cartItemTable.cartId, cart.id));

          if (isPrivateAppointment) {
            for (const existingRow of lockedItems) {
              if (!existingRow.metadata || existingRow.programSessionId) {
                continue;
              }
              const eMeta = parseCartMetadata(existingRow.metadata);
              const eSlots = Array.isArray(eMeta.slots)
                ? (eMeta.slots as Array<{
                    date?: string;
                    startTime?: string;
                    endTime?: string;
                  }>)
                : eMeta.date
                  ? [
                      {
                        date: String(eMeta.date),
                        startTime: String(eMeta.startTime ?? ""),
                        endTime: String(eMeta.endTime ?? ""),
                      },
                    ]
                  : [];
              for (const es of eSlots) {
                if (!es.date || !es.startTime || !es.endTime) continue;
                const d = normalizeDateString(String(es.date));
                const sDt = zonedSlotTimeToUtc(
                  d,
                  es.startTime,
                  "America/New_York",
                );
                const eDt = zonedSlotTimeToUtc(
                  d,
                  es.endTime,
                  "America/New_York",
                );
                if (Number.isNaN(sDt.getTime()) || Number.isNaN(eDt.getTime())) {
                  continue;
                }
                for (const slot of slotsToValidate) {
                  const reqS = zonedSlotTimeToUtc(
                    slot.date,
                    slot.startTime,
                    "America/New_York",
                  );
                  const reqE = zonedSlotTimeToUtc(
                    slot.date,
                    slot.endTime,
                    "America/New_York",
                  );
                  if (sDt < reqE && eDt > reqS) {
                    const timeLabel = `${formatSlotDateDisplay(slot.date)} at ${formatTime12h(slot.startTime)}`;
                    return {
                      success: false as const,
                      error: `You already have a private instruction slot in your cart that overlaps with ${timeLabel}.`,
                    };
                  }
                }
              }
            }
          }

          if (isSeries && data.programSessionId) {
            const session = await getProgramSessionById(data.programSessionId);
            const sessionSchedule = parseSchedule(session?.schedule) ?? [];
            for (const slot of slotsToValidate) {
              const matchedSchedSlot = sessionSchedule.find(
                (ss) =>
                  normalizeDateString(ss.date) === slot.date &&
                  ss.startTime === slot.startTime &&
                  ss.endTime === slot.endTime,
              );
              const slotCap = resolveSlotCapacity({
                slotCapacity: matchedSchedSlot?.capacity,
                isSeries: true,
                seriesCapacityPerSlot: programData.seriesCapacityPerSlot,
                sessionCapacity: session?.capacity ?? 0,
              });
              if (isUnlimitedCapacity(slotCap)) continue;
              const enrolledCount = await getSlotEnrollmentCount(
                data.programSessionId,
                slot.date,
                slot.startTime,
              );
              const inCartForSlot = lockedItems
                .filter((i) => i.programSessionId === data.programSessionId)
                .reduce((sum, i) => {
                  const meta = parseCartMetadata(i.metadata);
                  const iSlots = Array.isArray(meta.slots)
                    ? (meta.slots as Array<{ date?: string; startTime?: string }>)
                    : meta.date
                      ? [
                          {
                            date: String(meta.date),
                            startTime: String(meta.startTime ?? ""),
                          },
                        ]
                      : [];
                  const matches = iSlots.some(
                    (s) =>
                      normalizeDateString(String(s.date ?? "")) === slot.date &&
                      s.startTime === slot.startTime,
                  );
                  return matches ? sum + i.quantity : sum;
                }, 0);
              if (enrolledCount + inCartForSlot + totalPlayers > slotCap) {
                const remainingForSlot = Math.max(
                  0,
                  slotCap - enrolledCount - inCartForSlot,
                );
                const timeLabel = `${formatSlotDateDisplay(slot.date)} at ${formatTime12h(slot.startTime)}`;
                return {
                  success: false as const,
                  error:
                    enrolledCount >= slotCap
                      ? `The session on ${timeLabel} is full (${slotCap}/${slotCap} spots taken).`
                      : `Only ${remainingForSlot} ${remainingForSlot === 1 ? "spot is" : "spots are"} available on ${timeLabel}${inCartForSlot > 0 ? ` (${inCartForSlot} already in your cart)` : ""}.`,
                };
              }
            }
          }

          const item = await addItemToCart(
            {
              cartId: cart.id,
              programId: data.programId,
              programSessionId: data.programSessionId,
              registrationType: authoritativeRegistrationType,
              priceAtAdd: perPlayerPrice,
              metadata,
              quantity: totalPlayers,
            },
            tx,
          );
          return { success: true as const, item };
        });

        if (!txResult.success) {
          return { success: false, error: txResult.error };
        }

        return {
          success: true,
          item: txResult.item,
          message: "Added to cart!",
        };
      }
    } else {
      // Standard programs (Group sessions)
      const clientPrice = Math.round(Number(data.price) * 100);
      const serverPrice = Math.round(Number(programData.price) * 100);

      if (clientPrice !== serverPrice) {
        return {
          success: false,
          error: "Price mismatch. Security validation failed.",
        };
      }
      finalPrice = Number(programData.price);
    }

    // Capacity & active validation for regular group sessions
    const requestedQuantity = Math.max(
      1,
      Math.floor(Number(data.quantity) || 1),
    );

    if (programData.schedulingType === "session" && !data.programSessionId) {
      return {
        success: false,
        error: "Please select a session before adding to cart.",
      };
    }

    if (data.programSessionId) {
      const session = await getProgramSessionById(data.programSessionId);
      if (
        !session ||
        !session.isActive ||
        session.programId !== programData.id
      ) {
        return {
          success: false,
          error: "This session is no longer available.",
        };
      }

      if (hasSessionStarted(session.schedule, session.startDate)) {
        return {
          success: false,
          error: "This session has already started and can no longer be booked.",
        };
      }

      const { available, remaining } = await checkProgramSessionCapacity(
        data.programSessionId,
      );

      const cartItems = await getCartWithItems(sessionId);
      const currentInCart =
        cartItems?.items
          .filter((i) => i.programSessionId === data.programSessionId)
          .reduce((sum, i) => sum + i.quantity, 0) || 0;

      const maxCanAdd = remaining - currentInCart;

      if (!available || maxCanAdd <= 0) {
        return {
          success: false,
          error:
            remaining <= 0
              ? "This session is currently full."
              : `Only ${remaining} ${remaining === 1 ? "spot is" : "spots are"} available for this session, and you already have ${currentInCart} in your cart.`,
        };
      }

      if (requestedQuantity > maxCanAdd) {
        return {
          success: false,
          error: `Only ${maxCanAdd} ${maxCanAdd === 1 ? "spot is" : "spots are"} available for this session${currentInCart > 0 ? ` (${currentInCart} already in your cart)` : ""}.`,
        };
      }
    }

    const groupTxResult = await withTransaction(async (tx) => {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtext(${`cart_lock_${cart.id}`}))`,
      );

      if (data.programSessionId) {
        const { available, remaining } = await checkProgramSessionCapacity(
          data.programSessionId,
        );
        const lockedItems = await tx
          .select()
          .from(cartItemTable)
          .where(eq(cartItemTable.cartId, cart.id));
        const currentInCart = lockedItems
          .filter((i) => i.programSessionId === data.programSessionId)
          .reduce((sum, i) => sum + i.quantity, 0);
        const maxCanAdd = remaining - currentInCart;

        if (!available || maxCanAdd <= 0) {
          return {
            success: false as const,
            error:
              remaining <= 0
                ? "This session is currently full."
                : `Only ${remaining} ${remaining === 1 ? "spot is" : "spots are"} available for this session, and you already have ${currentInCart} in your cart.`,
          };
        }
        if (requestedQuantity > maxCanAdd) {
          return {
            success: false as const,
            error: `Only ${maxCanAdd} ${maxCanAdd === 1 ? "spot is" : "spots are"} available for this session${currentInCart > 0 ? ` (${currentInCart} already in your cart)` : ""}.`,
          };
        }
      }

      const item = await addItemToCart(
        {
          cartId: cart.id,
          programId: data.programId,
          programSessionId: data.programSessionId,
          registrationType: authoritativeRegistrationType,
          priceAtAdd: finalPrice.toFixed(2), // Use strictly backend validated price
          metadata: undefined,
          quantity: requestedQuantity,
        },
        tx,
      );
      return { success: true as const, item };
    });

    if (!groupTxResult.success) {
      return { success: false, error: groupTxResult.error };
    }

    return {
      success: true,
      item: groupTxResult.item,
      message: "Added to cart!",
    };
  } catch (error) {
    console.error("Error adding to cart:", error);
    return {
      success: false,
      error: "Failed to add item to cart",
    };
  }
}

/**
 * Get the current cart with all items
 */
export async function getCart() {
  try {
    const sessionId = await getSessionId();

    if (!sessionId) {
      return {
        success: true,
        cart: null,
        items: [],
        total: 0,
        itemCount: 0,
      };
    }

    const cartData = await getCartWithItems(sessionId);

    if (!cartData) {
      return {
        success: true,
        cart: null,
        items: [],
        total: 0,
        itemCount: 0,
      };
    }

    let priceUpdates: Awaited<
      ReturnType<typeof reconcileCartPricing>
    >["priceUpdates"] = [];
    let pricingErrors: Record<string, string> = {};

    if (cartData.items.length > 0) {
      const reconcileResult = await reconcileCartPricing(cartData.items);
      priceUpdates = reconcileResult.priceUpdates;
      pricingErrors = reconcileResult.errors;
    }

    const refreshedCart =
      priceUpdates.length > 0 ? await getCartWithItems(sessionId) : cartData;
    if (!refreshedCart) {
      return {
        success: true,
        cart: null,
        items: [],
        total: 0,
        itemCount: 0,
      };
    }

    const itemsWithPricingErrors = refreshedCart.items.map((item) => {
      const pricingErr = pricingErrors[item.id];
      if (!pricingErr) return item;
      return {
        ...item,
        availability: {
          isAvailable: false,
          maxQuantity: 0,
          error: pricingErr,
        },
      };
    });

    const total = await getCartTotal(refreshedCart.id);
    const itemCount = itemsWithPricingErrors.reduce(
      (sum, item) => sum + item.quantity,
      0,
    );

    return {
      success: true,
      cart: {
        id: refreshedCart.id,
        createdAt: refreshedCart.createdAt,
        updatedAt: refreshedCart.updatedAt,
      },
      items: itemsWithPricingErrors,
      total,
      itemCount,
      priceUpdates: priceUpdates.length > 0 ? priceUpdates : undefined,
    };
  } catch (error) {
    console.error("Error getting cart:", error);
    return {
      success: false,
      error: "Failed to get cart",
      cart: null,
      items: [],
      total: 0,
      itemCount: 0,
    };
  }
}

/**
 * Get cart item count (for header badge)
 */
export async function getCartCount() {
  try {
    const sessionId = await getSessionId();

    if (!sessionId) {
      return { success: true, count: 0 };
    }

    const count = await getCartItemCount(sessionId);
    return { success: true, count };
  } catch (error) {
    console.error("Error getting cart count:", error);
    return { success: false, count: 0 };
  }
}

/**
 * Remove an item from the cart
 */
export async function removeFromCart(itemId: string) {
  try {
    const sessionId = await getSessionId();
    if (!sessionId) {
      return { success: false, error: "Cart not found" };
    }

    const cartData = await getCartWithItems(sessionId);
    const ownsItem = cartData?.items.some((i) => i.id === itemId);
    if (!ownsItem) {
      return { success: false, error: "Item not found in your cart" };
    }

    await removeCartItem(itemId);
    return { success: true, message: "Item removed from cart" };
  } catch (error) {
    console.error("Error removing from cart:", error);
    return { success: false, error: "Failed to remove item" };
  }
}

/**
 * Update item quantity in cart
 */
export async function updateCartItem(itemId: string, quantity: number) {
  try {
    if (!Number.isInteger(quantity) || quantity < 0) {
      return { success: false, error: "Invalid quantity." };
    }

    const sessionId = await getSessionId();
    if (!sessionId) return { success: false, error: "Cart not found" };

    const cartData = await getCartWithItems(sessionId);
    const item = cartData?.items.find((i) => i.id === itemId);

    if (!item) return { success: false, error: "Item not found" };

    if (quantity === 0) {
      await updateCartItemQuantity(itemId, 0);
      return { success: true, message: "Item removed from cart" };
    }

    const programData = await getProgramById(item.programId);
    if (!programData || !programData.isActive) {
      return {
        success: false,
        error: "This program is no longer available.",
      };
    }
    const isSeries = programData.schedulingType === "series";
    const isPrivate =
      !isSeries &&
      (programData?.schedulingType === "appointment" ||
        programData?.type === "private" ||
        programData?.type === "junior_private" ||
        programData?.id === "f89b62ee-ffda-421d-a525-8bd2a580f24e" ||
        programData?.id === "754bf4be-0ef6-4123-b5ff-b107e03c2f10" ||
        (Boolean(item.metadata) && !item.programSessionId));
    const metadataObj = parseCartMetadata(item.metadata);
    const options = parsePricingOptions(programData?.pricingOptions);
    const selectedPackage =
      typeof metadataObj.packageId === "string"
        ? options.find((option) => option.id === metadataObj.packageId)
        : undefined;
    const isOnCourse = Boolean(
      metadataObj.isOnCourse || selectedPackage?.isOnCourse,
    );

    if (isOnCourse) {
      const hasExplicitPackageId =
        typeof metadataObj.packageId === "string" &&
        metadataObj.packageId.length > 0;
      const currentPackage = hasExplicitPackageId
        ? selectedPackage?.isOnCourse
          ? selectedPackage
          : undefined
        : options.find((option) => option.isOnCourse);
      if (!currentPackage) {
        return {
          success: false,
          error:
            "The selected on-course package is no longer available. Please remove it from your cart.",
        };
      }
      const resolved = findOnCoursePackageForPlayers(
        options,
        currentPackage,
        quantity,
      );
      if (!resolved) {
        const range = getOnCoursePlayerRange(options, currentPackage);
        return {
          success: false,
          error: range
            ? `On-course coaching is limited to ${range.max} golfer${range.max === 1 ? "" : "s"}.`
            : "No on-course package is available for this number of golfers.",
        };
      }

      // Verify selected on-course time slots have not passed or been booked
      const ocSlots = Array.isArray(metadataObj.slots)
        ? (metadataObj.slots as Array<{
            date?: string;
            startTime?: string;
            endTime?: string;
          }>)
        : metadataObj.date && metadataObj.startTime && metadataObj.endTime
          ? [
              {
                date: String(metadataObj.date),
                startTime: String(metadataObj.startTime),
                endTime: String(metadataObj.endTime),
              },
            ]
          : [];
      const availType: "adult" | "junior" =
        item.registrationType === "junior" ||
        programData.type === "junior" ||
        programData.type === "junior_private"
          ? "junior"
          : "adult";
      const nowOc = new Date();
      for (const s of ocSlots) {
        if (!s.date || !s.startTime || !s.endTime) continue;
        const normD = normalizeDateString(s.date);
        const startDt = zonedSlotTimeToUtc(normD, s.startTime, "America/New_York");
        const endDt = zonedSlotTimeToUtc(normD, s.endTime, "America/New_York");
        if (startDt <= nowOc) {
          return {
            success: false,
            error: `The selected slot on ${formatSlotDateDisplay(normD)} at ${formatTime12h(s.startTime)} has already passed.`,
          };
        }
        const withinAvail = await isWithinInstructorAvailability(
          availType,
          normD,
          s.startTime,
          s.endTime,
        );
        const slotCheck = withinAvail
          ? await checkTimeSlotAvailability(startDt, endDt)
          : { available: false as const, reason: undefined };
        if (!slotCheck.available) {
          return {
            success: false,
            error:
              slotCheck.reason === "session_conflict"
                ? `The selected slot on ${formatSlotDateDisplay(normD)} at ${formatTime12h(s.startTime)} conflicts with a scheduled class. Please choose another time.`
                : `The selected slot on ${formatSlotDateDisplay(normD)} at ${formatTime12h(s.startTime)} is no longer available. Please choose another time.`,
          };
        }
      }

      const nextMetadata = applyPackageToMetadata(item.metadata, resolved);
      const priceAtAdd = perPlayerUnitPrice(
        Number(resolved.price),
        Number(resolved.playersCount) || 1,
      );

      await withTransaction(async (tx) => {
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtext(${`cart_lock_${cartData.id}`}))`,
        );
        await tx
          .update(cartItemTable)
          .set({
            quantity,
            priceAtAdd,
            metadata: nextMetadata,
          })
          .where(eq(cartItemTable.id, itemId));
      });

      return {
        success: true,
        message: "Cart updated",
      };
    }

    // Enforce exact player count for non-on-course private packages (cannot inflate 1-on-1 lesson quantity)
    if (isPrivate && !isOnCourse) {
      const basePlayersCount = Number(selectedPackage?.playersCount) || 1;
      if (quantity !== basePlayersCount) {
        return {
          success: false,
          error: `This private lesson package is for ${basePlayersCount} ${basePlayersCount === 1 ? "golfer" : "golfers"}.`,
        };
      }
    }

    const isDecreasing = quantity < item.quantity;

    // Per-slot capacity check on Series items (always allow stepping down quantity)
    if (!isDecreasing && isSeries && item.programSessionId && item.metadata) {
      const session = await getProgramSessionById(item.programSessionId);
      if (!session || !session.isActive) {
        return {
          success: false,
          error: "This series session is no longer available.",
        };
      }

      const capacity =
        programData?.seriesCapacityPerSlot != null
          ? programData.seriesCapacityPerSlot
          : session.capacity;
      const meta = parseCartMetadata(item.metadata);
      const slots = Array.isArray(meta.slots)
        ? (meta.slots as Array<{ date: string; startTime: string }>)
        : meta.date
          ? [{ date: String(meta.date), startTime: String(meta.startTime) }]
          : [];

      const sessionSchedule = parseSchedule(session.schedule) ?? [];
      const nowSeries = new Date();
      for (const slot of slots) {
        const normalizedDate = normalizeDateString(slot.date);
        const matchedSchedSlot = sessionSchedule.find(
          (ss) =>
            normalizeDateString(ss.date) === normalizedDate &&
            ss.startTime === slot.startTime,
        );
        if (!matchedSchedSlot) {
          return {
            success: false,
            error: `The slot on ${formatSlotDateDisplay(normalizedDate)} at ${formatTime12h(slot.startTime)} is no longer on the schedule.`,
          };
        }
        const slotStart = fromZonedTime(
          `${normalizedDate} ${slot.startTime}`,
          "America/New_York",
        );
        if (slotStart <= nowSeries) {
          return {
            success: false,
            error: `The slot on ${formatSlotDateDisplay(normalizedDate)} at ${formatTime12h(slot.startTime)} has already started or passed.`,
          };
        }
        const slotCap = resolveSlotCapacity({
          slotCapacity: matchedSchedSlot.capacity,
          isSeries: true,
          seriesCapacityPerSlot: capacity,
          sessionCapacity: session.capacity,
        });
        if (isUnlimitedCapacity(slotCap)) continue;
        const enrolledCount = await getSlotEnrollmentCount(
          item.programSessionId,
          normalizedDate,
          slot.startTime,
        );
        const otherInCartForSlot = cartData.items
          .filter(
            (i) =>
              i.id !== item.id && i.programSessionId === item.programSessionId,
          )
          .reduce((sum, i) => {
            const iMeta = parseCartMetadata(i.metadata);
            const iSlots = Array.isArray(iMeta.slots)
              ? (iMeta.slots as Array<{ date?: string; startTime?: string }>)
              : iMeta.date
                ? [
                    {
                      date: String(iMeta.date),
                      startTime: String(iMeta.startTime ?? ""),
                    },
                  ]
                : [];
            const matches = iSlots.some(
              (s) =>
                normalizeDateString(String(s.date ?? "")) === normalizedDate &&
                s.startTime === slot.startTime,
            );
            return matches ? sum + i.quantity : sum;
          }, 0);

        if (enrolledCount + otherInCartForSlot + quantity > slotCap) {
          const availableForItem = Math.max(
            0,
            slotCap - enrolledCount - otherInCartForSlot,
          );
          return {
            success: false,
            error: `Only ${availableForItem} ${availableForItem === 1 ? "spot is" : "spots are"} available on ${formatSlotDateDisplay(normalizedDate)} at ${formatTime12h(slot.startTime)}.`,
          };
        }
      }
    }

    if (!isDecreasing && item.programSessionId && !isSeries && !isPrivate) {
      const { available, remaining } = await checkProgramSessionCapacity(
        item.programSessionId,
      );
      if (!available && quantity > 0) {
        return {
          success: false,
          error: "This session is no longer available.",
        };
      }

      const otherInCart = cartData.items
        .filter(
          (i) =>
            i.id !== item.id && i.programSessionId === item.programSessionId,
        )
        .reduce((sum, i) => sum + i.quantity, 0);

      if (otherInCart + quantity > remaining) {
        const availableForItem = Math.max(0, remaining - otherInCart);
        return {
          success: false,
          error: `Only ${availableForItem} ${availableForItem === 1 ? "spot is" : "spots are"} available.`,
        };
      }
    }

    const updateTxResult = await withTransaction(async (tx) => {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtext(${`cart_lock_${cartData.id}`}))`,
      );

      const lockedItems = await tx
        .select()
        .from(cartItemTable)
        .where(eq(cartItemTable.cartId, cartData.id));

      const lockedCurrentItem = lockedItems.find((i) => i.id === item.id);
      const isDecreasingLocked = lockedCurrentItem
        ? quantity < lockedCurrentItem.quantity
        : isDecreasing;

      if (!isDecreasingLocked && isSeries && item.programSessionId && item.metadata) {
        const session = await getProgramSessionById(item.programSessionId);
        if (!session || !session.isActive) {
          return {
            success: false as const,
            error: "This series session is no longer available.",
          };
        }
        const capacity =
          programData?.seriesCapacityPerSlot != null
            ? programData.seriesCapacityPerSlot
            : session.capacity;
        const meta = parseCartMetadata(item.metadata);
        const slots = Array.isArray(meta.slots)
          ? (meta.slots as Array<{ date: string; startTime: string }>)
          : meta.date
            ? [{ date: String(meta.date), startTime: String(meta.startTime) }]
            : [];

        const lockedSchedule = parseSchedule(session.schedule) ?? [];
        for (const slot of slots) {
          const normalizedDate = normalizeDateString(slot.date);
          const matchedSchedSlot = lockedSchedule.find(
            (ss) =>
              normalizeDateString(ss.date) === normalizedDate &&
              ss.startTime === slot.startTime,
          );
          const slotCap = resolveSlotCapacity({
            slotCapacity: matchedSchedSlot?.capacity,
            isSeries: true,
            seriesCapacityPerSlot: capacity,
            sessionCapacity: session.capacity,
          });
          if (isUnlimitedCapacity(slotCap)) continue;
          const enrolledCount = await getSlotEnrollmentCount(
            item.programSessionId,
            normalizedDate,
            slot.startTime,
          );
          const otherInCartForSlot = lockedItems
            .filter(
              (i) =>
                i.id !== item.id &&
                i.programSessionId === item.programSessionId,
            )
            .reduce((sum, i) => {
              const iMeta = parseCartMetadata(i.metadata);
              const iSlots = Array.isArray(iMeta.slots)
                ? (iMeta.slots as Array<{ date?: string; startTime?: string }>)
                : iMeta.date
                  ? [
                      {
                        date: String(iMeta.date),
                        startTime: String(iMeta.startTime ?? ""),
                      },
                    ]
                  : [];
              const matches = iSlots.some(
                (s) =>
                  normalizeDateString(String(s.date ?? "")) === normalizedDate &&
                  s.startTime === slot.startTime,
              );
              return matches ? sum + i.quantity : sum;
            }, 0);

          if (enrolledCount + otherInCartForSlot + quantity > slotCap) {
            const availableForItem = Math.max(
              0,
              slotCap - enrolledCount - otherInCartForSlot,
            );
            return {
              success: false as const,
              error: `Only ${availableForItem} ${availableForItem === 1 ? "spot is" : "spots are"} available on ${formatSlotDateDisplay(normalizedDate)} at ${formatTime12h(slot.startTime)}.`,
            };
          }
        }
      }

      if (!isDecreasingLocked && item.programSessionId && !isSeries && !isPrivate) {
        const { available, remaining } = await checkProgramSessionCapacity(
          item.programSessionId,
        );
        if (!available && quantity > 0) {
          return {
            success: false as const,
            error: "This session is no longer available.",
          };
        }
        const otherInCart = lockedItems
          .filter(
            (i) =>
              i.id !== item.id && i.programSessionId === item.programSessionId,
          )
          .reduce((sum, i) => sum + i.quantity, 0);

        if (otherInCart + quantity > remaining) {
          const availableForItem = Math.max(0, remaining - otherInCart);
          return {
            success: false as const,
            error: `Only ${availableForItem} ${availableForItem === 1 ? "spot is" : "spots are"} available.`,
          };
        }
      }

      await updateCartItemQuantity(itemId, quantity, tx);
      return { success: true as const };
    });

    if (!updateTxResult.success) {
      return updateTxResult;
    }

    let priceUpdates: Awaited<
      ReturnType<typeof reconcileCartPricing>
    >["priceUpdates"] = [];
    if (cartData.items.length > 0) {
      const reconcileResult = await reconcileCartPricing(
        cartData.items.map((i) => (i.id === itemId ? { ...i, quantity } : i)),
      );
      priceUpdates = reconcileResult.priceUpdates;
    }

    return {
      success: true,
      message: "Cart updated",
      ...(priceUpdates.length > 0 ? { priceUpdates } : {}),
    };
  } catch (error) {
    console.error("Error updating cart:", error);
    return { success: false, error: "Failed to update cart" };
  }
}

/**
 * Clear the entire cart
 */
export async function emptyCart() {
  try {
    const sessionId = await getSessionId();

    if (!sessionId) {
      return { success: true, message: "Cart is already empty" };
    }

    const cartData = await getCartWithItems(sessionId);

    if (cartData) {
      await clearCart(cartData.id);
    }

    return { success: true, message: "Cart cleared" };
  } catch (error) {
    console.error("Error clearing cart:", error);
    return { success: false, error: "Failed to clear cart" };
  }
}

/**
 * Check if a program session has availability
 */
export async function checkSessionAvailability(sessionId: string) {
  try {
    const result = await checkProgramSessionCapacity(sessionId);
    // Pass along WHY it's unavailable ("already started", "no longer available")
    // so the page doesn't mislabel those as "Session Full".
    const reason = "error" in result && result.error ? String(result.error) : undefined;
    return {
      success: true,
      available: result.available,
      remaining: result.remaining,
      isUnlimited: "isUnlimited" in result ? Boolean(result.isUnlimited) : false,
      reason,
    };
  } catch (error) {
    console.error("Error checking session availability:", error);
    return { success: false, error: "Failed to check availability" };
  }
}
