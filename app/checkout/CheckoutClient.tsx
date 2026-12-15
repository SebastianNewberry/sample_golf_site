"use client";

import React, { useState, useEffect } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { loadStripe } from "@stripe/stripe-js";
import {
  Elements,
  PaymentElement,
  useStripe,
  useElements,
} from "@stripe/react-stripe-js";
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
import { CheckoutAdultForm } from "./CheckoutAdultForm";
import { CheckoutJuniorForm } from "./CheckoutJuniorForm";
import { createCheckoutPaymentIntent } from "@/app/actions/checkout";
import { validateCartAvailability } from "@/app/actions/validation";
import { EmbeddedPaymentForm } from "@/app/components/checkout/EmbeddedPaymentForm";
import { verifyPaymentStatus } from "@/app/actions/verify-payment";
import { formatPrice } from "@/lib/utils";
import { cartItemLineTotal } from "@/lib/pricing-options";
import { DiscountSection } from "@/app/components/cart/DiscountSection";
import {
  InputOTP,
  InputOTPGroup,
  InputOTPSlot,
  InputOTPSeparator,
} from "@/components/ui/input-otp";

// Initialize Stripe
const stripePromise = loadStripe(
  process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY!,
);

// Mapping of program IDs to their corresponding images
const PROGRAM_IMAGE_MAP: Record<string, string> = {
  // Adult Programs
  "583078c5-6e1f-40fc-a1a0-8c1cc88a6d7b": "/golf_ready_level1.webp",
  "eb15499e-b573-4027-a2dc-1335bc7613b1": "/golf_ready_level2.webp",
  "9bc2b2b7-2774-4971-b469-4ce2a8d3a707": "/adult_short_game.webp",
  "9160a3a8-a652-4ddf-a13f-298336168e04": "/golf_for_women.webp",
  "f89b62ee-ffda-421d-a525-8bd2a580f24e": "/adult_private_instruction.webp",
  "0dc3ac70-8346-44c4-9ef6-b638ccbb9082": "/adult_open_practice.webp",

  // Junior Programs
  "0284e4eb-fd96-4626-9009-272b7d985d88": "/junior_beginner_series.webp",
  "cc6a73ca-95fb-4acb-be01-6cee4ce44475": "/junior_development_series.gif",
  "8102629d-9ec3-4034-beca-16683db482f2": "/junior_golf_camp.webp",
  "754bf4be-0ef6-4123-b5ff-b107e03c2f10": "/junior_private_instruction.webp",
};

interface CartItemFormData {
  cartItemId: string;
  programId: string;
  programSessionId?: string;
  registrationType: "adult" | "junior";
  formData: any;
  storageKey: string;
}

