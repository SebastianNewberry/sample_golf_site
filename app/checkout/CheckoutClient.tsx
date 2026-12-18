"use client";

import React, { useState, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { loadStripe } from "@stripe/stripe-js";
import { Elements } from "@stripe/react-stripe-js";
import { useCart } from "@/app/components/cart/CartContext";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  CheckCircle2,
  XCircle,
  Loader2,
  ArrowLeft,
  ArrowRight,
  ShoppingCart,
  User,
  CreditCard,
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { CheckoutAdultForm, type AdultFormData } from "./CheckoutAdultForm";
import {
  CheckoutJuniorForm,
  type JuniorSubmittedFormData,
} from "./CheckoutJuniorForm";
import { createCheckoutPaymentIntent } from "@/app/actions/checkout";
import { validateCartAvailability } from "@/app/actions/validation";
import { EmbeddedPaymentForm } from "@/app/components/checkout/EmbeddedPaymentForm";
import { verifyPaymentStatus } from "@/app/actions/verify-payment";
import { formatGiftCardCode, formatPrice } from "@/lib/utils";
import { cartItemLineTotal } from "@/lib/pricing-options";
import { DiscountSection } from "@/app/components/cart/DiscountSection";
import {
  resolveProgramImage,
  shouldContainProgramImage,
} from "@/lib/program-images";

// Initialize Stripe
const stripePromise = loadStripe(
  process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY!,
);

type SavedCheckoutFormData = AdultFormData | JuniorSubmittedFormData;

interface BaseCartItemFormData {
  cartItemId: string;
  programId: string;
  programSessionId?: string;
  storageKey: string;
}

type CartItemFormData =
  | (BaseCartItemFormData & {
      registrationType: "adult";
      formData: AdultFormData | null;
    })
  | (BaseCartItemFormData & {
      registrationType: "junior";
      formData: JuniorSubmittedFormData | null;
    });

function isCompleteAdultForm(data: unknown): data is AdultFormData {
  if (!data || typeof data !== "object") return false;
  const record = data as Record<string, unknown>;
  const filled = (v: unknown) =>
    typeof v === "string" ? v.trim().length > 0 : v != null;
  const validEmail = (v: unknown) =>
    typeof v === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());
  const validPhone = (v: unknown) =>
    typeof v === "string" &&
    /^[2-9]\d{2}[2-9]\d{6}$/.test(v.replace(/\D/g, ""));
  return (
    ["firstName", "lastName"].every((k) => filled(record[k])) &&
    validEmail(record.email) &&
    validPhone(record.phoneNumber)
  );
}

function isCompleteJuniorForm(data: unknown): data is JuniorSubmittedFormData {
  if (!data || typeof data !== "object") return false;
  const record = data as Record<string, unknown>;
  const filled = (v: unknown) =>
    typeof v === "string" ? v.trim().length > 0 : v != null;
  const validEmail = (v: unknown) =>
    typeof v === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());
  const validPhone = (v: unknown) =>
    typeof v === "string" &&
    /^[2-9]\d{2}[2-9]\d{6}$/.test(v.replace(/\D/g, ""));
  const age = Number(record.childAge);
  return (
    [
      "primaryContactFirstName",
      "primaryContactLastName",
      "childFirstName",
      "childLastName",
      "childExperienceLevel",
      "phoneType",
      "preferredContactMethod",
    ].every((k) => filled(record[k])) &&
    validEmail(record.primaryContactEmail) &&
    validPhone(record.primaryContactPhone) &&
    Number.isInteger(age) &&
    age >= 4 &&
    age <= 18
  );
}

