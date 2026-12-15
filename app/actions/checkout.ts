"use server";

import { cookies } from "next/headers";
import { and, count, eq, gt, inArray, lt, sql } from "drizzle-orm";
import { fromZonedTime } from "date-fns-tz";
import stripe from "@/lib/stripe";
import { withTransaction, type DbTransaction } from "@/db";
import {
  adultRegistration,
  booking,
  cart as cartTable,
  checkoutSession,
  instructorAvailability,
  juniorProgramRegistration,
  juniorRegistration,
  program,
  programSession,
  seriesSlotEnrollment,
} from "@/db/schema";
import { getCartWithItems, deleteCart } from "@/db/queries/cart";
import {
  createCheckoutSession,
  updateCheckoutSessionPaymentIntent,
} from "@/db/queries/checkout-sessions";
import {
  getGiftCardByCode,
  applyGiftCardRedemption,
} from "@/db/queries/gift-cards";
import {
  getPromoCodeByCode,
  recordPromoCodeRedemption,
} from "@/db/queries/promo-codes";
import { validateCartAvailability } from "@/app/actions/validation";
import { cartItemLineTotal } from "@/lib/pricing-options";
import { calculateSalesTax } from "@/lib/tax";
import {
  formatSlotDateDisplay,
  formatTime12h,
  hasSessionStarted,
  normalizeDateString,
  parseLocalDate,
  parseSchedule,
} from "@/lib/session-schedule";
import { getOrCreateRegularUser } from "@/db/queries/users";
import { getProgramById, getProgramSessionById } from "@/db/queries/programs";
import { sendRegistrationConfirmationEmail } from "@/lib/email";
import {
  getActiveGoogleCalendarIntegration,
  notifyIfGoogleCalendarConflict,
  syncSessionEnrollmentToGoogleCalendar,
  updateGoogleCalendarTokens,
} from "@/db/queries/google-calendar";
import { createEvent } from "@/lib/google-calendar";
import { updateBooking } from "@/db/queries/bookings";

const CART_SESSION_COOKIE = "cart_session_id";

interface AdultFormData {
  firstName: string;
  lastName: string;
  email: string;
  phoneNumber: string;
  additionalComments?: string;
}

interface JuniorFormData {
  primaryContactFirstName: string;
  primaryContactLastName: string;
  primaryContactEmail: string;
  primaryContactPhone: string;
  phoneType: "mobile" | "home" | "work";
  preferredContactMethod: "text" | "email";
  childFirstName: string;
  childLastName: string;
  childAge: number;
  childExperienceLevel: string;
  hasOwnClubs: boolean;
  friendsToGroupWith?: string;
  additionalComments?: string;
}

interface CheckoutItem {
  cartItemId: string;
  programId: string;
  programSessionId?: string;
  registrationType: "adult" | "junior";
  formData: AdultFormData | JuniorFormData;
  metadata?: string;
}

interface CheckoutData {
  items: CheckoutItem[];
  totalAmount: number;
  discountCode?: string;
  discountType?: "gift_card" | "promo";
  discountId?: string;
  discountAmount?: number;
}

class CheckoutConflictError extends Error {
  itemErrors: string[];
  constructor(message: string, itemErrors?: string[]) {
    super(message);
    this.name = "CheckoutConflictError";
    this.itemErrors = itemErrors && itemErrors.length > 0 ? itemErrors : [message];
  }
}

/**
 * Process checkout - creates payment intent with all form data stored in database
 * Registrations are created ONLY after payment succeeds (in webhook), or atomically
 * inside a Postgres transaction for $0 full-coverage orders.
 */
