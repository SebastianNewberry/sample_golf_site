"use server";

import crypto from "crypto";
import { z } from "zod";
import stripe from "@/lib/stripe";
import {
  cancelPendingGiftCard,
  createGiftCard,
  generateGiftCardCode,
  getGiftCardByCode,
  getGiftCardById,
  getGiftCardByPaymentIntentId,
  updateGiftCardPaymentIntent,
} from "@/db/queries/gift-cards";
import { getPromoCodeByCode, getPromoCodeById } from "@/db/queries/promo-codes";

const purchaseGiftCardSchema = z.object({
  amount: z
    .number()
    .refine((v) => Number.isFinite(v), "Invalid gift card amount")
    .refine(
      (v) => v >= 10 && v <= 1000,
      "Gift card amount must be between $10 and $1,000",
    ),
  purchaserName: z.string().trim().min(1, "Your full name is required").max(120),
  purchaserEmail: z.string().trim().email("Please enter a valid email address"),
  recipientEmail: z
    .string()
    .trim()
    .email("Please enter a valid recipient email address")
    .optional()
    .or(z.literal("")),
  previousGiftCardId: z.string().uuid().optional(),
  previousPaymentIntentId: z.string().min(1).optional(),
});

/**
 * Purchase a gift card — creates a pending record and Stripe PaymentIntent
 */
export async function purchaseGiftCard(data: {
  amount: number;
  purchaserName: string;
  purchaserEmail: string;
  recipientEmail?: string;
  previousGiftCardId?: string;
  previousPaymentIntentId?: string;
}) {
  const parsed = purchaseGiftCardSchema.safeParse(data);
  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message || "Please check your gift card details.",
    };
  }

  const normalizedAmount = Math.round(parsed.data.amount * 100) / 100;
  const purchaserName = parsed.data.purchaserName;
  const purchaserEmail = parsed.data.purchaserEmail.toLowerCase();
  const recipientEmail = parsed.data.recipientEmail
    ? parsed.data.recipientEmail.toLowerCase()
    : undefined;

  // Clean up any abandoned pending attempt from clicking "Back to details"
  // Only cancel when the PaymentIntent is verified to be a pending gift_card_purchase
  // matching the supplied previousGiftCardId.
  if (parsed.data.previousPaymentIntentId && parsed.data.previousGiftCardId) {
    try {
      const prevPi = await stripe.paymentIntents.retrieve(
        parsed.data.previousPaymentIntentId,
      );
      const isMatchingGiftCardPi =
        prevPi.metadata?.type === "gift_card_purchase" &&
        prevPi.metadata?.giftCardId === parsed.data.previousGiftCardId;
      const isCancelableStatus =
        prevPi.status === "requires_payment_method" ||
        prevPi.status === "requires_confirmation" ||
        prevPi.status === "requires_action";

      if (isMatchingGiftCardPi && isCancelableStatus) {
        await stripe.paymentIntents.cancel(prevPi.id);
        const verifiedGiftCardId =
          prevPi.metadata?.giftCardId || parsed.data.previousGiftCardId;
        if (verifiedGiftCardId) {
          await cancelPendingGiftCard(verifiedGiftCardId);
        }
      }
    } catch {
      // Best-effort cleanup
    }
  }

  // Generate unique 12-character code
  let code = generateGiftCardCode();

  // Ensure uniqueness (very unlikely collision but be safe)
  let existing = await getGiftCardByCode(code);
  let attempts = 0;
  while (existing && attempts < 5) {
    code = generateGiftCardCode();
    existing = await getGiftCardByCode(code);
    attempts++;
  }

  if (existing) {
    return { error: "Failed to generate unique gift card code. Please try again." };
  }

  // Create gift card record (pending until payment confirmed)
  const giftCard = await createGiftCard({
    code,
    initialAmount: normalizedAmount.toFixed(2),
    purchaserEmail,
    purchaserName,
    recipientEmail,
  });

  try {
    // Create Stripe PaymentIntent
    const paymentIntent = await stripe.paymentIntents.create({
      amount: Math.round(normalizedAmount * 100), // Stripe uses cents
      currency: "usd",
      automatic_payment_methods: {
        enabled: true,
      },
      receipt_email: purchaserEmail,
      metadata: {
        type: "gift_card_purchase",
        giftCardId: giftCard.id,
        giftCardCode: code,
        purchaserEmail,
        purchaserName,
        recipientEmail: recipientEmail || "",
        amount: normalizedAmount.toFixed(2),
      },
    });

    await updateGiftCardPaymentIntent(giftCard.id, paymentIntent.id);

    return {
      clientSecret: paymentIntent.client_secret,
      paymentIntentId: paymentIntent.id,
      code,
      giftCardId: giftCard.id,
    };
  } catch (err) {
    await cancelPendingGiftCard(giftCard.id).catch(() => {});
    console.error("[purchaseGiftCard] Failed to create Stripe PaymentIntent:", err);
    return {
      error: "Could not initialize payment. Please check your details and try again.",
    };
  }
}