// Success component — polls server-side checkout status cleanly until webhook settles
function CheckoutSuccess({
  freeCheckoutId,
}: {
  freeCheckoutId?: string | null;
}) {
  const { clearDiscounts, refreshCart, setHeldBadgeCount, itemCount } = useCart();
  const router = useRouter();
  const searchParams = useSearchParams();
  const paymentIntentId = searchParams.get("payment_intent");
  const skipPayment = searchParams.get("free") === "true";

  // Capture initial itemCount on mount so if the Stripe webhook already cleared the cart
  // before redirect SSR (initialItemCount === 0), we don't pop the badge back to N -> 0.
  const initialItemCountRef = useRef(itemCount);

  // Keep latest callbacks in refs so router.refresh() or context identity updates
  // never restart the polling effect and flicker the screen back to the spinner.
  const routerRef = useRef(router);
  routerRef.current = router;
  const clearDiscountsRef = useRef(clearDiscounts);
  clearDiscountsRef.current = clearDiscounts;
  const refreshCartRef = useRef(refreshCart);
  refreshCartRef.current = refreshCart;
  const setHeldBadgeCountRef = useRef(setHeldBadgeCount);
  setHeldBadgeCountRef.current = setHeldBadgeCount;

  const [verificationState, setVerificationState] = useState<
    | "verifying"
    | "verified"
    | "refunded"
    | "refund_failed"
    | "processing_timeout"
    | "failed"
  >("verifying");
  const [errorMessage, setErrorMessage] = useState("");
  const [retryCount, setRetryCount] = useState(0);
  const verifiedOrderKeyRef = useRef<string | null>(null);

  // Hold the pre-redirect cart badge count steady during verification so the navbar
  // never flickers blank -> filled -> blank while the webhook finishes.
  useLayoutEffect(() => {
    if (verificationState === "verifying") {
      if (skipPayment) {
        try {
          sessionStorage.removeItem("pending_order_badge_count");
        } catch {
          // Ignore storage errors
        }
        if (initialItemCountRef.current > 0) {
          setHeldBadgeCountRef.current(initialItemCountRef.current);
        }
      } else {
        let badgeToHold: number | null = null;
        try {
          const raw = sessionStorage.getItem("pending_order_badge_count");
          const parsed = raw ? Number(raw) : 0;
          if (
            initialItemCountRef.current > 0 &&
            Number.isFinite(parsed) &&
            parsed > 0
          ) {
            badgeToHold = parsed;
          } else {
            sessionStorage.removeItem("pending_order_badge_count");
          }
        } catch {
          // Ignore storage errors
        }
        if (
          badgeToHold === null &&
          retryCount === 0 &&
          initialItemCountRef.current > 0
        ) {
          badgeToHold = initialItemCountRef.current;
        }
        if (badgeToHold !== null) {
          setHeldBadgeCountRef.current(badgeToHold);
        }
      }
    }
    return () => {
      setHeldBadgeCountRef.current(null);
    };
  }, [verificationState, skipPayment, retryCount]);

  // Helper to finalize cart clearing once an order is confirmed, returning only
  // after the refreshed cart state is committed so the navbar badge clears cleanly
  // in the same frame that the confirmation screen renders.
  const finalizeVerifiedOrder = async (
    orderKey: string | null,
    isCancelled: () => boolean,
  ) => {
    const clearedKey = orderKey ? `checkout_cleared_${orderKey}` : null;
    let alreadyCleared = false;
    try {
      alreadyCleared = Boolean(clearedKey && localStorage.getItem(clearedKey));
    } catch {
      // Ignore storage errors
    }
    if (!alreadyCleared) {
      clearDiscountsRef.current();
      try {
        localStorage.removeItem("checkout_form_data");
        localStorage.removeItem("checkout_form_drafts");
        localStorage.removeItem("pending_checkout_id");
      } catch {
        // Ignore storage errors
      }
      await refreshCartRef.current({ skipDiscountSync: true, force: true });
      if (isCancelled()) return;
      if (clearedKey) {
        try {
          localStorage.setItem(clearedKey, "1");
        } catch {
          // Ignore storage errors
        }
      }
      routerRef.current.refresh();
    }
    if (isCancelled()) return;
    try {
      sessionStorage.removeItem("pending_order_badge_count");
    } catch {
      // Ignore storage errors
    }
    setHeldBadgeCountRef.current(null);
  };

  useEffect(() => {
    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;

    if (!paymentIntentId) {
      let storedFreeKey: string | null = null;
      try {
        storedFreeKey = skipPayment
          ? sessionStorage.getItem("free_checkout_completed")
          : null;
      } catch {
        // Ignore storage errors
      }
      const freeKey = skipPayment ? storedFreeKey || freeCheckoutId || null : null;
      if (freeKey) {
        verifiedOrderKeyRef.current = freeKey;
        void finalizeVerifiedOrder(freeKey, () => cancelled).then(() => {
          if (!cancelled) {
            setVerificationState("verified");
          }
        });
      } else {
        setHeldBadgeCountRef.current(null);
        routerRef.current.replace("/cart");
      }
      return () => {
        cancelled = true;
      };
    }

    // Once this paymentIntentId has been verified, never regress back to the spinner
    if (verifiedOrderKeyRef.current === paymentIntentId) {
      return;
    }

    setVerificationState("verifying");

    const MAX_ATTEMPTS = 20;
    const POLL_INTERVAL_MS = 1500;

    const releaseHeldBadge = () => {
      try {
        sessionStorage.removeItem("pending_order_badge_count");
      } catch {
        // Ignore storage errors
      }
      setHeldBadgeCountRef.current(null);
    };

    const pollOnce = async (attempt: number) => {
      if (cancelled) return;
      try {
        const result = await verifyPaymentStatus(paymentIntentId);
        if (cancelled) return;

        if (result.verified) {
          verifiedOrderKeyRef.current = paymentIntentId;
          await finalizeVerifiedOrder(paymentIntentId, () => cancelled);
          if (cancelled) return;
          setVerificationState("verified");
          return;
        }

        if (result.refunded) {
          const reasonText =
            result.error ||
            "One or more items in your order were just booked by another customer. Your payment has been automatically refunded.";
          try {
            localStorage.removeItem("pending_checkout_id");
          } catch {
            // Ignore storage errors
          }
          // Sync live cart & discounts (removes only invalid codes and updates live balances)
          await refreshCartRef.current({ force: true });
          if (cancelled) return;
          releaseHeldBadge();
          setVerificationState("refunded");
          setErrorMessage(reasonText);
          return;
        }

        if (result.status === "refund_failed") {
          try {
            localStorage.removeItem("pending_checkout_id");
          } catch {
            // Ignore storage errors
          }
          await refreshCartRef.current({ force: true });
          if (cancelled) return;
          releaseHeldBadge();
          setVerificationState("refund_failed");
          setErrorMessage(
            result.error ||
              "One or more items became unavailable during checkout, and we could not automatically issue your refund. Please do not retry payment — contact us at (248) 563-3561.",
          );
          return;
        }

        if (result.status === "processing") {
          if (attempt + 1 < MAX_ATTEMPTS) {
            timerId = setTimeout(() => {
              void pollOnce(attempt + 1);
            }, POLL_INTERVAL_MS);
          } else {
            releaseHeldBadge();
            setVerificationState("processing_timeout");
          }
          return;
        }

        try {
          localStorage.removeItem("pending_checkout_id");
        } catch {
          // Ignore storage errors
        }
        await refreshCartRef.current({ force: true });
        if (cancelled) return;
        releaseHeldBadge();
        setVerificationState("failed");
        setErrorMessage(result.error || "Payment could not be verified.");
      } catch {
        if (cancelled) return;
        releaseHeldBadge();
        setVerificationState("failed");
        setErrorMessage(
          "We could not confirm your registration status right now. Please check your email or contact us at (248) 563-3561.",
        );
      }
    };

    void pollOnce(0);

    return () => {
      cancelled = true;
      if (timerId) clearTimeout(timerId);
    };
  }, [paymentIntentId, skipPayment, retryCount]);

  if (verificationState === "verifying") {
    return (
      <div className="text-center py-12">
        <Loader2 className="h-10 w-10 animate-spin text-green-600 mx-auto mb-4" />
        <h2 className="text-xl font-semibold text-gray-700">
          Finalizing your registration...
        </h2>
        <p className="text-gray-500 mt-2">This will only take a moment.</p>
      </div>
    );
  }

  if (verificationState === "processing_timeout") {
    return (
      <div className="text-center py-12">
        <h2 className="text-3xl font-bold text-gray-900 mb-4">
          Payment Received — Finalizing Registration
        </h2>
        <p className="text-base text-gray-700 max-w-lg mx-auto mb-6">
          Your payment went through, and our system is still finishing up your
          booking confirmation. This occasionally takes a little longer during
          busy periods.
        </p>
        <div className="bg-blue-50 border border-blue-200 rounded-lg p-5 max-w-md mx-auto mb-8 text-left">
          <p className="text-blue-900 text-sm">
            Please check your email shortly for your confirmation receipt. You
            can also click below to check status again, or call us at{" "}
            <a href="tel:+12485633561" className="font-medium underline">
              (248) 563-3561
            </a>
            .
          </p>
        </div>
        <div className="flex flex-col sm:flex-row gap-2.5 justify-center items-center">
          <Button
            size="sm"
            onClick={() => setRetryCount((c) => c + 1)}
            className="w-full sm:w-auto h-10 rounded-lg px-5 text-sm font-semibold bg-green-600 enabled:hover:bg-green-700 text-white"
          >
            Check Status Again
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => router.push("/")}
            className="w-full sm:w-auto h-10 rounded-lg border border-gray-300 px-4 text-sm font-medium text-gray-700 enabled:hover:bg-gray-50 enabled:hover:text-gray-900"
          >
            Return to Home
          </Button>
        </div>
      </div>
    );
  }

  if (verificationState === "refunded") {
    const isDiscountConflict = /promo|gift card/i.test(errorMessage);
    const isDuplicateOrder = /already completed|duplicate payment/i.test(
      errorMessage,
    );
    return (
      <div className="text-center py-12">
        <div className="inline-flex items-center justify-center w-20 h-20 bg-amber-100 rounded-full mb-6">
          <XCircle className="w-10 h-10 text-amber-600" />
        </div>
        <h2 className="text-3xl font-bold text-gray-900 mb-4">
          {isDuplicateOrder
            ? "Duplicate Payment — Automatically Refunded"
            : isDiscountConflict
              ? "Discount No Longer Valid — Payment Refunded"
              : "Slot No Longer Available — Payment Refunded"}
        </h2>
        <p className="text-base text-gray-700 max-w-lg mx-auto mb-6">
          {errorMessage}
        </p>
        <div className="bg-amber-50 border border-amber-200 rounded-lg p-5 max-w-md mx-auto mb-8 text-left">
          <p className="text-amber-900 text-sm">
            {isDuplicateOrder
              ? "Your original order is confirmed (please check your email for your confirmation receipt), and this duplicate payment has been automatically refunded to your original payment method (please allow 5–10 business days for your bank to post it)."
              : `A full refund has been automatically issued to your original payment method (please allow 5–10 business days for your bank to post it). ${
                  isDiscountConflict
                    ? "Your cart items have been preserved so you can review your order and try again without that code."
                    : "Your cart items have been preserved so you can remove the unavailable slot and choose another time."
                }`}
          </p>
        </div>
        <div className="flex flex-col sm:flex-row gap-2.5 justify-center items-center">
          {!isDuplicateOrder && (
            <Button
              size="sm"
              onClick={() => router.push("/cart?validate=true")}
              className="w-full sm:w-auto h-10 rounded-lg px-5 text-sm font-semibold bg-orange-500 enabled:hover:bg-orange-600 text-white"
            >
              Return to Cart
            </Button>
          )}
          <Button
            variant={isDuplicateOrder ? "default" : "outline"}
            size="sm"
            onClick={() => router.push("/")}
            className={
              isDuplicateOrder
                ? "w-full sm:w-auto h-10 rounded-lg px-5 text-sm font-semibold bg-green-600 enabled:hover:bg-green-700 text-white"
                : "w-full sm:w-auto h-10 rounded-lg border border-gray-300 px-4 text-sm font-medium text-gray-700 enabled:hover:bg-gray-50 enabled:hover:text-gray-900"
            }
          >
            Return to Home
          </Button>
        </div>
      </div>
    );
  }

  if (verificationState === "refund_failed") {
    return (
      <div className="text-center py-12">
        <div className="inline-flex items-center justify-center w-20 h-20 bg-red-100 rounded-full mb-6">
          <XCircle className="w-10 h-10 text-red-600" />
        </div>
        <h2 className="text-3xl font-bold text-gray-900 mb-4">
          Action Required — Contact Us for Refund
        </h2>
        <p className="text-base text-gray-700 max-w-lg mx-auto mb-6">
          {errorMessage}
        </p>
        <div className="bg-red-50 border border-red-200 rounded-lg p-5 max-w-md mx-auto mb-8 text-left">
          <p className="text-red-800 text-sm">
            Your payment <strong>was processed</strong>, but an item in your
            order became unavailable at the same instant and our automatic
            refund could not be completed. <strong>Please do not submit a second
            payment.</strong> Call us at{" "}
            <a href="tel:+12485633561" className="font-semibold underline">
              (248) 563-3561
            </a>{" "}
            and we will immediately issue your full refund.
          </p>
        </div>
        <div className="flex gap-3 justify-center">
          <Button
            size="sm"
            onClick={() => router.push("/")}
            className="h-10 rounded-lg px-5 text-sm font-semibold bg-green-600 enabled:hover:bg-green-700 text-white"
          >
            Return to Home
          </Button>
        </div>
      </div>
    );
  }

  if (verificationState === "failed") {
    return (
      <div className="text-center py-12">
        <div className="inline-flex items-center justify-center w-20 h-20 bg-red-100 rounded-full mb-6">
          <XCircle className="w-10 h-10 text-red-600" />
        </div>
        <h2 className="text-3xl font-bold text-gray-900 mb-4">Payment Issue</h2>
        <p className="text-lg text-gray-600 mb-8">{errorMessage}</p>
        <div className="bg-red-50 border border-red-200 rounded-lg p-6 max-w-md mx-auto mb-8">
          <p className="text-red-700 text-sm">
            Your payment may not have been processed. Please contact us at{" "}
            <a href="tel:+12485633561" className="font-medium underline">
              (248) 563-3561
            </a>{" "}
            or try again.
          </p>
        </div>
        <div className="flex flex-col sm:flex-row gap-2.5 justify-center items-center">
          <Button
            variant="outline"
            size="sm"
            onClick={() => router.push("/cart")}
            className="w-full sm:w-auto h-10 rounded-lg border border-gray-300 px-4 text-sm font-medium text-gray-700 enabled:hover:bg-gray-50 enabled:hover:text-gray-900"
          >
            Return to Cart
          </Button>
          <Button
            size="sm"
            onClick={() => router.push("/")}
            className="w-full sm:w-auto h-10 rounded-lg px-4 text-sm font-semibold bg-green-600 enabled:hover:bg-green-700 text-white"
          >
            Return to Home
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="text-center py-12">
      <h2 className="text-3xl font-bold text-gray-900 mb-4">
        Registration Complete!
      </h2>
      <p className="text-lg text-gray-600 mb-8">
        You will receive a confirmation email shortly with all the details.
      </p>
      <div className="bg-green-50 border border-green-200 rounded-lg p-6 max-w-md mx-auto mb-8">
        <h3 className="font-semibold text-green-800 mb-2">
          What happens next?
        </h3>
        <p className="text-green-700 text-sm">
          You will receive a confirmation email with all the details about your
          program registrations. We look forward to seeing you soon!
        </p>
      </div>
      <Button
        size="sm"
        onClick={() => router.push("/")}
        className="h-10 rounded-lg px-5 text-sm font-semibold bg-green-600 enabled:hover:bg-green-700 text-white"
      >
        Return to Home
      </Button>
    </div>
  );
}

