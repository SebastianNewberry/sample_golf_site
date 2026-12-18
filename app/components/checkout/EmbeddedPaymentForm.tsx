"use client";

import React, { useEffect, useRef, useState } from "react";
import type { StripePaymentElementChangeEvent } from "@stripe/stripe-js";
import Link from "next/link";
import {
  PaymentElement,
  useStripe,
  useElements,
} from "@stripe/react-stripe-js";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { Loader2, AlertCircle, Lock, ArrowLeft } from "lucide-react";
import { validateCheckoutSessionBeforeCharge } from "@/app/actions/validation";
import { useCart } from "@/app/components/cart/CartContext";

interface EmbeddedPaymentFormProps {
  clientSecret: string;
  checkoutId: string;
  totalAmount: number;
  onBack: () => void;
  onBeforeDiscountReset?: () => void;
  onStep2LockChange?: (locked: boolean) => void;
  onProcessingChange?: (processing: boolean) => void;
}

/** Stripe may include `error` on change events at runtime; types are not always up to date. */
function getPaymentElementErrorMessage(
  event: StripePaymentElementChangeEvent,
): string | null {
  const withError = event as StripePaymentElementChangeEvent & {
    error?: { message?: string };
  };
  return withError.error?.message?.trim() || null;
}

export function EmbeddedPaymentForm({
  clientSecret,
  checkoutId,
  totalAmount,
  onBack,
  onBeforeDiscountReset,
  onStep2LockChange,
  onProcessingChange,
}: EmbeddedPaymentFormProps) {
  const stripe = useStripe();
  const elements = useElements();
  const { refreshCart, itemCount } = useCart();

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [itemErrors, setItemErrors] = useState<string[]>([]);
  const [conflictType, setConflictType] = useState<
    "availability" | "cart_changed" | "price_changed" | "discount" | null
  >(null);
  const [isStaleIntent, setIsStaleIntent] = useState(false);
  const [showErrorModal, setShowErrorModal] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const submittingRef = useRef(false);
  const [isPaymentComplete, setIsPaymentComplete] = useState(false);
  const [paymentFieldError, setPaymentFieldError] = useState<string | null>(
    null,
  );

  useEffect(() => {
    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        try {
          sessionStorage.removeItem("pending_order_badge_count");
        } catch {
          // Ignore storage errors
        }
        submittingRef.current = false;
        setIsProcessing(false);
        onProcessingChange?.(false);
        onStep2LockChange?.(false);
      }
    };
    window.addEventListener("pageshow", handlePageShow);
    return () => window.removeEventListener("pageshow", handlePageShow);
  }, [onProcessingChange, onStep2LockChange]);

  const handlePaymentChange = (event: StripePaymentElementChangeEvent) => {
    setIsPaymentComplete(event.complete);
    const fieldErr = getPaymentElementErrorMessage(event);
    setPaymentFieldError(fieldErr);
    if (fieldErr) {
      setShowErrorModal(false);
    }
  };
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (
      !stripe ||
      !elements ||
      submittingRef.current ||
      isProcessing ||
      isStaleIntent ||
      !isPaymentComplete
    ) {
      return;
    }

    submittingRef.current = true;

    // Lock Step 2 immediately so a focus-triggered refreshCart() (e.g. clicking out of
    // Stripe's cross-origin iframe or closing a 3DS popup) or header/stepper click
    // can NEVER unmount <Elements> mid-charge.
    onStep2LockChange?.(true);
    onProcessingChange?.(true);
    setIsProcessing(true);
    setErrorMessage(null);
    setItemErrors([]);
    setConflictType(null);
    setShowErrorModal(false);

    // 1. Submit elements (validation)
    try {
      const { error: submitError } = await elements.submit();
      if (submitError) {
        setErrorMessage(submitError.message || "An unexpected error occurred.");
        setShowErrorModal(true);
        submittingRef.current = false;
        setIsProcessing(false);
        onProcessingChange?.(false);
        onStep2LockChange?.(false);
        return;
      }
    } catch (err) {
      console.error("Stripe elements.submit() error:", err);
      setErrorMessage(
        "Unable to validate your payment details right now. Please try again.",
      );
      setShowErrorModal(true);
      submittingRef.current = false;
      setIsProcessing(false);
      onProcessingChange?.(false);
      onStep2LockChange?.(false);
      return;
    }

    // 2. Final Pre-Charge Check (Optimistic Concurrency + Cart/Price/Discount Parity)
    // Validates the exact checkout_session being paid against the live DB cart,
    // current availability, current prices, and promo/gift card balance before charging.
    try {
      const validation = await validateCheckoutSessionBeforeCharge(checkoutId);
      if (!validation.valid) {
        const detailedErrors = validation.itemErrors ?? [];
        const cType = validation.conflictType ?? "availability";
        // Keep Step 2 locked so EmbeddedPaymentForm stays mounted to show its conflict modal
        onBeforeDiscountReset?.();
        setItemErrors(detailedErrors);
        setConflictType(cType);
        setIsStaleIntent(true);
        // Sync live discounts & cart from DB so only the invalidated/changed code(s)
        // are updated or removed while still-valid promos and gift cards stay applied.
        await refreshCart({ force: true });
        setErrorMessage(
          detailedErrors.length === 1
            ? detailedErrors[0]
            : validation.error ||
                "One or more items in your cart are no longer available.",
        );
        setShowErrorModal(true);
        setIsProcessing(false);
        onProcessingChange?.(false);
        return;
      }
    } catch (err) {
      console.error("Validation error during payment", err);
      setErrorMessage(
        "Could not verify current availability. Please try again or review your cart.",
      );
      setShowErrorModal(true);
      submittingRef.current = false;
      setIsProcessing(false);
      onProcessingChange?.(false);
      onStep2LockChange?.(false);
      return;
    }

    // 3. Confirm Payment
    try {
      try {
        if (itemCount > 0) {
          sessionStorage.setItem("pending_order_badge_count", String(itemCount));
        }
      } catch {
        // Ignore storage errors
      }
      const { error } = await stripe.confirmPayment({
        elements,
        clientSecret,
        confirmParams: {
          return_url: `${window.location.origin}/checkout?success=true`,
        },
      });

      if (error) {
        try {
          sessionStorage.removeItem("pending_order_badge_count");
        } catch {
          // Ignore storage errors
        }
        setErrorMessage(error.message || "Payment failed.");
        setShowErrorModal(true);
        submittingRef.current = false;
        setIsProcessing(false);
        onProcessingChange?.(false);
        onStep2LockChange?.(false);
      }
    } catch (err) {
      try {
        sessionStorage.removeItem("pending_order_badge_count");
      } catch {
        // Ignore storage errors
      }
      console.error("Stripe confirmPayment error:", err);
      setErrorMessage(
        "Unable to complete payment right now. Please check your connection and try again.",
      );
      setShowErrorModal(true);
      submittingRef.current = false;
      setIsProcessing(false);
      onProcessingChange?.(false);
      onStep2LockChange?.(false);
    }
  };

  const submitDisabled =
    !stripe || isProcessing || !isPaymentComplete || isStaleIntent;

  const completeOrderDisabledHint = (): string => {
    if (isStaleIntent) {
      return "Your cart, price, or slot availability changed. Return to your cart or go back to refresh your order.";
    }
    if (isProcessing) {
      return "Your payment is being processed. Please wait.";
    }
    if (!stripe) {
      return "Loading the secure payment form. Try again in a moment.";
    }
    if (paymentFieldError) {
      return `Payment details are not complete: ${paymentFieldError}`;
    }
    return "Fill out your payment details above before ordering.";
  };

  const completeOrderButtonClass =
    "h-9 sm:h-10 rounded-lg w-full sm:w-auto px-5 text-sm font-semibold bg-green-600 enabled:hover:bg-green-700 text-white cursor-pointer transition-colors disabled:bg-gray-300 disabled:text-gray-500 disabled:opacity-100 disabled:cursor-not-allowed";

  return (
    <>
      <form onSubmit={handleSubmit} className="space-y-6">
        {errorMessage && (
          <div
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800 space-y-2"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle className="h-5 w-5 shrink-0 text-red-600 mt-0.5" />
              <div className="min-w-0 flex-1 space-y-1">
                <p className="font-semibold text-red-900">
                  {conflictType === "availability"
                    ? "Item No Longer Available"
                    : conflictType === "cart_changed"
                      ? "Cart Updated"
                      : conflictType === "price_changed"
                        ? "Price Updated"
                        : conflictType === "discount"
                          ? "Discount No Longer Valid"
                          : "Payment Issue"}
                </p>
                <p>{errorMessage}</p>
                {itemErrors.length > 1 && (
                  <ul className="list-disc pl-5 space-y-0.5">
                    {itemErrors.map((err, idx) => (
                      <li key={idx}>{err}</li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
            {isStaleIntent && (
              <div className="flex flex-wrap gap-2 pt-1 pl-7">
                <Link
                  href="/cart?validate=true"
                  className="inline-flex h-9 items-center justify-center rounded-md bg-orange-500 px-3 text-xs font-semibold text-white hover:bg-orange-600"
                >
                  Return to Cart to Fix
                </Link>
                {(conflictType === "price_changed" ||
                  conflictType === "discount") && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={onBack}
                    className="h-9 text-xs border-red-300 text-red-800 enabled:hover:bg-red-100 enabled:hover:text-red-900"
                  >
                    Go Back &amp; Refresh Total
                  </Button>
                )}
              </div>
            )}
          </div>
        )}
        <div className="bg-white p-3 sm:p-6 rounded-lg border border-gray-200 shadow-sm">
          <h3 className="text-base sm:text-lg font-semibold mb-3 sm:mb-4 flex items-center gap-2">
            <Lock className="w-4 h-4 text-green-600" />
            Secure Payment
          </h3>
          <PaymentElement onChange={handlePaymentChange} />
        </div>

        <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-3 pt-4 border-t border-gray-100">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onBack}
            disabled={isProcessing}
            className="h-9 sm:h-10 rounded-lg shrink-0 px-3 sm:px-4 text-sm font-medium border border-gray-300 text-gray-700 enabled:hover:bg-gray-50 enabled:hover:text-gray-900 cursor-pointer"
          >
            <ArrowLeft className="mr-1.5 h-4 w-4 shrink-0" />
            Back to Registration
          </Button>
          <div className="flex min-w-0 sm:flex-initial">
            <TooltipProvider delayDuration={200}>
              {submitDisabled ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span
                      tabIndex={0}
                      className="flex min-w-0 w-full sm:w-auto cursor-not-allowed rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-green-600 focus-visible:ring-offset-2"
                    >
                      <Button
                        type="submit"
                        size="sm"
                        disabled
                        className={`${completeOrderButtonClass} pointer-events-none cursor-not-allowed`}
                      >
                        {isProcessing ? (
                          <>
                            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                            Processing...
                          </>
                        ) : (
                          "Complete Order"
                        )}
                      </Button>
                    </span>
                  </TooltipTrigger>
                  <TooltipContent
                    side="bottom"
                    sideOffset={8}
                    className="max-w-xs text-left text-xs leading-snug bg-gray-900 text-white border-gray-800"
                  >
                    {completeOrderDisabledHint()}
                  </TooltipContent>
                </Tooltip>
              ) : (
                <Button
                  type="submit"
                  size="sm"
                  className={completeOrderButtonClass}
                >
                  Complete Order
                </Button>
              )}
            </TooltipProvider>
          </div>
        </div>

        {submitDisabled && !isProcessing && (
          <p className="text-xs text-gray-500 text-center sm:hidden mt-2">
            {completeOrderDisabledHint()}
          </p>
        )}

        <p className="text-xs text-center text-gray-500 mt-4">
          Your payment information is encrypted and secure.
        </p>
      </form>

      <Dialog
        open={Boolean(showErrorModal && errorMessage)}
        onOpenChange={(open) => {
          if (!open) setShowErrorModal(false);
        }}
      >
        <DialogContent className="w-[calc(100vw-2rem)] max-w-md max-h-[90svh] overflow-y-auto gap-0 border-gray-200 bg-white/95 p-0 shadow-2xl backdrop-blur-xl rounded-xl [&>button]:text-gray-500 [&>button]:hover:text-gray-800">
          <div className="border-b border-gray-100 bg-gradient-to-b from-white to-gray-50/40 p-6 pr-14">
            <div className="flex items-start gap-4">
              <div className="shrink-0 rounded-xl border border-red-100 bg-red-50/90 p-3 text-red-700 shadow-sm">
                <AlertCircle className="h-6 w-6" aria-hidden />
              </div>
              <div className="min-w-0 flex-1 space-y-2 text-left">
                <DialogTitle className="text-xl font-bold tracking-tight text-gray-900">
                  {conflictType === "availability"
                    ? "Item No Longer Available"
                    : conflictType === "cart_changed"
                      ? "Cart Updated"
                      : conflictType === "price_changed"
                        ? "Price Updated"
                        : conflictType === "discount"
                          ? "Discount No Longer Valid"
                          : "Payment Failed"}
                </DialogTitle>
                <DialogDescription className="text-sm leading-relaxed text-gray-600">
                  {conflictType === "availability" && itemErrors.length > 1
                    ? "One or more items in your cart were just booked or are no longer available:"
                    : errorMessage}
                </DialogDescription>
                {conflictType === "availability" && itemErrors.length > 1 && (
                  <ul className="list-disc pl-5 pt-1 space-y-1 text-sm text-red-700">
                    {itemErrors.map((err, idx) => (
                      <li key={idx}>{err}</li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </div>
          <div className="flex flex-col gap-3 border-t border-gray-100/80 bg-gray-50/60 p-6">
            {conflictType !== null ? (
              <Link
                href="/cart?validate=true"
                className="inline-flex h-12 w-full items-center justify-center rounded-md bg-orange-500 text-base font-semibold text-white shadow-md transition-colors hover:bg-orange-600"
              >
                Return to Cart to Update Order
              </Link>
            ) : (
              <>
                <Button
                  type="button"
                  variant="default"
                  size="lg"
                  className="w-full shadow-md"
                  onClick={() => setShowErrorModal(false)}
                >
                  Try Again
                </Button>
                <Link
                  href="/cart"
                  className="inline-flex h-14 w-full items-center justify-center rounded-md border-2 border-gray-200 bg-white text-base font-semibold text-gray-700 shadow-sm transition-colors hover:border-gray-300 hover:bg-gray-50 hover:text-gray-900"
                >
                  Return to Cart
                </Link>
              </>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
