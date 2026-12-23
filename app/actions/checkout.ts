"use server";

import { cookies } from "next/headers";
import { and, asc, count, eq, gt, inArray, lt, sql } from "drizzle-orm";
import { fromZonedTime } from "date-fns-tz";
import { z } from "zod";
import stripe from "@/lib/stripe";
import { db, withTransaction, type DbTransaction } from "@/db";
import {
  adultRegistration,
  booking,
  cart as cartTable,
  cartItem as cartItemTable,
  checkoutSession,
  instructorAvailability,
  juniorProgramRegistration,
  juniorRegistration,
  program,
  programSession,
  seriesSlotEnrollment,
} from "@/db/schema";
import { getCartWithItems } from "@/db/queries/cart";
import {
  createCheckoutSession,
  getCheckoutSessionByCheckoutId,
  updateCheckoutSessionPaymentIntent,
} from "@/db/queries/checkout-sessions";
import {
  getGiftCardByCode,
  applyGiftCardRedemption,
} from "@/db/queries/gift-cards";
import {
  getPromoCodeByCode,
  getPromoCodeById,
  recordPromoCodeRedemption,
} from "@/db/queries/promo-codes";
import { validateCartAvailability } from "@/app/actions/validation";
import {
  cartItemLineTotal,
  parseCartMetadata,
  parsePricingOptions,
} from "@/lib/pricing-options";
import { calculateSalesTax } from "@/lib/tax";
import { formatGiftCardCode } from "@/lib/utils";
import {
  formatSlotDateDisplay,
  formatTime12h,
  hasSessionStarted,
  isUnlimitedCapacity,
  normalizeDateString,
  parseLocalDate,
  parseSchedule,
  resolveSlotCapacity,
  zonedSlotTimeToUtc,
} from "@/lib/session-schedule";
import { getOrCreateRegularUser } from "@/db/queries/users";
import { getProgramById, getProgramSessionById } from "@/db/queries/programs";
import { sendRegistrationConfirmationEmail, type OrderSummary } from "@/lib/email";
import {
  getActiveGoogleCalendarIntegration,
  notifyIfGoogleCalendarConflict,
  syncSessionEnrollmentToGoogleCalendar,
  updateGoogleCalendarTokens,
} from "@/db/queries/google-calendar";
import { createEvent } from "@/lib/google-calendar";
import {
  buildPrivateBookingEventDescription,
  buildPurchaseNotes,
  type CalendarParticipant,
} from "@/lib/google-calendar-format";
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

const adultFormSchema = z.object({
  firstName: z.string().trim().min(1, "First name is required"),
  lastName: z.string().trim().min(1, "Last name is required"),
  email: z.string().trim().email("A valid email address is required"),
  phoneNumber: z
    .string()
    .trim()
    .refine(
      (v) => /^[2-9]\d{2}[2-9]\d{6}$/.test(v.replace(/\D/g, "")),
      "Enter a valid 10-digit US phone number",
    ),
  additionalComments: z.string().optional(),
});

const juniorFormSchema = z.object({
  primaryContactFirstName: z.string().trim().min(1, "Parent first name is required"),
  primaryContactLastName: z.string().trim().min(1, "Parent last name is required"),
  primaryContactEmail: z.string().trim().email("A valid parent email is required"),
  primaryContactPhone: z
    .string()
    .trim()
    .refine(
      (v) => /^[2-9]\d{2}[2-9]\d{6}$/.test(v.replace(/\D/g, "")),
      "Enter a valid 10-digit US parent phone number",
    ),
  phoneType: z.enum(["mobile", "home", "work"]),
  preferredContactMethod: z.enum(["text", "email"]),
  childFirstName: z.string().trim().min(1, "Child first name is required"),
  childLastName: z.string().trim().min(1, "Child last name is required"),
  childAge: z.coerce.number().int().min(3).max(21),
  childExperienceLevel: z.string().trim().min(1, "Experience level is required"),
  hasOwnClubs: z.boolean(),
  friendsToGroupWith: z.string().optional(),
  additionalComments: z.string().optional(),
});

function resolveProgramRegistrationType(programData?: {
  id?: string | null;
  type?: string | null;
} | null): "adult" | "junior" {
  const normalizedType = (programData?.type || "").toLowerCase();
  if (
    normalizedType === "junior" ||
    normalizedType === "junior_private" ||
    programData?.id === "754bf4be-0ef6-4123-b5ff-b107e03c2f10"
  ) {
    return "junior";
  }
  return "adult";
}

interface CheckoutData {
  items: CheckoutItem[];
  totalAmount: number;
  /** A promo code and a gift card may be used together */
  promoCode?: string;
  promoCodeId?: string;
  giftCardCode?: string;
  giftCardId?: string;
  /** Several gift cards, used in this order until the total is covered */
  giftCards?: Array<{ code: string; id: string }>;
  /** Older single-discount clients */
  discountCode?: string;
  discountType?: "gift_card" | "promo";
  discountId?: string;
  discountAmount?: number;
  expectedPromoDiscount?: number;
  expectedGiftCardBalances?: Array<{ id: string; balance: number }>;
  previousCheckoutId?: string;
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
/**
 * The adults on the order: each adult registrant's email and each junior's
 * parent/guardian email, de-duplicated (case-insensitive), in cart order.
 * Everyone gets the full confirmation + receipt.
 */
function getOrderEmailRecipients(
  items: Array<{ registrationType: string; formData: unknown }>,
): Array<{ email: string; firstName: string }> {
  const seen = new Set<string>();
  const recipients: Array<{ email: string; firstName: string }> = [];
  for (const item of items) {
    const d = (item.formData ?? {}) as Record<string, unknown>;
    const isJunior = item.registrationType === "junior";
    const email = String((isJunior ? d.primaryContactEmail : d.email) ?? "").trim();
    const firstName = String(
      (isJunior ? d.primaryContactFirstName : d.firstName) ?? "",
    ).trim();
    const normalized = email.toLowerCase();
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    recipients.push({ email, firstName });
  }
  return recipients;
}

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