/**
 * Verify a gift card purchase after a redirect-based Stripe payment method returns
 * or while polling activation status. Requires the matching payment_intent_client_secret
 * so knowing a non-secret PaymentIntent ID alone cannot leak live redeemable codes.
 */
export async function verifyGiftCardPurchase(
  paymentIntentId: string,
  paymentIntentClientSecret: string,
): Promise<{
  status: "succeeded" | "processing" | "failed";
  activated?: boolean;
  code?: string;
  amount?: number;
  error?: string;
}> {
  if (
    !paymentIntentId ||
    !paymentIntentId.startsWith("pi_") ||
    !paymentIntentClientSecret ||
    typeof paymentIntentClientSecret !== "string"
  ) {
    return { status: "failed", error: "Invalid payment reference." };
  }

  try {
    const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId);
    if (paymentIntent.metadata?.type !== "gift_card_purchase") {
      return { status: "failed", error: "Payment reference is not a gift card purchase." };
    }

    const expectedSecret = paymentIntent.client_secret;
    if (!expectedSecret) {
      return { status: "failed", error: "Unable to verify payment reference." };
    }
    const providedBuf = Buffer.from(paymentIntentClientSecret, "utf8");
    const expectedBuf = Buffer.from(expectedSecret, "utf8");
    if (
      providedBuf.length !== expectedBuf.length ||
      !crypto.timingSafeEqual(providedBuf, expectedBuf)
    ) {
      return { status: "failed", error: "Invalid payment verification token." };
    }

    const card = await getGiftCardByPaymentIntentId(paymentIntentId);
    const amount = card
      ? parseFloat(card.initialAmount)
      : paymentIntent.amount / 100;

    if (paymentIntent.status === "succeeded") {
      return {
        status: "succeeded",
        activated: Boolean(card && card.status === "active" && card.isActive),
        code: card?.code || paymentIntent.metadata?.giftCardCode || "",
        amount,
      };
    }

    if (paymentIntent.status === "processing") {
      return {
        status: "processing",
        amount,
      };
    }

    return {
      status: "failed",
      error: "Payment was not completed. Please try again.",
    };
  } catch (err) {
    console.error("[verifyGiftCardPurchase] Failed to verify payment:", err);
    return {
      status: "failed",
      error: "Could not verify payment status. Please check your email for confirmation.",
    };
  }
}

/**
 * Validate a discount code — could be a gift card or promo code
 * Returns info for display in the checkout UI (does NOT deduct anything)
 */