export async function createCheckoutPaymentIntent(data: CheckoutData) {
  try {
    const cookieStore = await cookies();
    const sessionId = cookieStore.get(CART_SESSION_COOKIE)?.value;

    if (!sessionId) {
      return {
        success: false,
        error: "No cart session found. Please return to your cart.",
      };
    }

    // Verify cart exists and matches
    const cart = await getCartWithItems(sessionId);

    if (!cart || cart.items.length === 0) {
      return {
        success: false,
        error: "Your cart is empty or has already been checked out.",
      };
    }

    // Validate exact per-cartItemId counts match the DB cart
    const submittedCountByCartItem = new Map<string, number>();
    for (const submitted of data.items) {
      submittedCountByCartItem.set(
        submitted.cartItemId,
        (submittedCountByCartItem.get(submitted.cartItemId) ?? 0) + 1,
      );
    }

    let cartMatchesExactly =
      submittedCountByCartItem.size === cart.items.length;
    if (cartMatchesExactly) {
      for (const dbItem of cart.items) {
        if (submittedCountByCartItem.get(dbItem.id) !== dbItem.quantity) {
          cartMatchesExactly = false;
          break;
        }
      }
    }

    if (!cartMatchesExactly) {
      return {
        success: false,
        error:
          "Your cart has changed since you started checkout. Please return to your cart and try again.",
      };
    }

    // --------------------------------------------------------
    // CAPACITY & AVAILABILITY CHECK
    // --------------------------------------------------------
    const availability = await validateCartAvailability(cart.items);
    if (!availability.valid) {
      const itemErrorList =
        availability.itemErrors?.map((e) => e.message) ||
        (availability.errors ? Object.values(availability.errors) : []);

      return {
        success: false,
        error:
          itemErrorList.length === 1
            ? itemErrorList[0]
            : "One or more items in your cart are no longer available. Please return to your cart to resolve the issue.",
        itemErrors: itemErrorList,
        availabilityError: true,
      };
    }

    // Re-fetch cart after price reconciliation during validation
    const refreshedCart = await getCartWithItems(sessionId);
    if (!refreshedCart || refreshedCart.items.length === 0) {
      return { success: false, error: "Cart not found." };
    }

    // --------------------------------------------------------
    // STRICT TOTAL CALCULATION
    // --------------------------------------------------------
    const serverTotalAmount = refreshedCart.items.reduce((sum, item) => {
      return sum + cartItemLineTotal(item);
    }, 0);

    // Map submitted forms strictly to authoritative DB cart item fields
    const normalizedItems: NormalizedCheckoutItem[] = [];
    for (const item of data.items) {
      const cartMatch = refreshedCart.items.find(
        (ci) => ci.id === item.cartItemId,
      );
      if (!cartMatch) {
        return {
          success: false,
          error:
            "One of the items in your checkout is no longer in your cart. Please return to your cart.",
        };
      }

      const authoritativeRegType: "adult" | "junior" =
        cartMatch.registrationType === "junior" ? "junior" : "adult";
      const unitPrice = (
        cartItemLineTotal(cartMatch) / Math.max(1, cartMatch.quantity)
      ).toFixed(2);

      normalizedItems.push({
        cartItemId: cartMatch.id,
        programId: cartMatch.programId,
        programSessionId: cartMatch.programSessionId || undefined,
        registrationType: authoritativeRegType,
        formData: item.formData as unknown as Record<string, unknown>,
        metadata: cartMatch.metadata || undefined,
        priceAtAdd: unitPrice,
      });
    }

    const primaryEmail = getPrimaryEmail(normalizedItems[0]);
    const primaryName = getPrimaryName(normalizedItems[0]);
    const checkoutId = crypto.randomUUID();

    // --------------------------------------------------------
    // SERVER-SIDE DISCOUNT & TAX VALIDATION
    // Return an explicit error if an applied discount is no longer valid
    // instead of silently charging full price.
    // --------------------------------------------------------
    let validatedPromoAmount = 0;
    let validatedGiftCardAmount = 0;
    let validatedDiscountAmount = 0;
    let discountMetadata: Record<string, string> = {};
    let validatedPromoId: string | undefined;
    let validatedGiftCardId: string | undefined;

    if (
      data.discountCode &&
      data.discountType === "promo" &&
      data.discountId
    ) {
      const promo = await getPromoCodeByCode(data.discountCode);
      if (!promo || !promo.isActive) {
        return {
          success: false,
          error: `Promo code "${data.discountCode}" is no longer active. Please remove it and try again.`,
        };
      }

      const now = new Date();
      if (promo.validFrom && now < promo.validFrom) {
        return {
          success: false,
          error: `Promo code "${data.discountCode}" is not yet active.`,
        };
      }
      if (promo.validUntil && now > promo.validUntil) {
        return {
          success: false,
          error: `Promo code "${data.discountCode}" has expired. Please remove it and try again.`,
        };
      }
      if (promo.maxUses !== null && promo.currentUses >= promo.maxUses) {
        return {
          success: false,
          error: `Promo code "${data.discountCode}" has reached its maximum number of uses. Please remove it and try again.`,
        };
      }

      if (promo.discountType === "percentage") {
        validatedPromoAmount = Math.min(
          serverTotalAmount,
          Math.round(serverTotalAmount * parseFloat(promo.discountValue)) / 100,
        );
      } else {
        validatedPromoAmount = Math.min(
          serverTotalAmount,
          parseFloat(promo.discountValue),
        );
      }
      validatedPromoAmount = Math.round(validatedPromoAmount * 100) / 100;
      validatedPromoId = promo.id;
      discountMetadata = {
        promoCodeId: promo.id,
        promoAmount: validatedPromoAmount.toFixed(2),
        discountType: "promo",
        discountCode: promo.code,
      };
    }

    const taxableSubtotal = Math.max(
      0,
      Math.round((serverTotalAmount - validatedPromoAmount) * 100) / 100,
    );

    const taxResult = await calculateSalesTax({
      amountCents: Math.round(taxableSubtotal * 100),
      reference: checkoutId,
    });
    const taxAmount = taxResult.taxCents / 100;
    const grossTotalWithTax = taxResult.totalCents / 100;

    if (
      data.discountCode &&
      data.discountType === "gift_card" &&
      data.discountId
    ) {
      const giftCard = await getGiftCardByCode(data.discountCode);
      if (
        !giftCard ||
        !giftCard.isActive ||
        giftCard.status !== "active" ||
        parseFloat(giftCard.currentBalance) <= 0
      ) {
        return {
          success: false,
          error:
            "Your applied gift card is no longer active or has no remaining balance. Please remove it and try again.",
        };
      }

      const balance = parseFloat(giftCard.currentBalance);
      validatedGiftCardAmount =
        Math.round(Math.min(balance, grossTotalWithTax) * 100) / 100;
      validatedGiftCardId = giftCard.id;
      discountMetadata = {
        giftCardId: giftCard.id,
        giftCardAmount: validatedGiftCardAmount.toFixed(2),
        discountType: "gift_card",
        discountCode: giftCard.code,
      };
    }

    validatedDiscountAmount =
      validatedGiftCardAmount > 0
        ? validatedGiftCardAmount
        : validatedPromoAmount;

    const rawChargeAmount = Math.max(
      0,
      Math.round((grossTotalWithTax - validatedGiftCardAmount) * 100) / 100,
    );
    const rawChargeAmountCents = Math.round(rawChargeAmount * 100);
    // Waive sub-$0.50 remainders (below Stripe's minimum card charge) and fulfill as $0
    const chargeAmount = rawChargeAmountCents < 50 ? 0 : rawChargeAmount;
    const chargeAmountCents = rawChargeAmountCents < 50 ? 0 : rawChargeAmountCents;

    const discountLabel =
      validatedDiscountAmount > 0
        ? validatedGiftCardAmount > 0
          ? `Gift Card (${data.discountCode?.slice(0, 4)}...)`
          : `Promo (${data.discountCode})`
        : undefined;

    const orderSummary = {
      subtotalAmount: serverTotalAmount.toFixed(2),
      discountAmount: validatedDiscountAmount.toFixed(2),
      taxAmount: taxAmount.toFixed(2),
      totalAmount: chargeAmount.toFixed(2),
      taxInclusive: taxResult.inclusive,
      ...(discountLabel ? { discountLabel } : {}),
    };

    // --------------------------------------------------------
    // FULL COVERAGE ($0 order): Gift card or 100% promo covers entire order
    // Fulfill everything atomically inside a single Postgres transaction!
    // --------------------------------------------------------
    if (chargeAmountCents <= 0) {
      const syntheticPaymentId = validatedGiftCardId
        ? `gift_card_full_${checkoutId}`
        : validatedPromoId
          ? `promo_full_${checkoutId}`
          : `free_order_${checkoutId}`;

      try {
        const txOutcome = await withTransaction(async (tx) => {
          // Serialize double-submits / concurrent tabs on the same cart
          await tx.execute(
            sql`SELECT pg_advisory_xact_lock(hashtext(${`cart_fulfill_${cart.id}`}))`,
          );

          // Confirm cart still exists inside lock (rejects racing duplicate submits)
          const [stillExistsCart] = await tx
            .select({ id: cartTable.id })
            .from(cartTable)
            .where(eq(cartTable.id, cart.id))
            .limit(1);

          if (!stillExistsCart) {
            throw new CheckoutConflictError(
              "This order has already been submitted. Please check your email for confirmation.",
            );
          }

          // Create checkout_session inside the transaction
          const [savedSession] = await tx
            .insert(checkoutSession)
            .values({
              checkoutId,
              cartId: cart.id,
              stripePaymentIntentId: syntheticPaymentId,
              formData: JSON.stringify({
                items: normalizedItems,
                orderSummary,
              }),
              totalAmount: chargeAmount.toFixed(2),
              taxAmount: taxAmount.toFixed(2),
              subtotalAmount: serverTotalAmount.toFixed(2),
              discountAmount: validatedDiscountAmount.toFixed(2),
              taxInclusive: taxResult.inclusive,
              promoCodeId: validatedPromoId,
              giftCardId: validatedGiftCardId,
              customerEmail: primaryEmail,
              customerName: primaryName,
              status: "processing",
            })
            .returning();

          // Redeem gift card / promo code strictly inside transaction (auto-rolled back on any conflict)
          if (validatedGiftCardId && validatedGiftCardAmount > 0) {
            await applyGiftCardRedemption(
              {
                giftCardId: validatedGiftCardId,
                amount: validatedGiftCardAmount,
                checkoutSessionId: savedSession.id,
                stripePaymentIntentId: syntheticPaymentId,
                customerEmail: primaryEmail,
                customerName: primaryName,
                strictBalance: true,
              },
              tx,
            );
          }
          if (validatedPromoId && validatedPromoAmount > 0) {
            await recordPromoCodeRedemption(
              {
                promoCodeId: validatedPromoId,
                promoCode: data.discountCode || validatedPromoId,
                checkoutSessionId: savedSession.id,
                stripePaymentIntentId: syntheticPaymentId,
                customerEmail: primaryEmail,
                customerName: primaryName,
                discountAmount: validatedPromoAmount.toFixed(2),
                strictMaxUses: true,
              },
              tx,
            );
          }

          const fulfillmentResult = await fulfillOrderInTransaction(tx, {
            items: normalizedItems,
            paymentId: syntheticPaymentId,
          });

          await tx
            .update(checkoutSession)
            .set({ status: "completed", completedAt: new Date() })
            .where(eq(checkoutSession.id, savedSession.id));

          await tx.delete(cartTable).where(eq(cartTable.id, cart.id));

          return fulfillmentResult;
        });

        // Post-commit side effects (Stripe Tax, Google Calendar, Conflict Emails, Confirmation Email)
        if (taxResult.calculationId) {
          try {
            await stripe.tax.transactions.createFromCalculation({
              calculation: taxResult.calculationId,
              reference: syntheticPaymentId,
            });
          } catch (taxError) {
            console.error(
              `[Checkout] Failed to record Stripe Tax transaction for ${syntheticPaymentId}:`,
              taxError,
            );
          }
        }

        await runPostCommitSideEffects({
          createdPrivateBookings: txOutcome.createdPrivateBookings,
          updatedSeriesSessions: txOutcome.updatedSeriesSessions,
          updatedGroupSessions: txOutcome.updatedGroupSessions,
          items: normalizedItems,
          paymentId: syntheticPaymentId,
          totalAmount: chargeAmount.toFixed(2),
          recipientEmail: primaryEmail,
        });

        return {
          success: true,
          skipPayment: true,
          checkoutId,
          chargeAmount,
          taxAmount,
        };
      } catch (err) {
        if (err instanceof CheckoutConflictError) {
          return {
            success: false,
            error: err.message,
            itemErrors: err.itemErrors,
            availabilityError: true,
          };
        }
        throw err;
      }
    }

    // Store checkout data in database for Stripe payment flow
    const savedSession = await createCheckoutSession({
      checkoutId,
      cartId: cart.id,
      formData: {
        items: normalizedItems,
        orderSummary,
      },
      totalAmount: chargeAmount.toFixed(2),
      taxAmount: taxAmount.toFixed(2),
      subtotalAmount: serverTotalAmount.toFixed(2),
      discountAmount: validatedDiscountAmount.toFixed(2),
      taxInclusive: taxResult.inclusive,
      promoCodeId: validatedPromoId,
      giftCardId: validatedGiftCardId,
      customerEmail: primaryEmail,
      customerName: primaryName,
    });

    console.log(
      `[Checkout] Created session ${checkoutId} with ${normalizedItems.length} items. DB ID: ${savedSession.id}. Listed: $${serverTotalAmount}. Discount: $${validatedDiscountAmount}. Tax: $${taxAmount}. Charge: $${chargeAmount}. Inclusive: ${taxResult.inclusive}`,
    );

    const metadata: Record<string, string> = {
      checkoutId,
      cartId: cart.id,
      type: "cart_checkout",
      itemCount: normalizedItems.length.toString(),
      reservationBookingIds: "[]",
      groupRegistrationIds: "[]",
      taxAmount: taxAmount.toFixed(2),
      taxInclusive: taxResult.inclusive ? "true" : "false",
      ...(taxResult.calculationId
        ? { taxCalculationId: taxResult.calculationId }
        : {}),
      ...discountMetadata,
    };

    const paymentIntent = await stripe.paymentIntents.create({
      amount: chargeAmountCents,
      currency: "usd",
      metadata,
      automatic_payment_methods: {
        enabled: true,
      },
      receipt_email: primaryEmail,
    });

    if (!paymentIntent.client_secret) {
      return {
        success: false,
        error: "Failed to create payment intent.",
      };
    }

    await updateCheckoutSessionPaymentIntent(checkoutId, paymentIntent.id);

    return {
      success: true,
      clientSecret: paymentIntent.client_secret,
      checkoutId,
      chargeAmount,
      taxAmount,
    };
  } catch (error) {
    console.error("Error processing checkout:", error);
    return {
      success: false,
      error:
        error instanceof Error && error.message
          ? error.message
          : "Failed to process checkout. Please try again.",
    };
  }
}