// Main checkout content
export function CheckoutClient() {
  const router = useRouter();
  const searchParams = useSearchParams();

  // State
  const [currentStep, setCurrentStep] = useState(0);
  const [currentFormIndex, setCurrentFormIndex] = useState(0);
  const [formDataList, setFormDataList] = useState<CartItemFormData[]>([]);
  const [isProcessingCheckout, setIsProcessingCheckout] = useState(false);
  const [isStep2Processing, setIsStep2Processing] = useState(false);
  const [completedFreeCheckoutId, setCompletedFreeCheckoutId] = useState<
    string | null
  >(null);
  const [isValidatingStep, setIsValidatingStep] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string>("");
  const [checkoutItemErrors, setCheckoutItemErrors] = useState<string[]>([]);
  const [showReturnToCartLink, setShowReturnToCartLink] = useState(false);

  // Payment states
  // step2CheckoutId is paired strictly with clientSecret for the mounted Step 2
  // <Elements>/<EmbeddedPaymentForm> and is never mutated by cross-tab storage events.
  // lastPendingCheckoutIdRef tracks the latest pending checkout ID across tabs solely
  // to pass as previousCheckoutId when initializing a new PaymentIntent.
  const [clientSecret, setClientSecret] = useState<string>("");
  const [step2CheckoutId, setStep2CheckoutId] = useState<string>("");
  const lastPendingCheckoutIdRef = useRef<string>("");
  useEffect(() => {
    try {
      const stored = localStorage.getItem("pending_checkout_id") || "";
      if (stored && !lastPendingCheckoutIdRef.current) {
        lastPendingCheckoutIdRef.current = stored;
      }
    } catch {
      // Ignore storage errors
    }
    const handleStorage = (event: StorageEvent) => {
      if (event.key === "pending_checkout_id") {
        lastPendingCheckoutIdRef.current = event.newValue || "";
      } else if (event.key === null) {
        lastPendingCheckoutIdRef.current = "";
      }
    };
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, []);
  const [paymentTotal, setPaymentTotal] = useState<number>(0);
  const [serverTaxAmount, setServerTaxAmount] = useState<number | null>(null);
  const [serverTaxInclusive, setServerTaxInclusive] = useState<boolean>(false);
  const [serverChargeAmount, setServerChargeAmount] = useState<number | null>(
    null,
  );
  const [serverPromoDiscount, setServerPromoDiscount] = useState<number | null>(
    null,
  );
  const [serverGiftCardAllocations, setServerGiftCardAllocations] = useState<
    Array<{ id: string; code: string; amount: number }> | null
  >(null);

  const {
    items,
    total,
    taxAmount,
    taxInclusive,
    discountAmount,
    finalTotal,
    isLoading,
    appliedPromo,
    appliedGiftCards,
    giftCardAllocations,
    promoDiscountAmount,
    refreshCart,
    syncDiscounts,
    syncDiscountValues,
    cartPricingUpdatedNotice,
    clearCartPricingUpdatedNotice,
  } = useCart();

  const itemsRef = useRef(items);
  itemsRef.current = items;
  const appliedPromoRef = useRef(appliedPromo);
  appliedPromoRef.current = appliedPromo;
  const appliedGiftCardsRef = useRef(appliedGiftCards);
  appliedGiftCardsRef.current = appliedGiftCards;

  const displayedTax = serverTaxAmount ?? taxAmount;
  const displayedTaxInclusive =
    serverTaxAmount !== null ? serverTaxInclusive : taxInclusive;
  const displayedTotal = serverChargeAmount ?? finalTotal;
  const displayedPromoDiscount = serverPromoDiscount ?? promoDiscountAmount;
  const isFreeOrder = displayedTotal < 0.5;
  const displayedGiftCardAllocations = useMemo(() => {
    if (serverGiftCardAllocations !== null) {
      return serverGiftCardAllocations.map((entry) => {
        const matched = appliedGiftCards.find(
          (c) => c.discountId === entry.id || c.code === entry.code,
        );
        return {
          card: matched ?? {
            type: "gift_card" as const,
            discountId: entry.id,
            code: entry.code,
            discountType: "fixed_amount",
            discountValue: entry.amount,
          },
          amount: entry.amount,
        };
      });
    }
    if (serverTaxAmount === null) return giftCardAllocations;
    const round = (n: number) => Math.round(n * 100) / 100;
    const taxable = Math.max(0, round(total - displayedPromoDiscount));
    const grossWithTax = serverTaxInclusive
      ? taxable
      : round(taxable + serverTaxAmount);
    let remaining = grossWithTax;
    return appliedGiftCards.map((card) => {
      const amount =
        remaining > 0 ? round(Math.min(remaining, card.discountValue)) : 0;
      remaining = Math.max(0, round(remaining - amount));
      return { card, amount };
    });
  }, [
    serverGiftCardAllocations,
    serverTaxAmount,
    serverTaxInclusive,
    giftCardAllocations,
    total,
    displayedPromoDiscount,
    appliedGiftCards,
  ]);

  // Check for success redirect
  const isSuccess = searchParams.get("success") === "true";

  // Reset processing lock when navigating to the success view (Next.js reuses mounted instance)
  useEffect(() => {
    if (isSuccess) {
      isProceedingToPaymentRef.current = false;
      setIsProcessingCheckout(false);
    }
  }, [isSuccess]);

  // Always refresh cart from DB on /checkout mount (covers direct navigation from CartPopup)
  useEffect(() => {
    if (!isSuccess) {
      void refreshCart();
    }
  }, [isSuccess, refreshCart]);

  // Scroll to top when step changes or checkoutError appears
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, [currentStep, currentFormIndex]);

  useEffect(() => {
    if (checkoutError) {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }, [checkoutError]);

  const currentOrderSnapshotKey = useMemo(
    () =>
      JSON.stringify({
        promo: appliedPromo
          ? `${appliedPromo.discountId}:${appliedPromo.discountType}:${appliedPromo.discountValue}`
          : null,
        giftCards: appliedGiftCards.map(
          (g) => `${g.discountId}:${g.discountValue}`,
        ),
        items: items.map(
          (i) => `${i.id}:${i.quantity}:${cartItemLineTotal(i).toFixed(2)}`,
        ),
      }),
    [appliedPromo, appliedGiftCards, items],
  );
  const step2OrderSnapshotKeyRef = useRef<string | null>(null);
  const step2ConflictLockedRef = useRef<boolean>(false);
  const [isStep2ConflictLocked, setIsStep2ConflictLocked] = useState(false);

  // Surface the red order-review banner on any checkout step whenever live cart sync
  // detects a program price update or discount/gift-card balance change, without
  // clobbering an active blocking availability error and its Return-to-Cart link.
  useEffect(() => {
    if (
      !cartPricingUpdatedNotice ||
      isSuccess ||
      isStep2ConflictLocked ||
      step2ConflictLockedRef.current
    ) {
      return;
    }
    if (showReturnToCartLink || checkoutItemErrors.length > 0) {
      clearCartPricingUpdatedNotice();
      return;
    }
    setCheckoutItemErrors([]);
    setShowReturnToCartLink(false);
    setCheckoutError(
      "Your cart pricing or applied discounts were updated. Please review your order before proceeding to payment.",
    );
    clearCartPricingUpdatedNotice();
  }, [
    cartPricingUpdatedNotice,
    isSuccess,
    isStep2ConflictLocked,
    currentStep,
    showReturnToCartLink,
    checkoutItemErrors.length,
    clearCartPricingUpdatedNotice,
  ]);

  // Reset server-cached Step 2 totals whenever cart/discounts change on Step 0/1,
  // and if cart items or discounts change from another tab or CartPopup while already
  // on Step 2 (and not displaying an active pre-charge conflict modal), return to
  // Step 0 with a clear notice so the PaymentIntent / totals recalculate cleanly.
  useEffect(() => {
    if (currentStep < 2) {
      setClientSecret("");
      setServerTaxAmount(null);
      setServerTaxInclusive(false);
      setServerChargeAmount(null);
      setServerPromoDiscount(null);
      setServerGiftCardAllocations(null);
      step2OrderSnapshotKeyRef.current = null;
      step2ConflictLockedRef.current = false;
      setIsStep2ConflictLocked(false);
      return;
    }

    if (step2ConflictLockedRef.current) {
      return;
    }

    if (step2OrderSnapshotKeyRef.current === null) {
      step2OrderSnapshotKeyRef.current = currentOrderSnapshotKey;
      return;
    }

    if (currentOrderSnapshotKey !== step2OrderSnapshotKeyRef.current) {
      step2OrderSnapshotKeyRef.current = null;
      setClientSecret("");
      setServerTaxAmount(null);
      setServerTaxInclusive(false);
      setServerChargeAmount(null);
      setServerPromoDiscount(null);
      setServerGiftCardAllocations(null);
      setCheckoutItemErrors([]);
      setShowReturnToCartLink(false);
      setCheckoutError(
        "Your cart pricing or applied discounts were updated. Please review your order before proceeding to payment.",
      );
      setCurrentStep(0);
    }
  }, [currentOrderSnapshotKey, currentStep, isStep2ConflictLocked]);

  // Validate cart availability once on initial /checkout mount (never wipe active Step 1/2 conflict UI on refreshCart)
  const hasValidatedOnMountRef = useRef(false);
  useEffect(() => {
    if (hasValidatedOnMountRef.current || isLoading || isSuccess || items.length === 0) {
      return;
    }
    hasValidatedOnMountRef.current = true;
    const validate = async () => {
      try {
        let pendingCheckoutId: string | null = null;
        try {
          pendingCheckoutId = localStorage.getItem("pending_checkout_id");
        } catch {
          // Ignore storage errors
        }
        const result = await validateCartAvailability(
          items,
          pendingCheckoutId || undefined,
        );
        if (result.priceUpdates && result.priceUpdates.length > 0) {
          await refreshCart({ force: true });
          setCheckoutItemErrors([]);
          setShowReturnToCartLink(false);
          setCheckoutError(
            "Your cart pricing or applied discounts were updated. Please review your order before proceeding to payment.",
          );
        }
        if (!result.valid) {
          router.push("/cart?validate=true");
        }
      } catch (error) {
        console.error("Validation error:", error);
      }
    };
    validate();
  }, [items, isLoading, isSuccess, router, refreshCart]);

  // Sync formDataList cleanly with cart items (handles initial load, additions, removals, and quantity changes)
  useEffect(() => {
    if (items.length === 0) {
      setFormDataList((prev) => (prev.length === 0 ? prev : []));
      setCurrentFormIndex(0);
      return;
    }

    let savedDataJson: string | null = null;
    try {
      savedDataJson = localStorage.getItem("checkout_form_data");
    } catch {
      // Ignore storage errors
    }
    let savedData: Record<string, unknown> = {};
    if (savedDataJson) {
      try {
        savedData = JSON.parse(savedDataJson);
      } catch (e) {
        console.error("Failed to parse saved form data", e);
      }
    }

    setFormDataList((prev) => {
      const prevByKey = new Map(prev.map((entry) => [entry.storageKey, entry]));
      const next: CartItemFormData[] = [];

      items.forEach((item) => {
        for (let i = 0; i < item.quantity; i++) {
          const key = `${item.id}_${i}`;
          const existing = prevByKey.get(key);
          if (item.registrationType === "junior") {
            const existingJunior =
              existing?.registrationType === "junior" ? existing.formData : null;
            next.push({
              cartItemId: item.id,
              programId: item.programId,
              programSessionId: item.programSessionId || undefined,
              registrationType: "junior",
              formData:
                existingJunior ??
                (isCompleteJuniorForm(savedData[key]) ? savedData[key] : null),
              storageKey: key,
            });
          } else {
            const existingAdult =
              existing?.registrationType === "adult" ? existing.formData : null;
            next.push({
              cartItemId: item.id,
              programId: item.programId,
              programSessionId: item.programSessionId || undefined,
              registrationType: "adult",
              formData:
                existingAdult ??
                (isCompleteAdultForm(savedData[key]) ? savedData[key] : null),
              storageKey: key,
            });
          }
        }
      });

      const unchanged =
        prev.length === next.length &&
        prev.every(
          (p, idx) =>
            p.storageKey === next[idx].storageKey &&
            p.programSessionId === next[idx].programSessionId &&
            p.registrationType === next[idx].registrationType &&
            p.formData === next[idx].formData,
        );

      return unchanged ? prev : next;
    });

    const totalForms = items.reduce((sum, item) => sum + item.quantity, 0);
    setCurrentFormIndex((prevIdx) =>
      totalForms > 0 && prevIdx >= totalForms ? totalForms - 1 : prevIdx,
    );
  }, [items]);

  // Save to localStorage whenever formDataList updates
  useEffect(() => {
    if (formDataList.length > 0) {
      let existingDataString: string | null = null;
      try {
        existingDataString = localStorage.getItem("checkout_form_data");
      } catch {
        // Ignore storage errors
      }
      let dataToSave: Record<string, unknown> = {};
      if (existingDataString) {
        try {
          dataToSave = JSON.parse(existingDataString);
        } catch (e) {
          console.error("Failed to parse existing form data", e);
        }
      }

      const counts: Record<string, number> = {};

      formDataList.forEach((item) => {
        const idx = counts[item.cartItemId] || 0;
        counts[item.cartItemId] = idx + 1;

        if (item.formData) {
          dataToSave[`${item.cartItemId}_${idx}`] = item.formData;
        }
      });

      try {
        localStorage.setItem("checkout_form_data", JSON.stringify(dataToSave));
      } catch {
        // Ignore storage errors
      }
    }
  }, [formDataList]);

  // Steps definition
  const steps = [
    { id: "cart", label: "Review Cart", icon: <ShoppingCart size={18} /> },
    { id: "forms", label: "Registration", icon: <User size={18} /> },
    { id: "payment", label: "Payment", icon: <CreditCard size={18} /> },
  ];

  // Handle form submission for each item
  const handleFormSubmit = (index: number, data: SavedCheckoutFormData) => {
    const newFormDataList = [...formDataList];
    const target = newFormDataList[index];
    if (!target) return;
    if (target.registrationType === "junior") {
      newFormDataList[index] = {
        ...target,
        formData: data as JuniorSubmittedFormData,
      };
    } else {
      newFormDataList[index] = {
        ...target,
        formData: data as AdultFormData,
      };
    }
    setFormDataList(newFormDataList);

    const firstIncompleteIndex = newFormDataList.findIndex(
      (f) => f.formData === null,
    );
    if (index < newFormDataList.length - 1) {
      setCurrentFormIndex(index + 1);
    } else if (firstIncompleteIndex !== -1) {
      setCurrentFormIndex(firstIncompleteIndex);
    } else {
      handleProceedToPayment(newFormDataList);
    }
  };

  const getPrimaryFormData = (
    currentIndex: number,
  ):
    | { sourceType: "adult"; data: AdultFormData }
    | { sourceType: "junior"; data: JuniorSubmittedFormData }
    | null => {
    const currentItem = formDataList[currentIndex];
    if (!currentItem) return null;

    // 1. Prefer the most recent completed form of the same registrationType
    //    (Junior -> Junior copies parent + child; Adult -> Adult copies adult)
    for (let i = currentIndex - 1; i >= 0; i--) {
      const f = formDataList[i];
      if (f.registrationType === currentItem.registrationType && f.formData) {
        return f.registrationType === "junior"
          ? { sourceType: "junior", data: f.formData }
          : { sourceType: "adult", data: f.formData };
      }
    }

    // 2. Otherwise fall back to the most recent completed form of the other type
    //    (Adult -> Junior copies into Parent/Guardian; Junior -> Adult copies Parent/Guardian)
    for (let i = currentIndex - 1; i >= 0; i--) {
      const f = formDataList[i];
      if (f.formData) {
        return f.registrationType === "junior"
          ? { sourceType: "junior", data: f.formData }
          : { sourceType: "adult", data: f.formData };
      }
    }

    return null;
  };

  const isValidatingStepRef = useRef(false);
  const isProceedingToPaymentRef = useRef(false);

  const handleContinueToRegistration = async () => {
    if (isValidatingStepRef.current) return;
    isValidatingStepRef.current = true;
    setIsValidatingStep(true);
    setCheckoutError("");
    setCheckoutItemErrors([]);
    setShowReturnToCartLink(false);

    const prevItemsSignature = itemsRef.current
      .map((i) => `${i.id}:${i.quantity}:${cartItemLineTotal(i).toFixed(2)}`)
      .join("|");
    const prevDiscountsSignature = JSON.stringify({
      promo: appliedPromoRef.current
        ? `${appliedPromoRef.current.discountId}:${appliedPromoRef.current.discountType}:${appliedPromoRef.current.discountValue}`
        : null,
      giftCards: appliedGiftCardsRef.current.map(
        (g) => `${g.discountId}:${g.discountValue}`,
      ),
    });

    try {
      // Refresh sequentially before validateCartAvailability so cross-tab item,
      // quantity, price, or discount changes settle first with no overlapping
      // reconcileCartPricing passes.
      const refreshResult = await refreshCart({ force: true });
      if (refreshResult.itemsSignature === undefined) {
        setCheckoutError(
          "Unable to verify current availability. Please try again.",
        );
        return;
      }
      if (itemsRef.current.length === 0) {
        return;
      }
      const nextDiscountsSignature = JSON.stringify({
        promo: appliedPromoRef.current
          ? `${appliedPromoRef.current.discountId}:${appliedPromoRef.current.discountType}:${appliedPromoRef.current.discountValue}`
          : null,
        giftCards: appliedGiftCardsRef.current.map(
          (g) => `${g.discountId}:${g.discountValue}`,
        ),
      });
      const cartChangedInAnotherTab =
        refreshResult.itemsSignature !== prevItemsSignature;
      const discountsChanged =
        refreshResult.discountsChanged ||
        nextDiscountsSignature !== prevDiscountsSignature;
      if (
        refreshResult.hadPriceUpdates ||
        discountsChanged ||
        cartChangedInAnotherTab
      ) {
        clearCartPricingUpdatedNotice();
        setCheckoutItemErrors([]);
        setShowReturnToCartLink(false);
        setCheckoutError(
          "Your cart pricing or applied discounts were updated. Please review your order before proceeding to payment.",
        );
        return;
      }

      const validation = await validateCartAvailability(itemsRef.current);
      const hadValidationPriceUpdates = Boolean(
        validation.priceUpdates && validation.priceUpdates.length > 0,
      );
      if (hadValidationPriceUpdates) {
        await refreshCart({ skipDiscountSync: true, force: true });
      }
      if (!validation.valid) {
        const detailedErrors =
          validation.itemErrors?.map((e) => e.message) ??
          (validation.errors ? Object.values(validation.errors) : []);
        setCheckoutItemErrors(detailedErrors);
        setCheckoutError(
          detailedErrors.length === 1
            ? detailedErrors[0]
            : validation.error ||
                "One or more items in your cart are no longer available.",
        );
        setShowReturnToCartLink(true);
        return;
      }
      const postValidationDiscountsSignature = JSON.stringify({
        promo: appliedPromoRef.current
          ? `${appliedPromoRef.current.discountId}:${appliedPromoRef.current.discountType}:${appliedPromoRef.current.discountValue}`
          : null,
        giftCards: appliedGiftCardsRef.current.map(
          (g) => `${g.discountId}:${g.discountValue}`,
        ),
      });
      const postValidationItemsSignature = itemsRef.current
        .map((i) => `${i.id}:${i.quantity}:${cartItemLineTotal(i).toFixed(2)}`)
        .join("|");
      if (
        hadValidationPriceUpdates ||
        postValidationItemsSignature !== prevItemsSignature ||
        postValidationDiscountsSignature !== prevDiscountsSignature
      ) {
        clearCartPricingUpdatedNotice();
        setCheckoutItemErrors([]);
        setShowReturnToCartLink(false);
        setCheckoutError(
          "Your cart pricing or applied discounts were updated. Please review your order before proceeding to payment.",
        );
        return;
      }
      setCurrentStep(1);
    } catch (error) {
      console.error("Step validation error:", error);
      setCheckoutError(
        "Unable to verify current availability. Please try again.",
      );
    } finally {
      isValidatingStepRef.current = false;
      setIsValidatingStep(false);
    }
  };

  const handleProceedToPayment = async (allFormData: CartItemFormData[]) => {
    if (isProceedingToPaymentRef.current || isProcessingCheckout) return;
    isProceedingToPaymentRef.current = true;
    setIsProcessingCheckout(true);
    setCheckoutError("");
    setCheckoutItemErrors([]);
    setShowReturnToCartLink(false);

    const submittedPromoId = appliedPromo?.discountId ?? null;
    const submittedGiftCardIds = appliedGiftCards
      .map((g) => g.discountId)
      .join(",");
    const submittedItemsSignature = items
      .map((i) => `${i.id}:${i.quantity}:${cartItemLineTotal(i).toFixed(2)}`)
      .join("|");

    try {
      const result = await createCheckoutPaymentIntent({
        items: allFormData.map((item) => ({
          cartItemId: item.cartItemId,
          programId: item.programId,
          programSessionId: item.programSessionId,
          registrationType: item.registrationType,
          formData: item.formData!,
        })),
        totalAmount: total,
        promoCode: appliedPromo?.code,
        promoCodeId: appliedPromo?.discountId,
        giftCards:
          appliedGiftCards.length > 0
            ? appliedGiftCards.map((g) => ({
                code: g.code,
                id: g.discountId,
              }))
            : undefined,
        giftCardCode: appliedGiftCards[0]?.code,
        giftCardId: appliedGiftCards[0]?.discountId,
        discountAmount: discountAmount > 0 ? discountAmount : undefined,
        expectedPromoDiscount: promoDiscountAmount,
        expectedGiftCardBalances: appliedGiftCards.map((g) => ({
          id: g.discountId,
          balance: g.discountValue,
        })),
        previousCheckoutId:
          (() => {
            try {
              const stored = localStorage.getItem("pending_checkout_id");
              if (stored) return stored;
            } catch {
              // Ignore storage errors
            }
            return lastPendingCheckoutIdRef.current || undefined;
          })(),
      });

      if (result.success && result.skipPayment) {
        // Gift card or 100% promo fully covers the order — no Stripe needed
        const freeId = result.checkoutId || "1";
        lastPendingCheckoutIdRef.current = "";
        setCompletedFreeCheckoutId(freeId);
        try {
          localStorage.removeItem("checkout_form_data");
          localStorage.removeItem("checkout_form_drafts");
          localStorage.removeItem("pending_checkout_id");
          sessionStorage.removeItem("pending_order_badge_count");
          sessionStorage.setItem("free_checkout_completed", freeId);
        } catch {
          // Ignore storage errors (e.g., strict private browsing / full storage)
        }
        router.push("/checkout?success=true&free=true");
        return;
      }

      if (result.success && result.clientSecret) {
        // Persist checkoutId immediately so even if post-PI drift aborts entering
        // Step 2, the next retry passes previousCheckoutId and cancels this PI.
        if (result.checkoutId) {
          lastPendingCheckoutIdRef.current = result.checkoutId;
          try {
            localStorage.setItem("pending_checkout_id", result.checkoutId);
          } catch {
            // Ignore storage errors
          }
        }

        // Refresh reconciled program prices BEFORE setting clientSecret / Step 2 state,
        // so the currentStep < 2 reset effect cannot wipe clientSecret or server totals
        // if a cart/focus refresh lands mid-await.
        // Skip discount sync here because createCheckoutPaymentIntent already returned live
        // validatedPromo / validatedGiftCards, which we apply below via syncDiscountValues.
        const refreshResult = await refreshCart({
          skipDiscountSync: true,
          force: true,
        });

        // Guard against cross-tab cart item/price or promo/gift-card changes while
        // createCheckoutPaymentIntent was in flight (prevents showing mismatched Order Summary vs PI total).
        const currentPromoId = appliedPromoRef.current?.discountId ?? null;
        const currentGiftCardIds = appliedGiftCardsRef.current
          .map((g) => g.discountId)
          .join(",");
        const itemsDrifted =
          refreshResult.hadPriceUpdates ||
          refreshResult.itemsSignature !== submittedItemsSignature;
        if (
          itemsDrifted ||
          currentPromoId !== submittedPromoId ||
          currentGiftCardIds !== submittedGiftCardIds
        ) {
          resetPaymentPreviewState();
          clearCartPricingUpdatedNotice();
          setCheckoutError(
            itemsDrifted
              ? "Your cart pricing or items were updated. Please review your order before proceeding to payment."
              : "Your applied discounts were updated in another tab. Please review your order before proceeding to payment.",
          );
          setCurrentStep(0);
          isProceedingToPaymentRef.current = false;
          setIsProcessingCheckout(false);
          return;
        }

        setClientSecret(result.clientSecret);
        setStep2CheckoutId(result.checkoutId || "");
        const authoritativeTotal =
          typeof result.chargeAmount === "number"
            ? result.chargeAmount
            : finalTotal;
        setPaymentTotal(authoritativeTotal);
        if (typeof result.taxAmount === "number") {
          setServerTaxAmount(result.taxAmount);
        }
        setServerTaxInclusive(Boolean(result.taxInclusive));
        setServerChargeAmount(authoritativeTotal);

        const nextPromoDiscount =
          typeof result.validatedPromoDiscount === "number"
            ? result.validatedPromoDiscount
            : null;
        setServerPromoDiscount(nextPromoDiscount);

        const nextGiftCards = Array.isArray(result.validatedGiftCards)
          ? result.validatedGiftCards
          : null;
        setServerGiftCardAllocations(
          nextGiftCards
            ? nextGiftCards.map(({ id, code, amount }) => ({ id, code, amount }))
            : null,
        );

        if (result.validatedPromo || (nextGiftCards && nextGiftCards.length > 0)) {
          syncDiscountValues({
            promo: result.validatedPromo
              ? {
                  id: result.validatedPromo.id,
                  code: result.validatedPromo.code,
                  discountType: result.validatedPromo.discountType,
                  discountValue: result.validatedPromo.discountValue,
                }
              : undefined,
            giftCards: nextGiftCards
              ? nextGiftCards.map(({ id, liveBalance }) => ({ id, liveBalance }))
              : undefined,
          });
        }

        step2OrderSnapshotKeyRef.current = null;
        step2ConflictLockedRef.current = false;
        setIsStep2ConflictLocked(false);
        setCurrentStep(2); // Move to Payment Step in the same batch as server state
        isProceedingToPaymentRef.current = false;
        setIsProcessingCheckout(false);
      } else {
        const detailed = Array.isArray(result.itemErrors)
          ? result.itemErrors
          : [];
        const errMsg = result.error || "Failed to initialize payment";
        const isDiscountFailure = /gift card|promo code/i.test(errMsg);
        const isAvailabilityIssue = Boolean(
          result.availabilityError || detailed.length > 0,
        );
        setCheckoutItemErrors(detailed);
        setShowReturnToCartLink(isAvailabilityIssue);
        const { discountsChanged } = await refreshCart({ force: true });
        if (isAvailabilityIssue) {
          clearCartPricingUpdatedNotice();
        }
        setCheckoutError(
          isDiscountFailure && discountsChanged
            ? "Please review the updated order total before continuing to payment."
            : errMsg,
        );
        isProceedingToPaymentRef.current = false;
        setIsProcessingCheckout(false);
      }
    } catch (error) {
      console.error("Checkout error:", error);
      setCheckoutError("An unexpected error occurred. Please try again.");
      isProceedingToPaymentRef.current = false;
      setIsProcessingCheckout(false);
    }
  };

  if (isLoading && !isSuccess) {
    return <div className="min-h-screen bg-gray-100" />;
  }

  if (isSuccess) {
    return (
      <div className="min-h-screen bg-gray-100 py-8 px-4">
        <div className="container mx-auto max-w-2xl">
          <Card className="p-6 sm:p-8 bg-white shadow-lg">
            <CheckoutSuccess freeCheckoutId={completedFreeCheckoutId} />
          </Card>
        </div>
      </div>
    );
  }

  if (items.length === 0) {
    // Initial empty carts are redirected by the server component. If the cart empties
    // while this page is open (e.g. the order was completed in another tab), explain
    // what happened instead of rendering a blank page.
    if (isLoading) return null;
    return (
      <div className="min-h-screen bg-gray-100 py-8 px-4">
        <div className="container mx-auto max-w-2xl">
          <Card className="p-8 bg-white shadow-lg text-center space-y-4">
            <h1 className="text-2xl font-bold text-gray-900">
              Your cart is empty
            </h1>
            <p className="text-gray-600">
              If you just completed this order in another tab or window, check
              your email for your confirmation. Otherwise, return to your cart to
              add programs.
            </p>
            <Link
              href="/cart"
              className="inline-flex items-center justify-center rounded-lg bg-orange-500 hover:bg-orange-600 text-white px-5 h-11 text-sm font-semibold transition-colors"
            >
              Return to Cart
            </Link>
          </Card>
        </div>
      </div>
    );
  }

  const resetPaymentPreviewState = () => {
    step2ConflictLockedRef.current = false;
    step2OrderSnapshotKeyRef.current = null;
    setClientSecret("");
    setStep2CheckoutId("");
    setServerTaxAmount(null);
    setServerTaxInclusive(false);
    setServerChargeAmount(null);
    setServerPromoDiscount(null);
    setServerGiftCardAllocations(null);
  };

  const handleHeaderBack = () => {
    if (isProcessingCheckout || isValidatingStep || isStep2Processing) return;
    if (currentStep === 2) {
      resetPaymentPreviewState();
      setCurrentStep(1);
    } else if (currentStep === 1) {
      if (currentFormIndex > 0) {
        setCurrentFormIndex(currentFormIndex - 1);
      } else {
        setCurrentStep(0);
      }
    } else {
      router.push("/cart");
    }
  };

  const handleStepClick = (targetStep: number) => {
    if (
      isProcessingCheckout ||
      isValidatingStep ||
      isStep2Processing ||
      targetStep >= currentStep
    ) {
      return;
    }
    if (currentStep === 2) {
      resetPaymentPreviewState();
    }
    setCurrentStep(targetStep);
  };

  const headerBackAriaLabel =
    currentStep === 2
      ? "Back to Registration"
      : currentStep === 1
        ? currentFormIndex > 0
          ? "Back to previous registration"
          : "Back to Review Cart"
        : "Back to Cart";

  return (
    <div className="min-h-screen bg-gray-100 py-4 md:py-8 px-0">
      <div className="w-[94%] sm:w-[92%] max-w-4xl mx-auto">
        <div className="relative flex items-center justify-center mb-6 md:mb-8">
          <button
            type="button"
            onClick={handleHeaderBack}
            disabled={isProcessingCheckout || isValidatingStep || isStep2Processing}
            aria-label={headerBackAriaLabel}
            className="absolute left-0 inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 sm:px-3 text-sm font-medium text-gray-800 hover:text-black hover:bg-gray-200/70 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <ArrowLeft className="h-5 w-5 sm:h-4 sm:w-4 shrink-0" />
            <span className="hidden sm:inline">Back</span>
          </button>
          <h1 className="text-2xl md:text-3xl font-bold text-gray-900">
            Checkout
          </h1>
        </div>

        <div className="flex items-center justify-center mb-8">
          {steps.map((step, index) => {
            const isCompleted = index < currentStep;
            const isCurrent = index === currentStep;
            const stepContent = (
              <>
                <div
                  className={`w-8 h-8 md:w-10 md:h-10 rounded-full flex items-center justify-center transition-colors ${
                    isCompleted
                      ? "bg-green-600 text-white group-hover:bg-green-700"
                      : isCurrent
                        ? "bg-green-600 text-white"
                        : "bg-gray-200 text-gray-500"
                  }`}
                >
                  {isCompleted ? <CheckCircle2 size={20} /> : step.icon}
                </div>
                <span
                  className={`text-[10px] md:text-xs mt-1.5 md:mt-2 transition-colors ${
                    isCompleted
                      ? "text-gray-800 font-medium group-hover:text-gray-950"
                      : isCurrent
                        ? "text-gray-800 font-medium"
                        : "text-gray-400"
                  }`}
                >
                  {step.label}
                </span>
              </>
            );

            return (
              <React.Fragment key={step.id}>
                {isCompleted ? (
                  <button
                    type="button"
                    onClick={() => handleStepClick(index)}
                    disabled={isProcessingCheckout || isValidatingStep || isStep2Processing}
                    aria-label={`Go back to ${step.label}`}
                    className="group flex flex-col items-center cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {stepContent}
                  </button>
                ) : (
                  <div className="flex flex-col items-center">
                    {stepContent}
                  </div>
                )}
                {index < steps.length - 1 && (
                  <div
                    className={`w-10 md:w-16 h-0.5 mx-1 md:mx-2 ${
                      isCompleted ? "bg-green-600" : "bg-gray-200"
                    }`}
                  />
                )}
              </React.Fragment>
            );
          })}
        </div>

        {checkoutError && (
          <div className="mb-6 p-4 bg-red-50 border border-red-200 text-red-800 rounded-md space-y-2">
            <p className="font-medium text-sm">
              {checkoutItemErrors.length > 1
                ? "The following items in your cart are no longer available:"
                : checkoutError}
            </p>
            {checkoutItemErrors.length > 1 && (
              <ul className="list-disc pl-5 text-sm space-y-1">
                {checkoutItemErrors.map((errMsg, idx) => (
                  <li key={idx}>{errMsg}</li>
                ))}
              </ul>
            )}
            {showReturnToCartLink && (
              <div className="pt-1">
                <Link
                  href="/cart?validate=true"
                  className="inline-flex items-center text-sm font-semibold text-red-900 underline underline-offset-2 hover:text-red-700"
                >
                  Return to Cart to fix issues →
                </Link>
              </div>
            )}
          </div>
        )}

        <div className="grid lg:grid-cols-3 gap-4 md:gap-8">
          <div className="lg:col-span-2">
            <Card className="p-3 sm:p-4 md:p-8 bg-white shadow-lg">
              <AnimatePresence mode="wait">
                {currentStep === 0 && (
                  <motion.div
                    key="cart-review"
                    initial={{ opacity: 0, x: 20 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -20 }}
                  >
                    <div className="flex items-center justify-between gap-2 mb-5">
                      <h2 className="text-lg sm:text-xl font-bold text-gray-900">
                        Review Your Cart
                      </h2>
                      <button
                        type="button"
                        onClick={() => router.push("/cart")}
                        disabled={isValidatingStep || isProcessingCheckout}
                        className="text-xs sm:text-sm font-medium text-gray-500 underline underline-offset-2 enabled:hover:text-gray-800 transition-colors cursor-pointer shrink-0 disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        Edit Cart
                      </button>
                    </div>

                    <div className="space-y-4 mb-6">
                      {items.map((item) => {
                        const programImage = resolveProgramImage(
                          item.program?.imageUrl,
                          item.programId,
                        );
                        const isContainImage = shouldContainProgramImage(
                          item.program?.imageUrl,
                          item.programId,
                        );

                        return (
                          <div
                            key={item.id}
                            className="flex flex-col sm:flex-row items-start sm:items-center gap-3 sm:gap-4 p-3 sm:p-4 bg-gray-50 rounded-lg"
                          >
                            <div
                              className={`w-12 h-12 rounded-lg overflow-hidden shrink-0 relative ${
                                isContainImage
                                  ? "bg-white border border-gray-100"
                                  : "bg-gray-100"
                              }`}
                            >
                              {programImage ? (
                                <Image
                                  src={programImage}
                                  alt={item.program?.name || "Program"}
                                  fill
                                  quality={95}
                                  unoptimized={
                                    typeof programImage === "string"
                                      ? programImage.toLowerCase().endsWith(".gif")
                                      : programImage.src.toLowerCase().endsWith(".gif")
                                  }
                                  className={
                                    isContainImage
                                      ? "object-contain p-0.5"
                                      : "object-cover"
                                  }
                                  sizes="640px"
                                  priority
                                />
                              ) : (
                                <div className="absolute inset-0 bg-gradient-to-br from-green-600 to-green-800 flex items-center justify-center">
                                  <span className="text-white font-bold text-sm">
                                    {item.registrationType === "junior"
                                      ? "J"
                                      : "A"}
                                  </span>
                                </div>
                              )}
                            </div>
                            <div className="flex-1">
                              <p className="font-semibold text-gray-800">
                                {item.program?.name}
                              </p>
                              <p className="text-sm text-gray-600">
                                {item.registrationType === "junior"
                                  ? "Junior Program"
                                  : "Adult Program"}
                                {item.quantity > 1 && ` × ${item.quantity}`}
                              </p>
                            </div>
                            <p className="font-bold text-green-700">
                              ${formatPrice(cartItemLineTotal(item))}
                            </p>
                          </div>
                        );
                      })}
                    </div>

                    <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-3 pt-1">
                      <Button
                        variant="outline"
                        size="sm"
                        asChild
                        className={`h-9 sm:h-10 rounded-lg shrink-0 px-3.5 sm:px-4 text-sm font-medium border border-gray-300 text-gray-700 hover:bg-gray-50 hover:text-gray-900 enabled:hover:bg-gray-50 enabled:hover:text-gray-900 cursor-pointer ${
                          isValidatingStep || isProcessingCheckout
                            ? "pointer-events-none opacity-50"
                            : ""
                        }`}
                      >
                        <Link
                          href="/cart"
                          aria-disabled={
                            isValidatingStep || isProcessingCheckout
                          }
                          tabIndex={
                            isValidatingStep || isProcessingCheckout
                              ? -1
                              : undefined
                          }
                        >
                          <ArrowLeft className="h-4 w-4 shrink-0" />
                          Back to Cart
                        </Link>
                      </Button>

                      <div className="flex items-center justify-end gap-2.5 sm:gap-3">
                        {/* Check if all forms are complete */}
                        {items.length > 0 &&
                        formDataList.length ===
                          items.reduce((sum, i) => sum + i.quantity, 0) &&
                        formDataList.every((f) => f.formData !== null) ? (
                          <>
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={
                                isValidatingStep || isProcessingCheckout
                              }
                              onClick={handleContinueToRegistration}
                              className="h-9 sm:h-10 rounded-lg shrink-0 px-3.5 sm:px-4 text-sm font-medium border border-gray-300 text-gray-700 enabled:hover:bg-gray-50 enabled:hover:text-gray-900 cursor-pointer"
                            >
                              Edit Forms
                            </Button>
                            <Button
                              size="sm"
                              disabled={
                                isValidatingStep || isProcessingCheckout
                              }
                              onClick={() =>
                                handleProceedToPayment(formDataList)
                              }
                              className={`h-9 sm:h-10 rounded-lg min-w-0 flex-1 sm:flex-initial px-4 sm:px-5 text-sm font-semibold text-white cursor-pointer ${
                                isFreeOrder
                                  ? "bg-green-600 enabled:hover:bg-green-700"
                                  : "bg-orange-500 enabled:hover:bg-orange-600"
                              }`}
                            >
                              {isProcessingCheckout ? (
                                <>
                                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                                  {isFreeOrder
                                    ? "Completing..."
                                    : "Checking..."}
                                </>
                              ) : isFreeOrder ? (
                                "Complete Order"
                              ) : (
                                <>
                                  Pay Now
                                  <ArrowRight className="ml-1.5 h-4 w-4 shrink-0" />
                                </>
                              )}
                            </Button>
                          </>
                        ) : (
                          <Button
                            size="sm"
                            disabled={isValidatingStep}
                            onClick={handleContinueToRegistration}
                            className="h-9 sm:h-10 rounded-lg w-full sm:w-auto px-5 text-sm font-semibold bg-orange-500 enabled:hover:bg-orange-600 text-white cursor-pointer"
                          >
                            {isValidatingStep ? (
                              <>
                                <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                                Checking Availability...
                              </>
                            ) : (
                              <>
                                Continue to Registration
                                <ArrowRight className="ml-1.5 h-4 w-4 shrink-0" />
                              </>
                            )}
                          </Button>
                        )}
                      </div>
                    </div>
                  </motion.div>
                )}

                {currentStep === 1 && formDataList[currentFormIndex] && (
                  <motion.div
                    key={
                      formDataList[currentFormIndex]?.storageKey ||
                      `form-${currentFormIndex}`
                    }
                    initial={{ opacity: 0, x: 20 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -20 }}
                  >
                    <div className="mb-6">
                      <p className="text-sm text-gray-500 mb-2">
                        Registration {currentFormIndex + 1} of{" "}
                        {formDataList.length}
                      </p>
                      <h2 className="text-xl font-bold text-gray-900">
                        {
                          items.find(
                            (i) =>
                              i.id ===
                              formDataList[currentFormIndex]?.cartItemId,
                          )?.program?.name
                        }
                      </h2>
                      <p className="text-gray-600">
                        {formDataList[currentFormIndex]?.registrationType ===
                        "junior"
                          ? "Complete the junior registration form below"
                          : "Complete the registration form below"}
                      </p>
                    </div>

                    {(() => {
                      const activeForm = formDataList[currentFormIndex];
                      if (!activeForm) return null;
                      const programName =
                        items.find((i) => i.id === activeForm.cartItemId)
                          ?.program?.name || "";
                      const handleBack = () => {
                        if (currentFormIndex > 0) {
                          setCurrentFormIndex(currentFormIndex - 1);
                        } else {
                          setCurrentStep(0);
                        }
                      };

                      if (activeForm.registrationType === "junior") {
                        return (
                          <CheckoutJuniorForm
                            programId={activeForm.programId}
                            programName={programName}
                            initialData={activeForm.formData}
                            onSubmit={(data) =>
                              handleFormSubmit(currentFormIndex, data)
                            }
                            onBack={handleBack}
                            isLast={currentFormIndex === formDataList.length - 1}
                            isFreeOrder={isFreeOrder}
                            isProcessing={isProcessingCheckout}
                            primaryFormData={getPrimaryFormData(currentFormIndex)}
                            storageKey={activeForm.storageKey}
                            onGoToCart={() => setCurrentStep(0)}
                          />
                        );
                      }

                      return (
                        <CheckoutAdultForm
                          programId={activeForm.programId}
                          programName={programName}
                          initialData={activeForm.formData}
                          onSubmit={(data) =>
                            handleFormSubmit(currentFormIndex, data)
                          }
                          onBack={handleBack}
                          isLast={currentFormIndex === formDataList.length - 1}
                          isFreeOrder={isFreeOrder}
                          isProcessing={isProcessingCheckout}
                          primaryFormData={getPrimaryFormData(currentFormIndex)}
                          storageKey={activeForm.storageKey}
                          onGoToCart={() => setCurrentStep(0)}
                        />
                      );
                    })()}
                  </motion.div>
                )}

                {currentStep === 2 && (
                  <motion.div
                    key="payment-embedded"
                    initial={{ opacity: 0, x: 20 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -20 }}
                  >
                    <div className="mb-6">
                      <h2 className="text-xl font-bold text-gray-900 mb-2">
                        Review & Pay
                      </h2>
                      <p className="text-gray-600">
                        Enter your payment details below to complete your order.
                      </p>
                    </div>

                    {clientSecret && step2CheckoutId && (
                      <Elements
                        key={clientSecret}
                        stripe={stripePromise}
                        options={{
                          clientSecret,
                          appearance: { theme: "stripe" },
                        }}
                      >
                        <EmbeddedPaymentForm
                          clientSecret={clientSecret}
                          checkoutId={step2CheckoutId}
                          totalAmount={paymentTotal}
                          onBeforeDiscountReset={() => {
                            step2ConflictLockedRef.current = true;
                            setIsStep2ConflictLocked(true);
                            setServerTaxAmount(null);
                            setServerTaxInclusive(false);
                            setServerChargeAmount(null);
                            setServerPromoDiscount(null);
                            setServerGiftCardAllocations(null);
                          }}
                          onStep2LockChange={(locked) => {
                            step2ConflictLockedRef.current = locked;
                            setIsStep2ConflictLocked(locked);
                          }}
                          onProcessingChange={setIsStep2Processing}
                          onBack={() => {
                            step2ConflictLockedRef.current = false;
                            setIsStep2ConflictLocked(false);
                            resetPaymentPreviewState();
                            setCurrentStep(1);
                          }}
                        />
                      </Elements>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </Card>
          </div>

          <div className="lg:col-span-1">
            <Card className="p-4 md:p-6 bg-white lg:sticky top-8">
              <h3 className="text-base md:text-lg font-bold text-gray-800 mb-3 md:mb-4">
                Order Summary
              </h3>
              <div className="space-y-3 mb-4">
                {items.map((item) => (
                  <div key={item.id} className="flex justify-between text-sm">
                    <span className="text-gray-600 truncate pr-2">
                      {item.program?.name}
                      {item.quantity > 1 && ` (×${item.quantity})`}
                    </span>
                    <span className="font-medium text-gray-800 shrink-0">
                      ${formatPrice(cartItemLineTotal(item))}
                    </span>
                  </div>
                ))}
              </div>

              {/* Discount Code Section (locked once PaymentIntent is initialized on Step 2) */}
              {currentStep < 2 && (
                <div className="mb-4">
                  <DiscountSection
                    disabled={isProcessingCheckout || isValidatingStep}
                  />
                </div>
              )}

              {/* Pricing Breakdown */}
              <div className="border-t border-gray-200 pt-4">
                <div className="space-y-2">
                  <div className="flex justify-between text-sm">
                    <span className="text-gray-600">Subtotal</span>
                    <span className="text-gray-800">
                      ${formatPrice(total)}
                    </span>
                  </div>
                  {appliedPromo && displayedPromoDiscount > 0 && (
                    <div className="flex items-start justify-between gap-2 text-sm">
                      <span className="text-green-600 min-w-0 break-words">
                        Promo ({appliedPromo.code})
                        {appliedPromo.discountType === "percentage" &&
                          ` ${appliedPromo.discountValue}%`}
                      </span>
                      <span className="text-green-600 font-medium shrink-0 tabular-nums">
                        -${formatPrice(displayedPromoDiscount)}
                      </span>
                    </div>
                  )}
                  {displayedTax > 0 && (
                    <div className="flex justify-between text-sm">
                      <span className="text-gray-600">
                        {displayedTaxInclusive
                          ? "Sales tax (included)"
                          : "Taxes & Fees"}
                      </span>
                      <span className="text-gray-800">
                        ${formatPrice(displayedTax)}
                      </span>
                    </div>
                  )}
                  {displayedGiftCardAllocations
                    .filter((entry) => entry.amount > 0)
                    .map(({ card, amount }) => (
                      <div
                        key={card.discountId}
                        className="flex items-start justify-between gap-2 text-sm"
                      >
                        <span className="text-green-600 leading-snug">
                          Gift Card{" "}
                          <span className="font-mono text-xs whitespace-nowrap">
                            ({formatGiftCardCode(card.code)})
                          </span>
                        </span>
                        <span className="text-green-600 font-medium shrink-0 tabular-nums">
                          -${formatPrice(amount)}
                        </span>
                      </div>
                    ))}
                  {displayedTotal > 0 && displayedTotal < 0.5 && (
                    <div className="flex justify-between text-sm">
                      <span className="text-green-600">Balance Waived</span>
                      <span className="text-green-600 font-medium">
                        -${formatPrice(displayedTotal)}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between text-lg font-bold text-gray-800 pt-1 border-t border-gray-100">
                    <span>Total</span>
                    <span className="text-green-700">
                      ${formatPrice(displayedTotal > 0 && displayedTotal < 0.5 ? 0 : displayedTotal)}
                    </span>
                  </div>
                </div>
              </div>
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
}