// Success component — polls server-side checkout status cleanly until webhook settles
function CheckoutSuccess() {
  const { clearCart } = useCart();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [verificationState, setVerificationState] = useState<
    "verifying" | "verified" | "refunded" | "processing_timeout" | "failed"
  >("verifying");
  const [errorMessage, setErrorMessage] = useState("");
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    if (verificationState !== "verified") return;
    clearCart();
    router.refresh();
    localStorage.removeItem("checkout_form_data");
    localStorage.removeItem("pending_checkout_id");
  }, [verificationState, clearCart, router]);

  useEffect(() => {
    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;

    const paymentIntentId = searchParams.get("payment_intent");
    const skipPayment = searchParams.get("free") === "true";

    if (!paymentIntentId) {
      setVerificationState("verified");
      return;
    }

    if (skipPayment) {
      setVerificationState("verified");
      return;
    }

    setVerificationState("verifying");

    const MAX_ATTEMPTS = 20;
    const POLL_INTERVAL_MS = 1500;

    const pollOnce = async (attempt: number) => {
      if (cancelled) return;
      try {
        const result = await verifyPaymentStatus(paymentIntentId);
        if (cancelled) return;

        if (result.verified) {
          setVerificationState("verified");
          return;
        }

        if (result.refunded) {
          setVerificationState("refunded");
          setErrorMessage(
            result.error ||
              "One or more items in your order were just booked by another customer. Your payment has been automatically refunded.",
          );
          return;
        }

        if (result.status === "processing") {
          if (attempt + 1 < MAX_ATTEMPTS) {
            timerId = setTimeout(() => {
              void pollOnce(attempt + 1);
            }, POLL_INTERVAL_MS);
          } else {
            setVerificationState("processing_timeout");
          }
          return;
        }

        setVerificationState("failed");
        setErrorMessage(result.error || "Payment could not be verified.");
      } catch {
        if (cancelled) return;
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
  }, [searchParams, retryCount]);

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
        <div className="inline-flex items-center justify-center w-20 h-20 bg-blue-100 rounded-full mb-6">
          <Loader2 className="w-10 h-10 text-blue-600" />
        </div>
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
            Please check your email shortly for your confirmation receipt (or
            refund notice if a slot filled at the same instant). You can also
            click below to check status again, or call us at{" "}
            <a href="tel:+12485633561" className="font-medium underline">
              (248) 563-3561
            </a>
            .
          </p>
        </div>
        <div className="flex gap-3 justify-center">
          <Button
            size="sm"
            onClick={() => setRetryCount((c) => c + 1)}
            className="h-10 rounded-lg px-5 text-sm font-semibold bg-green-600 enabled:hover:bg-green-700 text-white"
          >
            Check Status Again
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => router.push("/")}
            className="h-10 rounded-lg border border-gray-300 px-4 text-sm font-medium text-gray-700"
          >
            Return to Home
          </Button>
        </div>
      </div>
    );
  }

  if (verificationState === "refunded") {
    return (
      <div className="text-center py-12">
        <div className="inline-flex items-center justify-center w-20 h-20 bg-amber-100 rounded-full mb-6">
          <XCircle className="w-10 h-10 text-amber-600" />
        </div>
        <h2 className="text-3xl font-bold text-gray-900 mb-4">
          Slot No Longer Available — Payment Refunded
        </h2>
        <p className="text-base text-gray-700 max-w-lg mx-auto mb-6">
          {errorMessage}
        </p>
        <div className="bg-amber-50 border border-amber-200 rounded-lg p-5 max-w-md mx-auto mb-8 text-left">
          <p className="text-amber-900 text-sm">
            A full refund has been automatically issued to your original payment
            method (please allow 5–10 business days for your bank to post it).
            Your cart items have been preserved so you can remove the
            unavailable slot and choose another time.
          </p>
        </div>
        <div className="flex gap-3 justify-center">
          <Button
            size="sm"
            onClick={() => router.push("/cart?validate=true")}
            className="h-10 rounded-lg px-5 text-sm font-semibold bg-orange-500 enabled:hover:bg-orange-600 text-white"
          >
            Return to Cart
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => router.push("/")}
            className="h-10 rounded-lg border border-gray-300 px-4 text-sm font-medium text-gray-700"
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
        <div className="flex gap-3 justify-center">
          <Button
            variant="outline"
            size="sm"
            onClick={() => router.push("/cart")}
            className="h-10 rounded-lg border border-gray-300 px-4 text-sm font-medium text-gray-700 enabled:hover:bg-gray-50 enabled:hover:text-gray-900"
          >
            Return to Cart
          </Button>
          <Button
            size="sm"
            onClick={() => router.push("/")}
            className="h-10 rounded-lg px-4 text-sm font-semibold bg-green-600 enabled:hover:bg-green-700 text-white"
          >
            Return to Home
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="text-center py-12">
      <div className="inline-flex items-center justify-center w-20 h-20 bg-green-100 rounded-full mb-6">
        <CheckCircle2 className="w-10 h-10 text-green-600" />
      </div>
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
          program registrations. Our team will reach out if any additional
          information is needed.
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
  const [isValidatingStep, setIsValidatingStep] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string>("");
  const [checkoutItemErrors, setCheckoutItemErrors] = useState<string[]>([]);
  const [showReturnToCartLink, setShowReturnToCartLink] = useState(false);

  // Payment states
  const [clientSecret, setClientSecret] = useState<string>("");
  const [paymentTotal, setPaymentTotal] = useState<number>(0);
  const [serverTaxAmount, setServerTaxAmount] = useState<number | null>(null);
  const [serverChargeAmount, setServerChargeAmount] = useState<number | null>(
    null,
  );

  const {
    items,
    total,
    taxAmount,
    discountAmount,
    finalTotal,
    isLoading,
    appliedDiscount,
  } = useCart();

  const displayedTax = serverTaxAmount ?? taxAmount;
  const displayedTotal = serverChargeAmount ?? finalTotal;

  // Check for success redirect
  const isSuccess = searchParams.get("success") === "true";

  // Scroll to top when step changes
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, [currentStep, currentFormIndex]);

  // Validate cart availability on mount
  useEffect(() => {
    const validate = async () => {
      if (items.length > 0 && !isSuccess) {
        try {
          const pendingCheckoutId = localStorage.getItem("pending_checkout_id");
          const result = await validateCartAvailability(
            items,
            pendingCheckoutId || undefined,
          );
          if (!result.valid) {
            router.push("/cart?validate=true");
          }
        } catch (error) {
          console.error("Validation error:", error);
        }
      }
    };
    validate();
  }, [items, isSuccess, router]);

  // Sync formDataList cleanly with cart items (handles initial load, additions, removals, and quantity changes)
  useEffect(() => {
    if (items.length === 0) {
      setFormDataList((prev) => (prev.length === 0 ? prev : []));
      setCurrentFormIndex(0);
      return;
    }

    const savedDataJson = localStorage.getItem("checkout_form_data");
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
          next.push({
            cartItemId: item.id,
            programId: item.programId,
            programSessionId: item.programSessionId || undefined,
            registrationType: item.registrationType as "adult" | "junior",
            formData: existing?.formData ?? savedData[key] ?? null,
            storageKey: key,
          });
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
      const existingDataString = localStorage.getItem("checkout_form_data");
      let dataToSave: Record<string, any> = {};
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

      localStorage.setItem("checkout_form_data", JSON.stringify(dataToSave));
    }
  }, [formDataList]);

  // Steps definition
  const steps = [
    { id: "cart", label: "Review Cart", icon: <ShoppingCart size={18} /> },
    { id: "forms", label: "Registration", icon: <User size={18} /> },
    { id: "payment", label: "Payment", icon: <CreditCard size={18} /> },
  ];

  // Handle form submission for each item
  const handleFormSubmit = (index: number, data: any) => {
    const newFormDataList = [...formDataList];
    newFormDataList[index].formData = data;
    setFormDataList(newFormDataList);

    if (index < formDataList.length - 1) {
      setCurrentFormIndex(index + 1);
    } else {
      handleProceedToPayment(newFormDataList);
    }
  };

  const getPrimaryFormData = (currentIndex: number) => {
    const currentItem = formDataList[currentIndex];
    let primaryForm = null;
    for (let i = currentIndex - 1; i >= 0; i--) {
      const f = formDataList[i];
      if (f.programId === currentItem.programId && f.formData !== null) {
        primaryForm = f;
        break;
      }
    }
    return primaryForm?.formData || null;
  };

  const handleContinueToRegistration = async () => {
    setIsValidatingStep(true);
    setCheckoutError("");
    setCheckoutItemErrors([]);
    setShowReturnToCartLink(false);

    try {
      const validation = await validateCartAvailability(items);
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
      setCurrentStep(1);
    } catch (error) {
      console.error("Step validation error:", error);
      setCheckoutError(
        "Unable to verify current availability. Please try again.",
      );
    } finally {
      setIsValidatingStep(false);
    }
  };

  const handleProceedToPayment = async (allFormData: CartItemFormData[]) => {
    setIsProcessingCheckout(true);
    setCheckoutError("");
    setCheckoutItemErrors([]);
    setShowReturnToCartLink(false);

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
        discountCode: appliedDiscount?.code,
        discountType: appliedDiscount?.type,
        discountId: appliedDiscount?.discountId,
        discountAmount: discountAmount > 0 ? discountAmount : undefined,
      });

      if (result.success && result.skipPayment) {
        // Gift card or 100% promo fully covers the order — no Stripe needed
        localStorage.removeItem("checkout_form_data");
        localStorage.removeItem("pending_checkout_id");
        router.push("/checkout?success=true&free=true");
        return;
      }

      if (result.success && result.clientSecret) {
        setClientSecret(result.clientSecret);
        const authoritativeTotal =
          typeof result.chargeAmount === "number"
            ? result.chargeAmount
            : finalTotal;
        setPaymentTotal(authoritativeTotal);
        if (typeof result.taxAmount === "number") {
          setServerTaxAmount(result.taxAmount);
        }
        setServerChargeAmount(authoritativeTotal);
        if (result.checkoutId) {
          localStorage.setItem("pending_checkout_id", result.checkoutId);
        }
        setCurrentStep(2); // Move to Payment Step
        setIsProcessingCheckout(false);
      } else {
        const detailed = Array.isArray(result.itemErrors)
          ? result.itemErrors
          : [];
        setCheckoutItemErrors(detailed);
        setCheckoutError(result.error || "Failed to initialize payment");
        setShowReturnToCartLink(Boolean(result.availabilityError || detailed.length > 0));
        setIsProcessingCheckout(false);
      }
    } catch (error) {
      console.error("Checkout error:", error);
      setCheckoutError("An unexpected error occurred. Please try again.");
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
          <Card className="p-8 bg-white shadow-lg">
            <CheckoutSuccess />
          </Card>
        </div>
      </div>
    );
  }

  if (items.length === 0) {
    return null; // Redirection handled by server component
  }

  return (
    <div className="min-h-screen bg-gray-100 py-4 md:py-8 px-0">
      <div className="w-[94%] sm:w-[92%] max-w-4xl mx-auto">
        <div className="mb-8 text-center">
          <h1 className="text-2xl md:text-3xl font-bold text-gray-900 mb-2">
            Checkout
          </h1>
        </div>

        <div className="flex items-center justify-center mb-8">
          {steps.map((step, index) => (
            <React.Fragment key={step.id}>
              <div className="flex flex-col items-center">
                <div
                  className={`w-8 h-8 md:w-10 md:h-10 rounded-full flex items-center justify-center transition-colors ${
                    index < currentStep
                      ? "bg-green-600 text-white"
                      : index === currentStep
                        ? "bg-green-600 text-white"
                        : "bg-gray-200 text-gray-500"
                  }`}
                >
                  {index < currentStep ? <CheckCircle2 size={20} /> : step.icon}
                </div>
                <span
                  className={`text-[10px] md:text-xs mt-1.5 md:mt-2 ${
                    index <= currentStep
                      ? "text-gray-800 font-medium"
                      : "text-gray-400"
                  }`}
                >
                  {step.label}
                </span>
              </div>
              {index < steps.length - 1 && (
                <div
                  className={`w-10 md:w-16 h-0.5 mx-1 md:mx-2 ${
                    index < currentStep ? "bg-green-600" : "bg-gray-200"
                  }`}
                />
              )}
            </React.Fragment>
          ))}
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
                        className="text-xs sm:text-sm font-medium text-gray-500 underline underline-offset-2 hover:text-gray-800 transition-colors cursor-pointer shrink-0"
                      >
                        Edit Cart
                      </button>
                    </div>

                    <div className="space-y-4 mb-6">
                      {items.map((item) => {
                        const programImage =
                          item.program?.imageUrl ||
                          PROGRAM_IMAGE_MAP[item.programId];

                        return (
                          <div
                            key={item.id}
                            className="flex flex-col sm:flex-row items-start sm:items-center gap-3 sm:gap-4 p-3 sm:p-4 bg-gray-50 rounded-lg"
                          >
                            <div className="w-12 h-12 bg-gray-100 rounded-lg overflow-hidden shrink-0 relative">
                              {programImage ? (
                                <Image
                                  src={programImage}
                                  alt={item.program?.name || "Program"}
                                  fill
                                  className="object-cover"
                                  sizes="48px"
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

                    <div className="flex items-center justify-end gap-2.5 sm:gap-3 pt-1">
                      {/* Check if all forms are complete */}
                      {items.length > 0 &&
                      formDataList.length ===
                        items.reduce((sum, i) => sum + i.quantity, 0) &&
                      formDataList.every((f) => f.formData !== null) ? (
                        <>
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={isValidatingStep || isProcessingCheckout}
                            onClick={handleContinueToRegistration}
                            className="h-9 sm:h-10 rounded-lg shrink-0 px-3.5 sm:px-4 text-sm font-medium border border-gray-300 text-gray-700 enabled:hover:bg-gray-50 enabled:hover:text-gray-900 cursor-pointer"
                          >
                            Edit Forms
                          </Button>
                          <Button
                            size="sm"
                            disabled={isValidatingStep || isProcessingCheckout}
                            onClick={() => handleProceedToPayment(formDataList)}
                            className="h-9 sm:h-10 rounded-lg min-w-0 flex-1 sm:flex-initial px-4 sm:px-5 text-sm font-semibold bg-orange-500 enabled:hover:bg-orange-600 text-white cursor-pointer"
                          >
                            {isProcessingCheckout ? (
                              <>
                                <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                                Checking...
                              </>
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
                  </motion.div>
                )}

                {currentStep === 1 && (
                  <motion.div
                    key={`form-${currentFormIndex}`}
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

                    {formDataList[currentFormIndex]?.registrationType ===
                    "junior" ? (
                      <CheckoutJuniorForm
                        programId={formDataList[currentFormIndex].programId}
                        programName={
                          items.find(
                            (i) =>
                              i.id ===
                              formDataList[currentFormIndex].cartItemId,
                          )?.program?.name || ""
                        }
                        initialData={formDataList[currentFormIndex]?.formData}
                        onSubmit={(data) =>
                          handleFormSubmit(currentFormIndex, data)
                        }
                        onBack={() => {
                          if (currentFormIndex > 0) {
                            setCurrentFormIndex(currentFormIndex - 1);
                          } else {
                            setCurrentStep(0);
                          }
                        }}
                        isLast={currentFormIndex === formDataList.length - 1}
                        isProcessing={isProcessingCheckout}
                        primaryFormData={getPrimaryFormData(currentFormIndex)}
                        storageKey={formDataList[currentFormIndex]?.storageKey}
                        onGoToCart={() => setCurrentStep(0)}
                      />
                    ) : (
                      <CheckoutAdultForm
                        programId={formDataList[currentFormIndex].programId}
                        programName={
                          items.find(
                            (i) =>
                              i.id ===
                              formDataList[currentFormIndex].cartItemId,
                          )?.program?.name || ""
                        }
                        initialData={formDataList[currentFormIndex]?.formData}
                        onSubmit={(data) =>
                          handleFormSubmit(currentFormIndex, data)
                        }
                        onBack={() => {
                          if (currentFormIndex > 0) {
                            setCurrentFormIndex(currentFormIndex - 1);
                          } else {
                            setCurrentStep(0);
                          }
                        }}
                        isLast={currentFormIndex === formDataList.length - 1}
                        isProcessing={isProcessingCheckout}
                        primaryFormData={getPrimaryFormData(currentFormIndex)}
                        storageKey={formDataList[currentFormIndex]?.storageKey}
                        onGoToCart={() => setCurrentStep(0)}
                      />
                    )}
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

                    {clientSecret && (
                      <Elements
                        stripe={stripePromise}
                        options={{
                          clientSecret,
                          appearance: { theme: "stripe" },
                        }}
                      >
                        <EmbeddedPaymentForm
                          clientSecret={clientSecret}
                          totalAmount={paymentTotal}
                          onBack={() => setCurrentStep(1)}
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
                  <DiscountSection />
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
                  {appliedDiscount?.type === "promo" && discountAmount > 0 && (
                    <div className="flex justify-between text-sm">
                      <span className="text-green-600">
                        Promo ({appliedDiscount.code})
                        {appliedDiscount.discountType === "percentage" &&
                          ` ${appliedDiscount.discountValue}%`}
                      </span>
                      <span className="text-green-600 font-medium">
                        -${formatPrice(discountAmount)}
                      </span>
                    </div>
                  )}
                  {displayedTax > 0 && (
                    <div className="flex justify-between text-sm">
                      <span className="text-gray-600">Taxes &amp; Fees</span>
                      <span className="text-gray-800">
                        ${formatPrice(displayedTax)}
                      </span>
                    </div>
                  )}
                  {appliedDiscount?.type === "gift_card" &&
                    discountAmount > 0 && (
                      <div className="flex justify-between text-sm">
                        <span className="text-green-600">
                          Gift Card ({appliedDiscount.code.slice(0, 4)}...)
                        </span>
                        <span className="text-green-600 font-medium">
                          -${formatPrice(discountAmount)}
                        </span>
                      </div>
                    )}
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