function getPrimaryName(item: NormalizedCheckoutItem): string {
  if (item.registrationType === "adult") {
    const data = item.formData as unknown as AdultFormData;
    return `${data.firstName} ${data.lastName}`.trim();
  }
  const data = item.formData as unknown as JuniorFormData;
  return `${data.primaryContactFirstName} ${data.primaryContactLastName}`.trim();
}

function getPrimaryEmail(item: NormalizedCheckoutItem): string {
  if (item.registrationType === "adult") {
    return (item.formData as unknown as AdultFormData).email;
  }
  return (item.formData as unknown as JuniorFormData).primaryContactEmail;
}

/**
 * Clear cart after successful payment
 */
export async function clearCartAfterPayment(cartId: string) {
  try {
    await deleteCart(cartId);
    return { success: true };
  } catch (error) {
    console.error("Error clearing cart:", error);
    return { success: false };
  }
}

interface NormalizedCheckoutItem {
  cartItemId: string;
  programId: string;
  programSessionId?: string;
  registrationType: "adult" | "junior";
  formData: Record<string, unknown>;
  metadata?: string;
  priceAtAdd: string;
}

interface CreatedPrivateBookingInfo {
  bookingId: string;
  title: string;
  notes: string;
  startDate: Date;
  endDate: Date;
  type: "adult" | "junior";
}

