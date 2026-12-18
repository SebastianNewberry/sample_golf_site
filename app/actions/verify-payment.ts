"use server";

import stripe from "@/lib/stripe";
import {
  getCheckoutSessionByCheckoutId,
  getCheckoutSessionByPaymentIntentId,
} from "@/db/queries/checkout-sessions";

export interface VerifyPaymentResult {
  verified: boolean;
  status:
    | "completed"
    | "processing"
    | "refunded_conflict"
    | "refund_failed"
    | "failed"
    | "expired"
    | "invalid"
    | "error"
    | string;
  refunded?: boolean;
  error?: string;
}

/**
 * Single fast status check of a Stripe PaymentIntent + checkout_session row.
 * Designed to be polled cleanly from the client until settled, avoiding
 * long-running server-side sleep loops while never falsely reporting
 * "Registration Complete!" while the webhook is still in flight.
 */
export async function verifyPaymentStatus(
  paymentIntentId: string,
): Promise<VerifyPaymentResult> {
  try {
    if (!paymentIntentId || !paymentIntentId.startsWith("pi_")) {
      return {
        verified: false,
        status: "invalid",
        error: "Invalid payment reference.",
      };
    }

    const [paymentIntent, checkoutByPi] = await Promise.all([
      stripe.paymentIntents.retrieve(paymentIntentId),
      getCheckoutSessionByPaymentIntentId(paymentIntentId),
    ]);

    if (
      paymentIntent.status !== "succeeded" &&
      paymentIntent.status !== "processing"
    ) {
      return {
        verified: false,
        status: paymentIntent.status,
        error: `Payment was not completed. Status: ${paymentIntent.status}`,
      };
    }

    // Cart checkouts always have a checkout_session. If it isn't linked to this
    // PaymentIntent yet, look it up by the checkoutId in the PI metadata, and
    // never report a cart order as completed until the webhook has fulfilled it.
    const isCartCheckout = paymentIntent.metadata?.type === "cart_checkout";
    const checkout =
      checkoutByPi ??
      (isCartCheckout && paymentIntent.metadata?.checkoutId
        ? await getCheckoutSessionByCheckoutId(paymentIntent.metadata.checkoutId)
        : null);

    if (!checkout && isCartCheckout) {
      return { verified: false, status: "processing" };
    }

    if (!checkout) {
      // Standalone payment intent without a checkout_session (e.g., gift card purchase)
      if (paymentIntent.status === "succeeded") {
        return { verified: true, status: "completed" };
      }
      return { verified: false, status: "processing" };
    }

    if (checkout.status === "completed") {
      return { verified: true, status: "completed" };
    }

    if (checkout.status === "refunded_conflict") {
      return {
        verified: false,
        status: "refunded_conflict",
        refunded: true,
        error:
          checkout.failureReason ||
          "One or more items in your cart were just booked by another customer. Your payment has been automatically refunded.",
      };
    }

    if (checkout.status === "refund_failed") {
      return {
        verified: false,
        status: "refund_failed",
        error:
          checkout.failureReason ||
          "One or more items became unavailable during checkout, and we could not automatically issue your refund. Please contact us at (248) 563-3561 with your payment reference.",
      };
    }

    // An earlier card attempt on this same PaymentIntent was declined (status
    // "failed"), but the retry succeeded — the webhook is still fulfilling it.
    if (checkout.status === "failed" && paymentIntent.status === "succeeded") {
      return { verified: false, status: "processing" };
    }

    if (checkout.status === "failed" || checkout.status === "expired") {
      return {
        verified: false,
        status: checkout.status,
        error:
          checkout.failureReason ||
          "Your registration could not be finalized. Please contact support.",
      };
    }

    // checkout.status is "pending" or "processing" — webhook is still settling
    return { verified: false, status: "processing" };
  } catch (error) {
    console.error("[verifyPaymentStatus] Error:", error);
    return {
      verified: false,
      status: "error",
      error: "Unable to verify payment status. Please contact support.",
    };
  }
}