    if (availability.priceUpdates && availability.priceUpdates.length > 0) {
      return {
        success: false,
        error:
          "Your cart pricing was updated. Please review your order before proceeding to payment.",
        priceUpdated: true,
      };
    }

    // Re-fetch cart after price reconciliation during validation and re-verify
    // exact item/quantity parity to eliminate TOCTOU cart drift between tabs.
    const refreshedCart = await getCartWithItems(sessionId);
    if (!refreshedCart || refreshedCart.items.length === 0) {
      return {
        success: false,
        error: "Your cart is empty or has already been checked out.",
      };
    }

    let refreshedMatchesExactly =
      submittedCountByCartItem.size === refreshedCart.items.length;
    if (refreshedMatchesExactly) {
      for (const dbItem of refreshedCart.items) {
        if (submittedCountByCartItem.get(dbItem.id) !== dbItem.quantity) {
          refreshedMatchesExactly = false;
          break;
        }
      }
    }
    if (!refreshedMatchesExactly) {
      return {
        success: false,
        error:
          "Your cart changed while preparing checkout. Please return to your cart and try again.",
      };
    }

    // --------------------------------------------------------
    // STRICT TOTAL CALCULATION
    // --------------------------------------------------------
    const serverTotalAmount = refreshedCart.items.reduce((sum, item) => {
      return sum + cartItemLineTotal(item);
    }, 0);

    // Map submitted forms strictly to authoritative DB cart item fields & validate with Zod
    const normalizedItems: NormalizedCheckoutItem[] = [];
    const seenCountByCartItem = new Map<string, number>();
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
        resolveProgramRegistrationType(cartMatch.program);

      const parsedForm =
        authoritativeRegType === "junior"
          ? juniorFormSchema.safeParse(item.formData)
          : adultFormSchema.safeParse(item.formData);
      if (!parsedForm.success) {
        const firstIssue = parsedForm.error.issues[0]?.message;
        return {
          success: false,
          error:
            firstIssue ||
            "Please complete all required registration form fields before continuing.",
        };
      }

      // Distribute line total in exact integer cents so multi-golfer packages whose
      // total is indivisible by quantity (e.g., $500 / 3) sum cleanly to the exact total.
      const idxForItem = seenCountByCartItem.get(cartMatch.id) ?? 0;
      seenCountByCartItem.set(cartMatch.id, idxForItem + 1);
      const qty = Math.max(1, cartMatch.quantity);
      const lineTotalCents = Math.round(cartItemLineTotal(cartMatch) * 100);
      const baseCents = Math.floor(lineTotalCents / qty);
      const remainderCents = lineTotalCents - baseCents * qty;
      const unitCents = baseCents + (idxForItem < remainderCents ? 1 : 0);
      const unitPrice = (unitCents / 100).toFixed(2);