function parseNormalizedSlots(
  metadata?: string,
): Array<{ date: string; startTime: string; endTime: string }> {
  if (!metadata) return [];
  try {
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
  } catch {
    return [];
  }
}

async function createRegistrationInTx(
  tx: DbTransaction,
  item: NormalizedCheckoutItem,
  paymentId: string,
  paymentAmountOverride?: string,
  bookingId?: string,
) {
  const itemPrice =
    paymentAmountOverride ?? Number(item.priceAtAdd || 0).toFixed(2);
  const now = new Date();

  if (item.registrationType === "adult") {
    const f = item.formData as unknown as AdultFormData;
    const user = await getOrCreateRegularUser(
      {
        firstName: f.firstName,
        lastName: f.lastName,
        email: f.email,
        phoneNumber: f.phoneNumber,
      },
      tx,
    );

    const [reg] = await tx
      .insert(adultRegistration)
      .values({
        userId: user.id,
        programId: item.programId,
        programSessionId: item.programSessionId || null,
        firstName: f.firstName,
        lastName: f.lastName,
        email: f.email,
        phoneNumber: f.phoneNumber,
        additionalComments: f.additionalComments || null,
        bookingId: bookingId || null,
        stripePaymentIntentId: paymentId,
        paymentStatus: "paid",
        paymentAmount: itemPrice,
        paidAt: now,
      })
      .returning();

    return { adultRegId: reg.id };
  }

  const f = item.formData as unknown as JuniorFormData;
  const user = await getOrCreateRegularUser(
    {
      firstName: f.primaryContactFirstName,
      lastName: f.primaryContactLastName,
      email: f.primaryContactEmail,
      phoneNumber: f.primaryContactPhone,
    },
    tx,
  );

  const [juniorReg] = await tx
    .insert(juniorRegistration)
    .values({
      userId: user.id,
      bookingId: bookingId || null,
      primaryContactFirstName: f.primaryContactFirstName,
      primaryContactLastName: f.primaryContactLastName,
      primaryContactEmail: f.primaryContactEmail,
      primaryContactPhone: f.primaryContactPhone,
      phoneType: f.phoneType,
      preferredContactMethod: f.preferredContactMethod,
      childFirstName: f.childFirstName,
      childLastName: f.childLastName,
      childAge: f.childAge,
      childExperienceLevel: f.childExperienceLevel,
      hasOwnClubs: f.hasOwnClubs,
      friendsToGroupWith: f.friendsToGroupWith || null,
      additionalComments: f.additionalComments || null,
    })
    .returning();

  const [programReg] = await tx
    .insert(juniorProgramRegistration)
    .values({
      juniorRegistrationId: juniorReg.id,
      programId: item.programId,
      programSessionId: item.programSessionId || null,
      stripePaymentIntentId: paymentId,
      paymentStatus: "paid",
      paymentAmount: itemPrice,
      paidAt: now,
    })
    .returning();

  return { juniorProgramRegId: programReg.id };
}

/**
 * Splits a multi-slot package price across `slotCount` bookings so that the sum
 * of `paymentAmount` equals `totalPrice` to the penny (no N× revenue inflation).
 */
function splitPriceForSlot(
  totalPrice: number,
  slotIndex: number,
  slotCount: number,
): string {
  if (slotCount <= 1) return totalPrice.toFixed(2);
  const totalCents = Math.round(totalPrice * 100);
  const baseCents = Math.floor(totalCents / slotCount);
  const remainder = totalCents - baseCents * slotCount;
  const slotCents = slotIndex === 0 ? baseCents + remainder : baseCents;
  return (slotCents / 100).toFixed(2);
}

/**
 * Atomically checks and inserts all Private Bookings, Series Slot Enrollments,
 * and Group Session Registrations inside a single transaction.
 * Throws CheckoutConflictError (rolling back everything) if ANY item conflicts.
 */