export async function validateDiscountCode(code: string) {
  const trimmedUpper = code.toUpperCase().trim();
  const strippedGiftCode = trimmedUpper.replace(/-/g, "");

  if (!trimmedUpper) {
    return { valid: false, error: "Please enter a code" };
  }

  // Check gift cards first (12-char alphanumeric, stored without hyphens)
  const giftCardResult = strippedGiftCode
    ? await getGiftCardByCode(strippedGiftCode)
    : null;
  if (giftCardResult) {
    if (giftCardResult.status === "cancelled") {
      return { valid: false, error: "This gift card has been cancelled" };
    }
    if (giftCardResult.status === "depleted") {
      return { valid: false, error: "This gift card has no remaining balance" };
    }
    if (!giftCardResult.isActive || giftCardResult.status !== "active") {
      return { valid: false, error: "This gift card has not been activated yet" };
    }

    const balance = parseFloat(giftCardResult.currentBalance);
    if (balance <= 0) {
      return { valid: false, error: "This gift card has no remaining balance" };
    }

    return {
      valid: true,
      type: "gift_card" as const,
      discountId: giftCardResult.id,
      code: giftCardResult.code,
      balance,
      discountType: "fixed" as const,
      discountValue: balance,
    };
  }

  // Check promo codes — preserve hyphens first (e.g. SUMMER-20), then fall back to hyphen-stripped
  const promoCodeResult =
    (await getPromoCodeByCode(trimmedUpper)) ||
    (strippedGiftCode !== trimmedUpper
      ? await getPromoCodeByCode(strippedGiftCode)
      : null);
  if (promoCodeResult) {
    if (!promoCodeResult.isActive) {
      return { valid: false, error: "This promo code is no longer active" };
    }

    // Check usage limits
    if (
      promoCodeResult.maxUses !== null &&
      promoCodeResult.currentUses >= promoCodeResult.maxUses
    ) {
      return { valid: false, error: "This promo code has reached its usage limit" };
    }

    // Check date validity
    const now = new Date();
    if (promoCodeResult.validFrom && now < promoCodeResult.validFrom) {
      return { valid: false, error: "This promo code is not yet valid" };
    }
    if (promoCodeResult.validUntil && now > promoCodeResult.validUntil) {
      return { valid: false, error: "This promo code has expired" };
    }

    return {
      valid: true,
      type: "promo" as const,
      discountId: promoCodeResult.id,
      code: promoCodeResult.code,
      discountType: promoCodeResult.discountType as "percentage" | "fixed",
      discountValue: parseFloat(promoCodeResult.discountValue),
    };
  }

  return { valid: false, error: "Invalid code. Please check and try again." };
}

/**
 * Re-fetch live database values for currently applied promo code and gift cards
 * so balance adjustments, value edits, or deactivations in golf-crm sync immediately
 * on page load, cart refresh, and tab return.
 */
export async function refreshAppliedDiscounts(params: {
  promoId?: string | null;
  giftCardIds?: string[];
}): Promise<{
  promo?: {
    id: string;
    valid: boolean;
    code?: string;
    discountType?: "percentage" | "fixed";
    discountValue?: number;
  };
  giftCards: Array<{
    id: string;
    valid: boolean;
    code?: string;
    liveBalance: number;
  }>;
}> {
  const promoId = params.promoId?.trim() || null;
  const giftCardIds = Array.from(
    new Set((params.giftCardIds ?? []).map((id) => id.trim()).filter(Boolean)),
  ).slice(0, 5);

  const [promoResult, giftCardResults] = await Promise.all([
    promoId
      ? getPromoCodeById(promoId)
          .then((promo) => {
            if (!promo || !promo.isActive) {
              return { id: promoId, valid: false };
            }
            const now = new Date();
            if (promo.validFrom && now < promo.validFrom) {
              return { id: promoId, valid: false };
            }
            if (promo.validUntil && now > promo.validUntil) {
              return { id: promoId, valid: false };
            }
            if (promo.maxUses !== null && promo.currentUses >= promo.maxUses) {
              return { id: promoId, valid: false };
            }
            const parsedVal = parseFloat(promo.discountValue);
            return {
              id: promo.id,
              valid: Number.isFinite(parsedVal) && parsedVal > 0,
              code: promo.code,
              discountType: promo.discountType as "percentage" | "fixed",
              discountValue: parsedVal,
            };
          })
          .catch((err) => {
            console.error("Transient error refreshing promo code:", err);
            return undefined;
          })
      : Promise.resolve(undefined),
    Promise.all(
      giftCardIds.map((id) =>
        getGiftCardById(id)
          .then((card) => {
            if (!card || !card.isActive || card.status !== "active") {
              return { id, valid: false, liveBalance: 0 };
            }
            const liveBalance = parseFloat(card.currentBalance);
            if (!Number.isFinite(liveBalance) || liveBalance <= 0) {
              return { id: card.id, valid: false, code: card.code, liveBalance: 0 };
            }
            return {
              id: card.id,
              valid: true,
              code: card.code,
              liveBalance: Math.round(liveBalance * 100) / 100,
            };
          })
          .catch((err) => {
            console.error("Transient error refreshing gift card:", err);
            return null;
          }),
      ),
    ),
  ]);

  return {
    ...(promoResult ? { promo: promoResult } : {}),
    giftCards: giftCardResults.filter(
      (g): g is NonNullable<typeof g> => g !== null,
    ),
  };
}