      normalizedItems.push({
        cartItemId: cartMatch.id,
        programId: cartMatch.programId,
        programSessionId: cartMatch.programSessionId || undefined,
        registrationType: authoritativeRegType,
        formData: parsedForm.data as unknown as Record<string, unknown>,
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
    let validatedPromoDetails:
      | {
          id: string;
          code: string;
          discountType: string;
          discountValue: number;
          amount: number;
        }
      | undefined;

    const promoInput =
      data.promoCode && data.promoCodeId
        ? { code: data.promoCode.trim(), id: data.promoCodeId }
        : data.discountType === "promo" && data.discountCode && data.discountId
          ? { code: data.discountCode.trim(), id: data.discountId }
          : undefined;
    const MAX_GIFT_CARDS = 5;
    const giftCardInputs: Array<{ code: string; id: string }> = [];
    const addGiftCardInput = (code?: string, id?: string) => {
      if (!code || !id) return;
      const clean = code.trim().toUpperCase().replace(/-/g, "");
      if (giftCardInputs.some((g) => g.id === id || g.code === clean)) return;
      giftCardInputs.push({ code: clean, id });
    };
    for (const g of data.giftCards ?? []) addGiftCardInput(g.code, g.id);
    addGiftCardInput(data.giftCardCode, data.giftCardId);
    if (data.discountType === "gift_card") addGiftCardInput(data.discountCode, data.discountId);
    if (giftCardInputs.length > MAX_GIFT_CARDS) {
      return {
        success: false,
        error: `You can use up to ${MAX_GIFT_CARDS} gift cards on one order.`,
      };
    }

    if (promoInput) {
      const promo =
        (promoInput.id ? await getPromoCodeById(promoInput.id) : null) ??
        (await getPromoCodeByCode(promoInput.code));
      if (!promo || !promo.isActive) {
        return {
          success: false,
          error: `Promo code "${promoInput.code}" is no longer active. Please remove it and try again.`,
        };
      }

      const now = new Date();
      if (promo.validFrom && now < promo.validFrom) {
        return {
          success: false,
          error: `Promo code "${promoInput.code}" is not yet active.`,
        };
      }
      if (promo.validUntil && now > promo.validUntil) {
        return {
          success: false,
          error: `Promo code "${promoInput.code}" has expired. Please remove it and try again.`,
        };
      }
      if (promo.maxUses !== null && promo.currentUses >= promo.maxUses) {
        return {
          success: false,
          error: `Promo code "${promoInput.code}" has reached its maximum number of uses. Please remove it and try again.`,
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
      validatedPromoDetails = {
        id: promo.id,
        code: promo.code,
        discountType: promo.discountType,
        discountValue: parseFloat(promo.discountValue),
        amount: validatedPromoAmount,
      };
      discountMetadata = {
        ...discountMetadata,
        promoCodeId: promo.id,
        promoAmount: validatedPromoAmount.toFixed(2),
        promoCode: promo.code,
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

    // Gift cards pay toward the total after tax, exhausting each card completely
    // in the exact order typed in before touching the next card
    const validatedGiftCards: Array<{
      id: string;
      code: string;
      amount: number;
      liveBalance: number;
    }> = [];
    let remainingToCover = grossTotalWithTax;
    for (const input of giftCardInputs) {
      if (remainingToCover <= 0) break; // already covered; don't touch extra cards
      const giftCard = await getGiftCardByCode(input.code);
      if (
        !giftCard ||
        !giftCard.isActive ||
        giftCard.status !== "active" ||
        parseFloat(giftCard.currentBalance) <= 0
      ) {
        return {
          success: false,
          error: `Gift card ${formatGiftCardCode(input.code)} is no longer active or has no remaining balance. Please remove it and try again.`,
        };
      }
      const liveBalance = parseFloat(giftCard.currentBalance);
      const use =
        Math.round(Math.min(liveBalance, remainingToCover) * 100) / 100;
      validatedGiftCards.push({
        id: giftCard.id,
        code: giftCard.code,
        amount: use,
        liveBalance,
      });
      remainingToCover = Math.round((remainingToCover - use) * 100) / 100;
    }
    validatedGiftCardAmount =
      Math.round(validatedGiftCards.reduce((t, g) => t + g.amount, 0) * 100) / 100;
    const validatedGiftCardId = validatedGiftCards[0]?.id;
    if (validatedGiftCards.length > 0) {
      const first = validatedGiftCards[0];
      discountMetadata = {
        ...discountMetadata,
        // First card (older readers), plus the full ordered list for the webhook
        giftCardId: first.id,
        giftCardAmount: validatedGiftCardAmount.toFixed(2),
        giftCardCode: first.code,
        giftCards: JSON.stringify(
          validatedGiftCards.map((g) => ({
            id: g.id,
            code: g.code,
            amount: g.amount.toFixed(2),
          })),
        ),
        discountType: "gift_card",
        discountCode: first.code,
      };
    }

    validatedDiscountAmount =
      Math.round((validatedPromoAmount + validatedGiftCardAmount) * 100) / 100;

    const rawChargeAmount = Math.max(
      0,
      Math.round((grossTotalWithTax - validatedGiftCardAmount) * 100) / 100,
    );
    const rawChargeAmountCents = Math.round(rawChargeAmount * 100);
    // Waive sub-$0.50 remainders (below Stripe's minimum card charge) and fulfill as $0
    const chargeAmount = rawChargeAmountCents < 50 ? 0 : rawChargeAmount;
    const chargeAmountCents = rawChargeAmountCents < 50 ? 0 : rawChargeAmountCents;

    // Verify client-seen subtotal, promo discount, and live gift card balances before
    // charging or auto-deducting a $0 gift card order (uses tax-independent values so
    // Stripe Tax rate differences never cause false retry loops).
    const subtotalShifted =
      Number.isFinite(data.totalAmount) &&
      Math.abs(serverTotalAmount - data.totalAmount) > 0.01;
    const promoShifted =
      typeof data.expectedPromoDiscount === "number" &&
      Math.abs(validatedPromoAmount - data.expectedPromoDiscount) > 0.01;
    let giftCardBalanceShifted = false;
    if (Array.isArray(data.expectedGiftCardBalances) && data.expectedGiftCardBalances.length > 0) {
      const expectedById = new Map(
        data.expectedGiftCardBalances.map((g) => [g.id, g.balance]),
      );
      for (const gc of validatedGiftCards) {
        const expectedBal = expectedById.get(gc.id);
        if (
          typeof expectedBal === "number" &&
          Math.abs(gc.liveBalance - expectedBal) > 0.01
        ) {
          giftCardBalanceShifted = true;
          break;
        }
      }
    }

    if (subtotalShifted || promoShifted || giftCardBalanceShifted) {
      return {
        success: false,
        error:
          "Your cart pricing or applied discounts were updated. Please review your order before proceeding to payment.",
        priceUpdated: true,
      };
    }

    const promoLabel =
      validatedPromoAmount > 0
        ? `Promo (${validatedPromoDetails?.code ?? promoInput?.code ?? ""})`
        : undefined;
    const giftCardLines = validatedGiftCards.map((g) => ({
      label: `Gift Card (${formatGiftCardCode(g.code)})`,
      amount: g.amount.toFixed(2),
      id: g.id,
    }));
    const giftCardLabel =
      giftCardLines.length === 1
        ? giftCardLines[0].label
        : giftCardLines.length > 1
          ? `Gift Cards (${giftCardLines.length})`
          : undefined;
    const discountLabel =
      [promoLabel, giftCardLabel].filter(Boolean).join(" + ") || undefined;

    const orderSummary = {
      subtotalAmount: serverTotalAmount.toFixed(2),
      discountAmount: validatedDiscountAmount.toFixed(2),
      taxAmount: taxAmount.toFixed(2),
      totalAmount: chargeAmount.toFixed(2),
      taxInclusive: taxResult.inclusive,
      ...(discountLabel ? { discountLabel } : {}),
      // Separate lines for receipts: promo comes off before tax, gift card after
      ...(promoLabel
        ? { promoAmount: validatedPromoAmount.toFixed(2), promoLabel }
        : {}),
      ...(giftCardLabel
        ? {
            giftCardAmount: validatedGiftCardAmount.toFixed(2),
            giftCardLabel,
            // one receipt line per card
            giftCardLines: giftCardLines.map(({ label, amount }) => ({ label, amount })),
          }
        : {}),
      // Sub-$0.50 remainders are waived (below Stripe's minimum charge)
      ...(rawChargeAmount > 0 && chargeAmount === 0
        ? { waivedAmount: rawChargeAmount.toFixed(2) }
        : {}),
    };

    // Best-effort cancel any superseded pending PaymentIntent belonging to this same cart
    // (runs before both the $0 fulfillment branch and new PaymentIntent creation).
    if (data.previousCheckoutId) {
      try {
        const prevSession = await getCheckoutSessionByCheckoutId(
          data.previousCheckoutId,
        );
        if (
          prevSession &&
          prevSession.cartId === cart.id &&
          (prevSession.status === "pending" || prevSession.status === "failed") &&
          prevSession.stripePaymentIntentId?.startsWith("pi_")
        ) {
          await stripe.paymentIntents.cancel(prevSession.stripePaymentIntentId);
        }
      } catch {
        // Ignore if already succeeded/canceled
      }
    }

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
          // Serialize double-submits, concurrent tabs, and cart edits on the same cart
          await tx.execute(
            sql`SELECT pg_advisory_xact_lock(hashtext(${`cart_lock_${cart.id}`}))`,
          );

          // Confirm cart & exact cart items still match inside lock (rejects racing duplicate submits or tab edits)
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

          const lockedCartItems = await tx
            .select({ id: cartItemTable.id, quantity: cartItemTable.quantity })
            .from(cartItemTable)
            .where(eq(cartItemTable.cartId, cart.id))
            .orderBy(asc(cartItemTable.id))
            .for("update");

          let lockedMatches =
            lockedCartItems.length === submittedCountByCartItem.size;
          if (lockedMatches) {
            for (const ci of lockedCartItems) {
              if (submittedCountByCartItem.get(ci.id) !== ci.quantity) {
                lockedMatches = false;
                break;
              }
            }
          }
          if (!lockedMatches) {
            throw new CheckoutConflictError(
              "Your cart changed while submitting this order. Please return to your cart and try again.",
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
                giftCards: giftCardLines.map(({ id, amount }) => ({ id, amount })),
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

          // IMPORTANT: Acquire scheduling/capacity locks FIRST, then gift card / promo code
          // locks — exact same order as golf-crm's Stripe webhook to eliminate AB-BA deadlocks!
          const fulfillmentResult = await fulfillOrderInTransaction(tx, {
            items: normalizedItems,
            paymentId: syntheticPaymentId,
            // Record each registration at its promo-discounted price
            promoPriceFactor:
              serverTotalAmount > 0 && validatedPromoAmount > 0
                ? Math.max(0, serverTotalAmount - validatedPromoAmount) /
                  serverTotalAmount
                : 1,
          });

          // Redeem gift card / promo code strictly inside transaction (auto-rolled back on any conflict)
          // One redemption per card, in id order (same lock order as the webhook)
          for (const gc of [...validatedGiftCards].sort((a, b) => a.id.localeCompare(b.id))) {
            if (gc.amount <= 0) continue;
            try {
              await applyGiftCardRedemption(
                {
                  giftCardId: gc.id,
                  amount: gc.amount,
                  checkoutSessionId: savedSession.id,
                  stripePaymentIntentId: syntheticPaymentId,
                  customerEmail: primaryEmail,
                  customerName: primaryName,
                  strictBalance: true,
                },
                tx,
              );
            } catch (gcErr) {
              throw new CheckoutConflictError(
                gcErr instanceof Error
                  ? gcErr.message
                  : "Gift card balance is no longer sufficient for this order.",
              );
            }
          }
          if (validatedPromoId && validatedPromoAmount > 0) {
            try {
              await recordPromoCodeRedemption(
                {
                  promoCodeId: validatedPromoId,
                  promoCode:
                    validatedPromoDetails?.code ||
                    promoInput?.code ||
                    validatedPromoId,
                  checkoutSessionId: savedSession.id,
                  stripePaymentIntentId: syntheticPaymentId,
                  customerEmail: primaryEmail,
                  customerName: primaryName,
                  discountAmount: validatedPromoAmount.toFixed(2),
                  strictMaxUses: true,
                  expectedDiscountType: validatedPromoDetails?.discountType,
                  expectedDiscountValue: validatedPromoDetails?.discountValue,
                },
                tx,
              );
            } catch (promoErr) {
              throw new CheckoutConflictError(
                promoErr instanceof Error
                  ? promoErr.message
                  : "This promo code is no longer valid or has reached its maximum uses.",
              );
            }
          }

          await tx
            .update(checkoutSession)
            .set({ status: "completed", completedAt: new Date() })
            .where(eq(checkoutSession.id, savedSession.id));

          // Delete only the fulfilled cart items, and delete the cart row only when empty
          // so a concurrent item added in another tab is never cascade-deleted.
          const fulfilledCartItemIds = Array.from(
            submittedCountByCartItem.keys(),
          );
          if (fulfilledCartItemIds.length > 0) {
            await tx
              .delete(cartItemTable)
              .where(
                and(
                  eq(cartItemTable.cartId, cart.id),
                  inArray(cartItemTable.id, fulfilledCartItemIds),
                ),
              );
          }
          await tx
            .delete(cartTable)
            .where(
              and(
                eq(cartTable.id, cart.id),
                sql`NOT EXISTS (SELECT 1 FROM cart_item WHERE cart_id = ${cart.id})`,
              ),
            );

          return {
            ...fulfillmentResult,
            savedSessionId: savedSession.id,
          };
        });

        // Post-commit side effects (Stripe Tax, Google Calendar, Conflict Emails, Confirmation Email)
        if (taxResult.calculationId) {
          try {
            const taxTransaction = await stripe.tax.transactions.createFromCalculation({
              calculation: taxResult.calculationId,
              reference: syntheticPaymentId,
            });
            // Persist taxTransactionId on checkout_session so CRM cancellation can reverse it
            await db
              .update(checkoutSession)
              .set({
                formData: JSON.stringify({
                  items: normalizedItems,
                  orderSummary,
                  giftCards: giftCardLines.map(({ id, amount }) => ({ id, amount })),
                  taxTransactionId: taxTransaction.id,
                }),
              })
              .where(eq(checkoutSession.id, txOutcome.savedSessionId));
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
          orderSummary,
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
        giftCards: giftCardLines.map(({ id, amount }) => ({ id, amount })),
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

    let paymentIntent;
    try {
      paymentIntent = await stripe.paymentIntents.create({
        amount: chargeAmountCents,
        currency: "usd",
        metadata,
        automatic_payment_methods: {
          enabled: true,
        },
        receipt_email: primaryEmail,
      });
    } catch (stripeErr) {
      console.error("Stripe PaymentIntent creation failed:", stripeErr);
      await db
        .update(checkoutSession)
        .set({ status: "expired" })
        .where(eq(checkoutSession.id, savedSession.id))
        .catch(() => {});
      return {
        success: false,
        error: "Unable to initialize payment right now. Please try again.",
      };
    }

    if (!paymentIntent.client_secret) {
      await db
        .update(checkoutSession)
        .set({ status: "expired" })
        .where(eq(checkoutSession.id, savedSession.id))
        .catch(() => {});
      return {
        success: false,
        error: "Failed to initialize payment. Please try again.",
      };
    }

    await updateCheckoutSessionPaymentIntent(checkoutId, paymentIntent.id);

    return {
      success: true,
      clientSecret: paymentIntent.client_secret,
      checkoutId,
      chargeAmount,
      taxAmount,
      taxInclusive: taxResult.inclusive,
      validatedPromoDiscount: validatedPromoAmount,
      validatedPromo: validatedPromoDetails,
      validatedGiftCards: validatedGiftCards.map((g) => ({
        id: g.id,
        code: g.code,
        amount: g.amount,
        liveBalance: g.liveBalance,
      })),
    };
  } catch (error) {
    console.error("Error processing checkout:", error);
    return {
      success: false,
      error: "Failed to process checkout. Please try again.",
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
  notes: string | null;
  calendarDescription: string;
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
    /** Share of each list price actually charged after a promo code (1 = none). */
    promoPriceFactor?: number;
  },
) {
  const { items, paymentId } = params;
  const priceFactor = params.promoPriceFactor ?? 1;
  const netItemPrice = (item: NormalizedCheckoutItem) =>
    Math.round(Number(item.priceAtAdd || 0) * priceFactor * 100) / 100;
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

      // Guard against duplicate timestamps inside the same cart item
      const seenSlotsInItem = new Set<string>();
      for (const slot of slots) {
        const dupKey = `${slot.date}|${slot.startTime}|${slot.endTime}`;
        if (seenSlotsInItem.has(dupKey)) {
          throw new CheckoutConflictError(
            `${programRow.name} contains duplicate bookings for ${formatSlotDateDisplay(slot.date)} at ${formatTime12h(slot.startTime)}.`,
          );
        }
        seenSlotsInItem.add(dupKey);
      }

      // Verify private package structure & compute max allowed players inside tx
      const meta = parseCartMetadata(item.metadata);
      const options = parsePricingOptions(programRow.pricingOptions);
      const hasPackageId =
        typeof meta.packageId === "string" && meta.packageId.length > 0;
      const matchedOpt = hasPackageId
        ? options.find((o) => o.id === meta.packageId)
        : undefined;
      if (hasPackageId && !matchedOpt) {
        throw new CheckoutConflictError(
          `The selected pricing package for ${programRow.name} is no longer available.`,
        );
      }
      if (matchedOpt) {
        const rawExpectedSessions = Number(matchedOpt.sessionCount);
        const expectedSessions =
          Number.isFinite(rawExpectedSessions) && rawExpectedSessions > 0
            ? rawExpectedSessions
            : 1;
        if (slots.length !== expectedSessions) {
          throw new CheckoutConflictError(
            `${programRow.name}'s package structure changed. Please return to your cart and try again.`,
          );
        }
        const rawExpectedDuration = Number(matchedOpt.durationMinutes);
        const expectedDuration =
          Number.isFinite(rawExpectedDuration) && rawExpectedDuration > 0
            ? rawExpectedDuration
            : 60;
        for (const s of slots) {
          const [sh, sm] = s.startTime.split(":").map(Number);
          const [eh, em] = s.endTime.split(":").map(Number);
          const dur = eh * 60 + em - (sh * 60 + sm);
          if (dur !== expectedDuration) {
            throw new CheckoutConflictError(
              `${programRow.name}'s lesson duration changed. Please return to your cart and try again.`,
            );
          }
        }
      }
      const maxPlayersForItem = Number(matchedOpt?.playersCount) || 1;

      slots.forEach((slot, slotIndex) => {
        const key = `${slot.date}-${slot.startTime}-${slot.endTime}`;
        const existing = privateBookingGroups.get(key);
        if (existing) {
          const firstEntry = existing.entries[0].item;
          if (
            firstEntry.cartItemId !== item.cartItemId ||
            firstEntry.registrationType !== item.registrationType
          ) {
            throw new CheckoutConflictError(
              `${programRow.name} on ${formatSlotDateDisplay(slot.date)} at ${formatTime12h(slot.startTime)} conflicts with another private instruction item in your cart.`,
            );
          }
          if (existing.entries.length + 1 > maxPlayersForItem) {
            throw new CheckoutConflictError(
              `${programRow.name} is limited to ${maxPlayersForItem} ${maxPlayersForItem === 1 ? "golfer" : "golfers"} per booking.`,
            );
          }
          existing.entries.push({
            item,
            slotIndex,
            totalSlots: slots.length,
          });
        } else {
          privateBookingGroups.set(key, {
            slot,
            entries: [
              {
                item,
                slotIndex,
                totalSlots: slots.length,
              },
            ],
          });
        }
      });
    } else if (isSeries) {
      const slots = parseNormalizedSlots(item.metadata);
      if (!item.programSessionId || slots.length === 0) {
        throw new CheckoutConflictError(
          `${programRow.name} is missing session or slot details.`,
        );
      }
      const seenSeriesSlots = new Set<string>();
      for (const s of slots) {
        const dupKey = `${s.date}|${s.startTime}`;
        if (seenSeriesSlots.has(dupKey)) {
          throw new CheckoutConflictError(
            `${programRow.name} contains duplicate selections for ${formatSlotDateDisplay(s.date)} at ${formatTime12h(s.startTime)}.`,
          );
        }
        seenSeriesSlots.add(dupKey);
      }
      // The package may have been edited (number of classes) since it was added
      const seriesMeta = parseCartMetadata(item.metadata);
      if (typeof seriesMeta.packageId === "string" && seriesMeta.packageId) {
        const seriesOption = parsePricingOptions(programRow.pricingOptions).find(
          (o) => o.id === seriesMeta.packageId,
        );
        if (!seriesOption) {
          throw new CheckoutConflictError(
            `The ${programRow.name} package you picked is no longer offered. Please remove it from your cart and choose again.`,
          );
        }
        const rawExpectedCount = Number(seriesOption.sessionCount);
        const expectedCount =
          Number.isFinite(rawExpectedCount) && rawExpectedCount > 0
            ? rawExpectedCount
            : 1;
        if (slots.length !== expectedCount) {
          throw new CheckoutConflictError(
            `${programRow.name} package changed: it now includes ${expectedCount} ${expectedCount === 1 ? "class" : "classes"}, but you picked ${slots.length}. Please remove it from your cart and re-select your dates.`,
          );
        }
      }
      seriesItems.push({ item, programRow, slots });
    } else {
      if (item.metadata) {
        const groupMeta = parseCartMetadata(item.metadata);
        if (
          Boolean(groupMeta.packageId) ||
          (Array.isArray(groupMeta.slots) && groupMeta.slots.length > 0)
        ) {
          throw new CheckoutConflictError(
            `${programRow.name}'s format has changed. Please remove it from your cart and re-add it.`,
          );
        }
      }
      if (!item.programSessionId) {
        throw new CheckoutConflictError(
          `${programRow.name} session is no longer available. Please remove it from your cart.`,
        );
      }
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
      const startDate = zonedSlotTimeToUtc(
        group.slot.date,
        group.slot.startTime,
        "America/New_York",
      );
      const endDate = zonedSlotTimeToUtc(
        group.slot.date,
        group.slot.endTime,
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

      // Check active program sessions of active programs in DB (widen startDate +24h & endDate -24h)
      const dayBufferStart = new Date(
        startDate.getTime() - 24 * 60 * 60 * 1000,
      );
      const dayBufferEnd = new Date(endDate.getTime() + 24 * 60 * 60 * 1000);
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
            lt(programSession.startDate, dayBufferEnd),
            gt(programSession.endDate, dayBufferStart),
          ),
        );

      for (const sess of overlappingSessions) {
        const sSlots = parseSchedule(sess.schedule);
        if (sSlots && sSlots.length > 0) {
          const overlaps = sSlots.some((ss) => {
            const d = normalizeDateString(ss.date);
            const sStart = zonedSlotTimeToUtc(
              d,
              ss.startTime,
              "America/New_York",
            );
            const sEnd = zonedSlotTimeToUtc(
              d,
              ss.endTime,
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

      const participants: CalendarParticipant[] = group.entries.map(
        ({ item: cItem }) => {
          if (cItem.registrationType === "adult") {
            const f = cItem.formData as unknown as AdultFormData;
            return {
              name: `${f.firstName} ${f.lastName}`,
              email: f.email,
              phone: f.phoneNumber,
            };
          }
          const f = cItem.formData as unknown as JuniorFormData;
          return {
            name: `${f.childFirstName} ${f.childLastName}`,
            parentName: `${f.primaryContactFirstName} ${f.primaryContactLastName}`,
            email: f.primaryContactEmail,
            phone: f.primaryContactPhone,
          };
        },
      );

      const notes = buildPurchaseNotes(
        group.entries.map(({ item: cItem }) => {
          if (cItem.registrationType === "adult") {
            const f = cItem.formData as unknown as AdultFormData;
            return {
              name: `${f.firstName || ""} ${f.lastName || ""}`.trim(),
              comments: f.additionalComments,
            };
          }
          const f = cItem.formData as unknown as JuniorFormData;
          return {
            name: `${f.childFirstName || ""} ${f.childLastName || ""}`.trim(),
            comments: f.additionalComments,
          };
        }),
      );

      const calendarDescription = buildPrivateBookingEventDescription({
        type: firstItem.registrationType,
        notes,
        participants,
      });

      const firstTypeLabel =
        firstItem.registrationType === "adult" ? "Adult" : "Junior";
      const firstParticipantName =
        firstItem.registrationType === "adult"
          ? `${(firstItem.formData as unknown as AdultFormData).firstName || ""} ${(firstItem.formData as unknown as AdultFormData).lastName || ""}`.trim()
          : `${(firstItem.formData as unknown as JuniorFormData).childFirstName || ""} ${(firstItem.formData as unknown as JuniorFormData).childLastName || ""}`.trim();
      const title =
        group.entries.length === 1 && firstParticipantName
          ? `${firstTypeLabel} Lesson - ${firstParticipantName}`
          : `${firstTypeLabel} Lesson (${group.entries.length} participants)`;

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
          netItemPrice(entry.item),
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
        calendarDescription,
        startDate: group.startDate,
        endDate: group.endDate,
        type: firstItem.registrationType,
      });
    }
  }

  // Lock ALL Series + Group program_session rows together in global ascending ID order
  // so multi-session checkouts never AB-BA deadlock with GCal sync or admin edits.
  const allNeededSessionIds = Array.from(
    new Set([
      ...seriesItems
        .map((s) => s.item.programSessionId)
        .filter((id): id is string => Boolean(id)),
      ...groupItems
        .map((g) => g.item.programSessionId)
        .filter((id): id is string => Boolean(id)),
    ]),
  ).sort();
  const lockedAllSessions = new Map<
    string,
    typeof programSession.$inferSelect
  >();
  for (const sessId of allNeededSessionIds) {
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
    lockedAllSessions.set(sessId, sess);
  }

  // 2. SERIES REGISTRATIONS (all session rows already locked FOR UPDATE in canonical order)
  if (seriesItems.length > 0) {
    const lockedSessions = lockedAllSessions;

    // Re-read each Series program AFTER the session locks: an admin lowering
    // "seats per slot" locks these same session rows first, so this read sees the
    // committed new limit instead of the value cached earlier in this order.
    const freshSeriesPrograms = new Map<string, typeof program.$inferSelect>();
    for (const programId of Array.from(new Set(seriesItems.map((s) => s.item.programId))).sort()) {
      const [freshProgram] = await tx.select().from(program).where(eq(program.id, programId)).limit(1);
      if (!freshProgram || !freshProgram.isActive) {
        throw new CheckoutConflictError("A selected series program is no longer available.");
      }
      if (freshProgram.schedulingType !== "series") {
        throw new CheckoutConflictError(
          `${freshProgram.name}'s scheduling format changed. Please return to your cart and try again.`,
        );
      }
      freshSeriesPrograms.set(programId, freshProgram);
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
      const freshProgram = freshSeriesPrograms.get(item.programId) ?? programRow;
      for (const slot of slots) {
        const matchedScheduleSlot = sessionSchedule.find(
          (s) =>
            normalizeDateString(s.date) === slot.date &&
            s.startTime === slot.startTime &&
            s.endTime === slot.endTime,
        );
        if (!matchedScheduleSlot) {
          throw new CheckoutConflictError(
            `${programRow.name} on ${formatSlotDateDisplay(slot.date)} at ${formatTime12h(slot.startTime)} is no longer on the schedule.`,
          );
        }
        const capacity = resolveSlotCapacity({
          slotCapacity: matchedScheduleSlot.capacity,
          isSeries: true,
          seriesCapacityPerSlot: freshProgram.seriesCapacityPerSlot,
          sessionCapacity: sess.capacity,
        });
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
      if (isUnlimitedCapacity(demand.capacity)) continue;
      const [enrolledRow] = await tx
        .select({ count: count() })
        .from(seriesSlotEnrollment)
        .where(
          and(
            eq(seriesSlotEnrollment.programSessionId, demand.sessionId),
            sql`LEFT(${seriesSlotEnrollment.slotDate}, 10) = ${demand.date}`,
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
      const regResult = await createRegistrationInTx(
        tx,
        item,
        paymentId,
        netItemPrice(item).toFixed(2),
      );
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

  // 3. GROUP SESSION REGISTRATIONS (all session rows already locked FOR UPDATE in canonical order)
  if (groupItems.length > 0) {
    const lockedGroupSessions = lockedAllSessions;

    // Re-read each Group program AFTER locking session rows to ensure it wasn't
    // deactivated or switched to a Series program mid-checkout.
    for (const programId of Array.from(
      new Set(groupItems.map((g) => g.item.programId)),
    ).sort()) {
      const [freshProgram] = await tx
        .select({
          id: program.id,
          name: program.name,
          isActive: program.isActive,
          schedulingType: program.schedulingType,
        })
        .from(program)
        .where(eq(program.id, programId))
        .limit(1);
      if (!freshProgram || !freshProgram.isActive) {
        throw new CheckoutConflictError(
          "A selected program is no longer available.",
        );
      }
      if (freshProgram.schedulingType === "series") {
        throw new CheckoutConflictError(
          `${freshProgram.name}'s scheduling format changed. Please return to your cart and try again.`,
        );
      }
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
      // Count paid seats in BOTH registration tables so the result never depends on program.type
      const [adultEnrolledRow] = await tx
        .select({ count: count() })
        .from(adultRegistration)
        .where(
          and(
            eq(adultRegistration.programSessionId, sessId),
            eq(adultRegistration.paymentStatus, "paid"),
          ),
        );
      const [juniorEnrolledRow] = await tx
        .select({ count: count() })
        .from(juniorProgramRegistration)
        .where(
          and(
            eq(juniorProgramRegistration.programSessionId, sessId),
            eq(juniorProgramRegistration.paymentStatus, "paid"),
          ),
        );
      const enrolled =
        Number(adultEnrolledRow?.count ?? 0) +
        Number(juniorEnrolledRow?.count ?? 0);
      if (!isUnlimitedCapacity(sess.capacity) && enrolled + demand.needed > sess.capacity) {
        const spotsLeft = Math.max(0, sess.capacity - enrolled);
        throw new CheckoutConflictError(
          spotsLeft === 0
            ? `${demand.programRow.name} (${sess.name}) is now full.`
            : `Only ${spotsLeft} ${spotsLeft === 1 ? "spot is" : "spots are"} available for ${demand.programRow.name} (${sess.name}), but your order requests ${demand.needed}.`,
        );
      }
    }

    for (const { item } of groupItems) {
      await createRegistrationInTx(
        tx,
        item,
        paymentId,
        netItemPrice(item).toFixed(2),
      );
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
  orderSummary?: OrderSummary;
}) {
  // 1. Create Google Calendar events for confirmed private bookings + check external conflicts
  if (params.createdPrivateBookings.length > 0) {
    try {
      const activeIntegration = await getActiveGoogleCalendarIntegration();
      if (activeIntegration) {
        let currentAccessToken = activeIntegration.accessToken;
        let currentRefreshToken = activeIntegration.refreshToken || undefined;
        for (const pb of params.createdPrivateBookings) {
          let createdEventId: string | undefined;
          try {
            const deterministicEventId = `b${pb.bookingId.replace(/-/g, "").toLowerCase()}`;
            const gEvent = await createEvent(
              currentAccessToken,
              currentRefreshToken,
              activeIntegration.calendarId,
              {
                id: deterministicEventId,
                summary: pb.title,
                description: pb.calendarDescription,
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
                if (tokens.access_token) currentAccessToken = tokens.access_token;
                if (tokens.refresh_token) currentRefreshToken = tokens.refresh_token;
                await updateGoogleCalendarTokens(activeIntegration.id, {
                  accessToken: tokens.access_token || undefined,
                  refreshToken: tokens.refresh_token || undefined,
                });
              },
            );
            createdEventId = gEvent.id || deterministicEventId;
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

          // Chosen slots in date order; fall back to the session's schedule
          // when the item carries no slots.
          const metaSlots = item.metadata
            ? [...parseNormalizedSlots(item.metadata)].sort((a, b) =>
                `${a.date} ${a.startTime}`.localeCompare(`${b.date} ${b.startTime}`),
              )
            : [];
          if (metaSlots.length > 0) {
            startDate = parseLocalDate(metaSlots[0].date);
            sessionDates = metaSlots.map(buildEmailSessionDate);
            sessionInfo = sessionDates
              .map((sd) => `${sd.dayOfWeek}, ${sd.time} · ${sd.shortDate}`)
              .join("; ");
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

      // Every adult on the order (adult registrants + junior parents) gets the
      // full confirmation + receipt
      const recipients = getOrderEmailRecipients(params.items);
      if (recipients.length === 0) {
        recipients.push({ email: params.recipientEmail, firstName: "" });
      }
      for (let i = 0; i < recipients.length; i++) {
        const r = recipients[i];
        // Space emails past Resend's 2 req/s rate limit for multi-recipient orders
        if (i > 0) {
          await new Promise((resolve) => setTimeout(resolve, 550));
        }
        const emailRes = await sendRegistrationConfirmationEmail({
          to: r.email,
          greetingName: r.firstName || undefined,
          items: emailItems,
          totalAmount: params.totalAmount,
          paymentId: params.paymentId,
          orderSummary: params.orderSummary,
        });
        if (!emailRes.success) {
          console.error(
            `[Checkout Email] Failed to send confirmation email to ${r.email}:`,
            emailRes.error,
          );
        }
      }
    } catch (emailErr) {
      console.error(
        "[Checkout] Failed to send full-coverage confirmation email:",
        emailErr,
      );
    }
  }
}