async function fulfillOrderInTransaction(
  tx: DbTransaction,
  params: {
    items: NormalizedCheckoutItem[];
    paymentId: string;
  },
) {
  const { items, paymentId } = params;
  const programCache = new Map<
    string,
    typeof program.$inferSelect | null
  >();

  const getCachedProgram = async (programId: string) => {
    if (!programCache.has(programId)) {
      const [row] = await tx
        .select()
        .from(program)
        .where(eq(program.id, programId))
        .limit(1);
      programCache.set(programId, row ?? null);
    }
    return programCache.get(programId) ?? null;
  };

  const createdPrivateBookings: CreatedPrivateBookingInfo[] = [];
  const updatedSeriesSessions = new Map<
    string,
    Array<{ date: string; startTime: string }>
  >();
  const updatedGroupSessions = new Set<string>();

  // Classify items
  const privateBookingGroups = new Map<
    string,
    {
      slot: { date: string; startTime: string; endTime: string };
      entries: Array<{
        item: NormalizedCheckoutItem;
        slotIndex: number;
        totalSlots: number;
      }>;
    }
  >();
  const seriesItems: Array<{
    item: NormalizedCheckoutItem;
    programRow: typeof program.$inferSelect;
    slots: Array<{ date: string; startTime: string; endTime: string }>;
  }> = [];
  const groupItems: Array<{
    item: NormalizedCheckoutItem;
    programRow: typeof program.$inferSelect;
  }> = [];

  for (const item of items) {
    const programRow = await getCachedProgram(item.programId);
    if (!programRow || !programRow.isActive) {
      throw new CheckoutConflictError(
        `${programRow?.name || "A program in your cart"} is no longer available.`,
      );
    }

    const isSeries = programRow.schedulingType === "series";
    const isPrivate =
      !isSeries &&
      (programRow.schedulingType === "appointment" ||
        programRow.type === "private" ||
        programRow.type === "junior_private" ||
        programRow.id === "f89b62ee-ffda-421d-a525-8bd2a580f24e" ||
        programRow.id === "754bf4be-0ef6-4123-b5ff-b107e03c2f10" ||
        (Boolean(item.metadata) && !item.programSessionId));

    if (isPrivate) {
      const slots = parseNormalizedSlots(item.metadata);
      if (slots.length === 0) {
        throw new CheckoutConflictError(
          `${programRow.name} is missing a selected time slot.`,
        );
      }
      slots.forEach((slot, slotIndex) => {
        const key = `${slot.date}-${slot.startTime}-${slot.endTime}`;
        const existing = privateBookingGroups.get(key) ?? {
          slot,
          entries: [],
        };
        existing.entries.push({
          item,
          slotIndex,
          totalSlots: slots.length,
        });
        privateBookingGroups.set(key, existing);
      });
    } else if (isSeries) {
      const slots = parseNormalizedSlots(item.metadata);
      if (!item.programSessionId || slots.length === 0) {
        throw new CheckoutConflictError(
          `${programRow.name} is missing session or slot details.`,
        );
      }
      seriesItems.push({ item, programRow, slots });
    } else {
      groupItems.push({ item, programRow });
    }
  }

async function isWithinAvailabilityInTx(
  tx: DbTransaction,
  type: "adult" | "junior",
  dateStr: string,
  startTime: string,
  endTime: string,
): Promise<boolean> {
  const normalizedDate = normalizeDateString(dateStr);
  const rows = await tx
    .select({ schedule: instructorAvailability.schedule })
    .from(instructorAvailability)
    .where(eq(instructorAvailability.type, type));

  const toMinutes = (hhmm: string) => {
    const [h, m] = hhmm.split(":").map(Number);
    return h * 60 + m;
  };
  const reqStart = toMinutes(startTime);
  const reqEnd = toMinutes(endTime);
  if (Number.isNaN(reqStart) || Number.isNaN(reqEnd) || reqEnd <= reqStart) {
    return false;
  }

  const intervals: Array<{ start: number; end: number }> = [];
  for (const row of rows) {
    const slots = parseSchedule(row.schedule);
    if (!slots) continue;
    for (const slot of slots) {
      if (normalizeDateString(slot.date) !== normalizedDate) continue;
      const s = toMinutes(slot.startTime);
      const e = toMinutes(slot.endTime);
      if (!Number.isNaN(s) && !Number.isNaN(e) && e > s) {
        intervals.push({ start: s, end: e });
      }
    }
  }
  if (intervals.length === 0) return false;
  intervals.sort((a, b) => a.start - b.start);
  const merged: Array<{ start: number; end: number }> = [intervals[0]];
  for (let i = 1; i < intervals.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = intervals[i];
    if (curr.start <= prev.end) {
      prev.end = Math.max(prev.end, curr.end);
    } else {
      merged.push({ ...curr });
    }
  }
  return merged.some((win) => reqStart >= win.start && reqEnd <= win.end);
}

  const now = new Date();

  // 1. PRIVATE INSTRUCTION BOOKINGS (serialized via transaction-scoped advisory lock)
  if (privateBookingGroups.size > 0) {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext('private_booking_global'))`,
    );

    const parsedGroups: Array<{
      slot: { date: string; startTime: string; endTime: string };
      startDate: Date;
      endDate: Date;
      entries: Array<{
        item: NormalizedCheckoutItem;
        slotIndex: number;
        totalSlots: number;
      }>;
    }> = [];

    for (const group of privateBookingGroups.values()) {
      const firstProg = await getCachedProgram(group.entries[0].item.programId);
      const groupProgramName = firstProg?.name || "Private Instruction";
      const availType: "adult" | "junior" =
        group.entries[0].item.registrationType === "junior" ||
        firstProg?.type === "junior"
          ? "junior"
          : "adult";
      const startDate = fromZonedTime(
        `${group.slot.date} ${group.slot.startTime}`,
        "America/New_York",
      );
      const endDate = fromZonedTime(
        `${group.slot.date} ${group.slot.endTime}`,
        "America/New_York",
      );
      if (
        Number.isNaN(startDate.getTime()) ||
        Number.isNaN(endDate.getTime()) ||
        endDate <= startDate
      ) {
        throw new CheckoutConflictError("Invalid private instruction time slot.");
      }

      if (startDate <= now) {
        throw new CheckoutConflictError(
          `${groupProgramName} on ${formatSlotDateDisplay(group.slot.date)} at ${formatTime12h(group.slot.startTime)} has already passed.`,
        );
      }

      // Verify slot still falls within instructor availability
      const withinAvail = await isWithinAvailabilityInTx(
        tx,
        availType,
        group.slot.date,
        group.slot.startTime,
        group.slot.endTime,
      );
      if (!withinAvail) {
        throw new CheckoutConflictError(
          `${groupProgramName} on ${formatSlotDateDisplay(group.slot.date)} at ${formatTime12h(group.slot.startTime)} is no longer within instructor availability.`,
        );
      }

      // Check overlap with other groups in this same order
      const internalOverlap = parsedGroups.some(
        (other) => other.startDate < endDate && other.endDate > startDate,
      );
      if (internalOverlap) {
        throw new CheckoutConflictError(
          `Your cart contains overlapping ${groupProgramName} slots on ${formatSlotDateDisplay(group.slot.date)} at ${formatTime12h(group.slot.startTime)}.`,
        );
      }

      // Check confirmed or conflicted bookings in DB
      const [conflictBooking] = await tx
        .select({ id: booking.id })
        .from(booking)
        .where(
          and(
            inArray(booking.status, ["confirmed", "conflict"]),
            lt(booking.startTime, endDate),
            gt(booking.endTime, startDate),
          ),
        )
        .limit(1);

      if (conflictBooking) {
        throw new CheckoutConflictError(
          `${groupProgramName} on ${formatSlotDateDisplay(group.slot.date)} at ${formatTime12h(group.slot.startTime)} is no longer available — another customer has already booked this time.`,
        );
      }

      // Check active program sessions of active programs in DB (widen endDate by 24h for midnight-UTC endDates)
      const dayBufferStart = new Date(
        startDate.getTime() - 24 * 60 * 60 * 1000,
      );
      const overlappingSessions = await tx
        .select({
          startDate: programSession.startDate,
          endDate: programSession.endDate,
          schedule: programSession.schedule,
        })
        .from(programSession)
        .innerJoin(program, eq(programSession.programId, program.id))
        .where(
          and(
            eq(programSession.isActive, true),
            eq(program.isActive, true),
            lt(programSession.startDate, endDate),
            gt(programSession.endDate, dayBufferStart),
          ),
        );

      for (const sess of overlappingSessions) {
        const sSlots = parseSchedule(sess.schedule);
        if (sSlots && sSlots.length > 0) {
          const overlaps = sSlots.some((ss) => {
            const d = normalizeDateString(ss.date);
            const sStart = fromZonedTime(
              `${d} ${ss.startTime}`,
              "America/New_York",
            );
            const sEnd = fromZonedTime(
              `${d} ${ss.endTime}`,
              "America/New_York",
            );
            return sStart < endDate && sEnd > startDate;
          });
          if (overlaps) {
            throw new CheckoutConflictError(
              `${groupProgramName} on ${formatSlotDateDisplay(group.slot.date)} at ${formatTime12h(group.slot.startTime)} conflicts with a scheduled class.`,
            );
          }
        } else if (sess.startDate < endDate && sess.endDate > startDate) {
          throw new CheckoutConflictError(
            `${groupProgramName} on ${formatSlotDateDisplay(group.slot.date)} at ${formatTime12h(group.slot.startTime)} conflicts with a scheduled class.`,
          );
        }
      }

      parsedGroups.push({
        slot: group.slot,
        startDate,
        endDate,
        entries: group.entries,
      });
    }

    // All private slots validated cleanly -> insert atomically
    for (const group of parsedGroups) {
      const firstItem = group.entries[0].item;
      const ownerUser =
        firstItem.registrationType === "adult"
          ? await getOrCreateRegularUser(
              {
                firstName: (firstItem.formData as unknown as AdultFormData)
                  .firstName,
                lastName: (firstItem.formData as unknown as AdultFormData)
                  .lastName,
                email: (firstItem.formData as unknown as AdultFormData).email,
                phoneNumber: (firstItem.formData as unknown as AdultFormData)
                  .phoneNumber,
              },
              tx,
            )
          : await getOrCreateRegularUser(
              {
                firstName: (firstItem.formData as unknown as JuniorFormData)
                  .primaryContactFirstName,
                lastName: (firstItem.formData as unknown as JuniorFormData)
                  .primaryContactLastName,
                email: (firstItem.formData as unknown as JuniorFormData)
                  .primaryContactEmail,
                phoneNumber: (firstItem.formData as unknown as JuniorFormData)
                  .primaryContactPhone,
              },
              tx,
            );

      const participantLines = group.entries.map(({ item: cItem }) => {
        if (cItem.registrationType === "adult") {
          const f = cItem.formData as unknown as AdultFormData;
          return `- ${f.firstName} ${f.lastName} (adult)`;
        }
        const f = cItem.formData as unknown as JuniorFormData;
        return `- ${f.childFirstName} ${f.childLastName} (junior)`;
      });

      const notes = [
        `Private Lesson Group (${group.entries.length} participant${group.entries.length === 1 ? "" : "s"})`,
        ...participantLines,
      ].join("\n");

      const firstTypeLabel =
        firstItem.registrationType === "adult" ? "Adult" : "Junior";
      const title = `${firstTypeLabel} Lesson (${group.entries.length} participant${group.entries.length === 1 ? "" : "s"})`;

      const [newBooking] = await tx
        .insert(booking)
        .values({
          title,
          userId: ownerUser.id,
          startTime: group.startDate,
          endTime: group.endDate,
          type: firstItem.registrationType,
          status: "confirmed",
          notes,
        })
        .returning();

      for (const entry of group.entries) {
        const splitAmount = splitPriceForSlot(
          Number(entry.item.priceAtAdd || 0),
          entry.slotIndex,
          entry.totalSlots,
        );
        await createRegistrationInTx(
          tx,
          entry.item,
          paymentId,
          splitAmount,
          newBooking.id,
        );
      }

      createdPrivateBookings.push({
        bookingId: newBooking.id,
        title,
        notes,
        startDate: group.startDate,
        endDate: group.endDate,
        type: firstItem.registrationType,
      });
    }
  }

  // 2. SERIES REGISTRATIONS (lock each program_session row FOR UPDATE, verify ALL slots BEFORE inserting!)
  if (seriesItems.length > 0) {
    const uniqueSeriesSessionIds = Array.from(
      new Set(seriesItems.map((s) => s.item.programSessionId!)),
    ).sort();

    const lockedSessions = new Map<
      string,
      typeof programSession.$inferSelect
    >();
    for (const sessId of uniqueSeriesSessionIds) {
      const [sess] = await tx
        .select()
        .from(programSession)
        .where(eq(programSession.id, sessId))
        .for("update");
      if (!sess || !sess.isActive) {
        throw new CheckoutConflictError(
          "A selected series session is no longer active.",
        );
      }
      lockedSessions.set(sessId, sess);
    }

    // Aggregate total demand per (sessionId, date, startTime) across the entire order
    const demandBySlot = new Map<
      string,
      {
        sessionId: string;
        date: string;
        startTime: string;
        needed: number;
        capacity: number;
        programName: string;
      }
    >();

    for (const { item, programRow, slots } of seriesItems) {
      const sess = lockedSessions.get(item.programSessionId!)!;
      const sessionSchedule = parseSchedule(sess.schedule) ?? [];
      const capacity =
        programRow.seriesCapacityPerSlot != null
          ? programRow.seriesCapacityPerSlot
          : sess.capacity;
      for (const slot of slots) {
        const existsInSchedule = sessionSchedule.some(
          (s) =>
            normalizeDateString(s.date) === slot.date &&
            s.startTime === slot.startTime &&
            s.endTime === slot.endTime,
        );
        if (!existsInSchedule) {
          throw new CheckoutConflictError(
            `${programRow.name} on ${formatSlotDateDisplay(slot.date)} at ${formatTime12h(slot.startTime)} is no longer on the schedule.`,
          );
        }
        const slotStart = fromZonedTime(
          `${slot.date} ${slot.startTime}`,
          "America/New_York",
        );
        if (Number.isNaN(slotStart.getTime()) || slotStart <= now) {
          throw new CheckoutConflictError(
            `${programRow.name} on ${formatSlotDateDisplay(slot.date)} at ${formatTime12h(slot.startTime)} has already started.`,
          );
        }

        const key = `${item.programSessionId!}|${slot.date}|${slot.startTime}`;
        const existing = demandBySlot.get(key) ?? {
          sessionId: item.programSessionId!,
          date: slot.date,
          startTime: slot.startTime,
          needed: 0,
          capacity,
          programName: programRow.name,
        };
        existing.needed += 1;
        demandBySlot.set(key, existing);
      }
    }

    // Check every single slot BEFORE inserting any registration or enrollment
    for (const demand of demandBySlot.values()) {
      const [enrolledRow] = await tx
        .select({ count: count() })
        .from(seriesSlotEnrollment)
        .where(
          and(
            eq(seriesSlotEnrollment.programSessionId, demand.sessionId),
            eq(seriesSlotEnrollment.slotDate, demand.date),
            eq(seriesSlotEnrollment.slotStartTime, demand.startTime),
            eq(seriesSlotEnrollment.status, "confirmed"),
          ),
        );
      const enrolled = Number(enrolledRow?.count ?? 0);
      if (enrolled + demand.needed > demand.capacity) {
        const spotsLeft = Math.max(0, demand.capacity - enrolled);
        throw new CheckoutConflictError(
          spotsLeft === 0
            ? `${demand.programName} on ${formatSlotDateDisplay(demand.date)} at ${formatTime12h(demand.startTime)} is now full (${demand.capacity}/${demand.capacity} spots taken).`
            : `Only ${spotsLeft} ${spotsLeft === 1 ? "spot is" : "spots are"} left for ${demand.programName} on ${formatSlotDateDisplay(demand.date)} at ${formatTime12h(demand.startTime)}, but your order requests ${demand.needed}.`,
        );
      }
    }

    // All slots have sufficient capacity -> insert registrations & enrollments atomically
    for (const { item, slots } of seriesItems) {
      const regResult = await createRegistrationInTx(tx, item, paymentId);
      const tracked = updatedSeriesSessions.get(item.programSessionId!) ?? [];

      for (const slot of slots) {
        await tx.insert(seriesSlotEnrollment).values({
          programSessionId: item.programSessionId!,
          slotDate: slot.date,
          slotStartTime: slot.startTime,
          slotEndTime: slot.endTime,
          status: "confirmed",
          ...(regResult.adultRegId
            ? { adultRegistrationId: regResult.adultRegId }
            : {}),
          ...(regResult.juniorProgramRegId
            ? { juniorProgramRegistrationId: regResult.juniorProgramRegId }
            : {}),
        });
        tracked.push({ date: slot.date, startTime: slot.startTime });
      }
      updatedSeriesSessions.set(item.programSessionId!, tracked);
    }
  }

  // 3. GROUP SESSION REGISTRATIONS (lock each program_session row FOR UPDATE)
  if (groupItems.length > 0) {
    const groupSessionIds = Array.from(
      new Set(
        groupItems
          .map((g) => g.item.programSessionId)
          .filter((id): id is string => Boolean(id)),
      ),
    ).sort();

    const lockedGroupSessions = new Map<
      string,
      typeof programSession.$inferSelect
    >();
    for (const sessId of groupSessionIds) {
      const [sess] = await tx
        .select()
        .from(programSession)
        .where(eq(programSession.id, sessId))
        .for("update");
      if (!sess || !sess.isActive) {
        throw new CheckoutConflictError(
          "A selected program session is no longer active.",
        );
      }
      lockedGroupSessions.set(sessId, sess);
    }

    const demandBySession = new Map<
      string,
      { needed: number; programRow: typeof program.$inferSelect }
    >();
    for (const { item, programRow } of groupItems) {
      if (!item.programSessionId) continue;
      const existing = demandBySession.get(item.programSessionId) ?? {
        needed: 0,
        programRow,
      };
      existing.needed += 1;
      demandBySession.set(item.programSessionId, existing);
    }

    for (const [sessId, demand] of demandBySession.entries()) {
      const sess = lockedGroupSessions.get(sessId)!;
      if (hasSessionStarted(sess.schedule, sess.startDate, now)) {
        throw new CheckoutConflictError(
          `${demand.programRow.name} (${sess.name}) has already started.`,
        );
      }
      const [enrolledRow] =
        demand.programRow.type === "adult"
          ? await tx
              .select({ count: count() })
              .from(adultRegistration)
              .where(
                and(
                  eq(adultRegistration.programSessionId, sessId),
                  eq(adultRegistration.paymentStatus, "paid"),
                ),
              )
          : await tx
              .select({ count: count() })
              .from(juniorProgramRegistration)
              .where(
                and(
                  eq(juniorProgramRegistration.programSessionId, sessId),
                  eq(juniorProgramRegistration.paymentStatus, "paid"),
                ),
              );
      const enrolled = Number(enrolledRow?.count ?? 0);
      if (enrolled + demand.needed > sess.capacity) {
        const spotsLeft = Math.max(0, sess.capacity - enrolled);
        throw new CheckoutConflictError(
          spotsLeft === 0
            ? `${demand.programRow.name} (${sess.name}) is now full.`
            : `Only ${spotsLeft} ${spotsLeft === 1 ? "spot is" : "spots are"} available for ${demand.programRow.name} (${sess.name}), but your order requests ${demand.needed}.`,
        );
      }
    }

    for (const { item } of groupItems) {
      await createRegistrationInTx(tx, item, paymentId);
      if (item.programSessionId) {
        updatedGroupSessions.add(item.programSessionId);
      }
    }

    // Atomically increment programSession.enrolledCount so cached counts stay accurate
    for (const [sessId, demand] of demandBySession.entries()) {
      await tx
        .update(programSession)
        .set({
          enrolledCount: sql`${programSession.enrolledCount} + ${demand.needed}`,
        })
        .where(eq(programSession.id, sessId));
    }
  }

  return {
    createdPrivateBookings,
    updatedSeriesSessions,
    updatedGroupSessions,
  };
}

/**
 * Post-commit side effects: Google Calendar creation/updates, external Google
 * Calendar conflict email alert, and customer confirmation email.
 */
async function runPostCommitSideEffects(params: {
  createdPrivateBookings: CreatedPrivateBookingInfo[];
  updatedSeriesSessions: Map<
    string,
    Array<{ date: string; startTime: string }>
  >;
  updatedGroupSessions: Set<string>;
  items: NormalizedCheckoutItem[];
  paymentId: string;
  totalAmount: string;
  recipientEmail: string;
}) {
  // 1. Create Google Calendar events for confirmed private bookings + check external conflicts
  if (params.createdPrivateBookings.length > 0) {
    try {
      const activeIntegration = await getActiveGoogleCalendarIntegration();
      if (activeIntegration) {
        for (const pb of params.createdPrivateBookings) {
          let createdEventId: string | undefined;
          try {
            const gEvent = await createEvent(
              activeIntegration.accessToken,
              activeIntegration.refreshToken || undefined,
              activeIntegration.calendarId,
              {
                summary: pb.title,
                description: pb.notes,
                start: {
                  dateTime: pb.startDate.toISOString(),
                  timeZone: "America/New_York",
                },
                end: {
                  dateTime: pb.endDate.toISOString(),
                  timeZone: "America/New_York",
                },
                colorId: pb.type === "adult" ? "6" : "10",
              },
              async (tokens) => {
                await updateGoogleCalendarTokens(activeIntegration.id, {
                  accessToken: tokens.access_token || undefined,
                  refreshToken: tokens.refresh_token || undefined,
                });
              },
            );
            createdEventId = gEvent.id || undefined;
            if (createdEventId) {
              await updateBooking(pb.bookingId, {
                googleCalendarEventId: createdEventId,
                googleCalendarId: activeIntegration.calendarId,
              });
            }
          } catch (gErr) {
            console.error(
              "[Checkout] Failed to create Google Calendar event for private booking:",
              gErr,
            );
          }

          // Check external Google Calendar busy events and email SITE_OWNER_EMAIL if overlapping
          await notifyIfGoogleCalendarConflict({
            bookingTitle: pb.title,
            startDate: pb.startDate,
            endDate: pb.endDate,
            excludeEventId: createdEventId,
            source: "Website Checkout ($0 Full Coverage)",
          });
        }
      }
    } catch (err) {
      console.error("[Checkout] Google Calendar sync error:", err);
    }
  }

  // 2. Sync Series & Group Session enrollment counts to Google Calendar
  for (const [sessionId, slots] of params.updatedSeriesSessions.entries()) {
    await syncSessionEnrollmentToGoogleCalendar(sessionId, slots);
  }
  for (const sessionId of params.updatedGroupSessions) {
    await syncSessionEnrollmentToGoogleCalendar(sessionId);
  }

  // 3. Send Confirmation Email
  if (params.recipientEmail) {
    try {
      const emailItems = await Promise.all(
        params.items.map(async (item) => {
          const programData = await getProgramById(item.programId);
          const programName = programData ? programData.name : "Golf Program";
          let sessionInfo: string | undefined;
          let startDate: Date | undefined;
          let sessionDates: Array<{
            date: string;
            time: string;
            endTime?: string;
            dayOfWeek?: string;
            shortDate?: string;
          }> = [];

          const buildEmailSessionDate = (s: {
            date: string;
            startTime: string;
            endTime?: string;
          }) => {
            const d = parseLocalDate(s.date);
            const dayOfWeek = d.toLocaleDateString("en-US", {
              weekday: "long",
              timeZone: "America/New_York",
            });
            const shortDate = d.toLocaleDateString("en-US", {
              month: "short",
              day: "numeric",
              year: "numeric",
              timeZone: "America/New_York",
            });
            const fullDate = d.toLocaleDateString("en-US", {
              weekday: "long",
              month: "long",
              day: "numeric",
              year: "numeric",
              timeZone: "America/New_York",
            });
            const start12 = formatTime12h(s.startTime);
            const end12 = s.endTime ? formatTime12h(s.endTime) : undefined;
            return {
              date: fullDate,
              time: end12 ? `${start12} - ${end12}` : start12,
              endTime: end12,
              dayOfWeek,
              shortDate,
            };
          };

          if (item.metadata) {
            const slots = parseNormalizedSlots(item.metadata);
            if (slots.length > 0) {
              startDate = parseLocalDate(slots[0].date);
              sessionDates = slots.map(buildEmailSessionDate);
              sessionInfo = sessionDates
                .map((sd) => `${sd.dayOfWeek}, ${sd.time} · ${sd.shortDate}`)
                .join("; ");
            }
          } else if (item.programSessionId) {
            const session = await getProgramSessionById(item.programSessionId);
            const schedule = parseSchedule(session?.schedule);
            if (schedule && schedule.length > 0) {
              const sorted = [...schedule].sort((a, b) =>
                normalizeDateString(a.date).localeCompare(
                  normalizeDateString(b.date),
                ),
              );
              startDate = parseLocalDate(sorted[0].date);
              sessionDates = sorted.map((s) =>
                buildEmailSessionDate({
                  date: normalizeDateString(s.date),
                  startTime: s.startTime,
                  endTime: s.endTime,
                }),
              );
              sessionInfo = sessionDates
                .map((sd) => `${sd.dayOfWeek}, ${sd.time} · ${sd.shortDate}`)
                .join("; ");
            } else if (session) {
              sessionInfo = session.name;
              if (session.startDate) startDate = new Date(session.startDate);
            }
          }

          return {
            programName,
            registrationType: item.registrationType,
            imageUrl: programData?.imageUrl ?? null,
            formData: item.formData as unknown as AdultFormData & JuniorFormData,
            sessionInfo,
            sessionDates: sessionDates.length > 0 ? sessionDates : undefined,
            price: Number(item.priceAtAdd || 0).toFixed(2),
            startDate,
          };
        }),
      );

      await sendRegistrationConfirmationEmail({
        to: params.recipientEmail,
        items: emailItems,
        totalAmount: params.totalAmount,
        paymentId: params.paymentId,
      });
    } catch (emailErr) {
      console.error(
        "[Checkout] Failed to send full-coverage confirmation email:",
        emailErr,
      );
    }
  }
}
