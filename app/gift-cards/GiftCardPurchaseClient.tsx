"use client";

import { useState, useEffect, useRef } from "react";
import { loadStripe, type StripePaymentElementChangeEvent } from "@stripe/stripe-js";
import {
  Elements,
  PaymentElement,
  useStripe,
  useElements,
} from "@stripe/react-stripe-js";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  CreditCard,
  Check,
  ArrowLeft,
  Copy,
  Lock,
  Mail,
  Loader2,
  AlertCircle,
} from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { purchaseGiftCard, verifyGiftCardPurchase } from "@/app/actions/gift-cards";
import { formatPrice } from "@/lib/utils";
import { SafeHTML } from "@/app/components/SafeHTML";
import { PROGRAM_IMAGES, shouldContainProgramImage } from "@/lib/program-images";

const stripePromise = loadStripe(
  process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY!,
);

interface GiftCardPricingOption {
  id?: string;
  title?: string;
  label?: string;
  price: string | number;
  durationMinutes?: number;
  sessionCount?: number;
  playersCount?: number;
  coachesCount?: number;
  isOnCourse?: boolean;
}

interface ProgramSuggestion {
  id: string;
  name: string;
  type: string;
  schedulingType?: string | null;
  duration?: string | null;
  price: string;
  description: string;
  pricingOptions?: GiftCardPricingOption[] | string | null;
}

// ============================================
// STEP 1: Amount Selection + Details
// ============================================
export interface GiftCardFormData {
  amount: number | null;
  customAmount: string;
  name: string;
  email: string;
  recipientEmail: string;
  isForSomeoneElse: boolean;
}
function StepOne({
  onNext,
  formData,
  setFormData,
}: {
  onNext: (data: {
    amount: number;
    name: string;
    email: string;
    recipientEmail?: string;
  }) => void;
  formData: GiftCardFormData;
  setFormData: React.Dispatch<React.SetStateAction<GiftCardFormData>>;
}) {
  const { amount, customAmount, name, email, recipientEmail, isForSomeoneElse } = formData;
  const [programs, setPrograms] = useState<ProgramSuggestion[]>([]);

  const presetAmounts = [50, 100, 150, 200, 500];

  useEffect(() => {
    fetch("/api/gift-cards/programs")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (Array.isArray(data)) {
          setPrograms(data);
        }
      })
      .catch(() => {});
  }, []);

  const getMatchingPrograms = (amt: number) => {
    let flattened: ProgramSuggestion[] = [];

    for (const p of programs) {
      let options: GiftCardPricingOption[] = [];
      if (p.schedulingType !== "session" && p.pricingOptions) {
        try {
          const parsed: unknown =
            typeof p.pricingOptions === "string"
              ? JSON.parse(p.pricingOptions)
              : p.pricingOptions;
          if (Array.isArray(parsed)) {
            options = parsed as GiftCardPricingOption[];
          }
        } catch {
          // ignore malformed pricing options
        }
      }

      if (options.length > 0) {
        // Filter affordable options, then deduplicate:
        // for the same duration+type, keep only the highest-session-count option.
        const affordableOptions = options.filter((opt) => {
          const optPrice = parseFloat(String(opt.price));
          return Number.isFinite(optPrice) && optPrice > 0 && optPrice <= amt;
        });

        // Group by type key and keep the best (most sessions) per group
        const isSeriesProgram = p.schedulingType === "series";
        const bestByKey = new Map<string, GiftCardPricingOption>();
        for (const opt of affordableOptions) {
          const key = isSeriesProgram
            ? "series"
            : opt.isOnCourse
              ? `oncourse-${opt.playersCount ?? 1}`
              : `lesson-${opt.durationMinutes ?? 60}`;
          const existing = bestByKey.get(key);
          if (!existing || (opt.sessionCount ?? 1) > (existing.sessionCount ?? 1)) {
            bestByKey.set(key, opt);
          }
        }

        const dedupedOptions = Array.from(bestByKey.values()).sort(
          (a, b) => parseFloat(String(b.price)) - parseFloat(String(a.price)),
        );

        for (const opt of dedupedOptions) {
          let desc: string;
          const sessionLabel =
            (opt.sessionCount ?? 1) > 1
              ? `${opt.sessionCount} Sessions`
              : "1 Session";
          if (isSeriesProgram) {
            const cleanTitle = opt.title?.trim() || opt.label?.trim();
            if (opt.durationMinutes) {
              desc = `${opt.durationMinutes} Minutes — ${sessionLabel}`;
            } else if (cleanTitle) {
              desc = p.duration ? `${cleanTitle} (${p.duration} each)` : cleanTitle;
            } else {
              desc = p.duration ? `${p.duration} — ${sessionLabel}` : sessionLabel;
            }
          } else if (opt.isOnCourse) {
            const playerLabel =
              (opt.playersCount ?? 1) > 1
                ? `${opt.playersCount} Golfers`
                : "1 Golfer";
            const coachLabel =
              opt.coachesCount && opt.coachesCount > 1
                ? `, ${opt.coachesCount} Coaches`
                : "";
            desc = `On-Course Coaching — ${playerLabel}${coachLabel}`;
          } else {
            const mins = opt.durationMinutes || 60;
            desc = `${mins} Minutes — ${sessionLabel}`;
          }

          flattened.push({
            ...p,
            id: `${p.id}-${opt.id || opt.title}`,
            name: `${p.name}`,
            price: opt.price.toString(),
            description: desc,
          });
        }
      } else if (p.schedulingType === "session") {
        const basePrice = parseFloat(p.price);
        if (Number.isFinite(basePrice) && basePrice > 0 && basePrice <= amt) {
          flattened.push(p);
        }
      }
    }

    return flattened.sort((a, b) => parseFloat(b.price) - parseFloat(a.price));
  };

  const selectedAmount =
    amount ?? (customAmount ? parseFloat(customAmount) : 0);
  const trimmedCustom = customAmount.trim();
  const hasValidDecimalPlaces =
    amount !== null ||
    trimmedCustom === "" ||
    /^\d+(\.\d{1,2})?$/.test(trimmedCustom);

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const isAmountValid =
    Number.isFinite(selectedAmount) &&
    selectedAmount >= 10 &&
    selectedAmount <= 1000 &&
    hasValidDecimalPlaces;
  const matchingPrograms = isAmountValid
    ? getMatchingPrograms(selectedAmount)
    : [];
  const isNameValid = name.trim().length > 0;
  const isEmailValid = emailRegex.test(email.trim());
  const isRecipientValid =
    !isForSomeoneElse || emailRegex.test(recipientEmail.trim());
  const isValid =
    isAmountValid && isNameValid && isEmailValid && isRecipientValid;

  const amountError =
    amount === null && trimmedCustom.length > 0
      ? !Number.isFinite(selectedAmount) ||
        selectedAmount < 10 ||
        selectedAmount > 1000 ||
        trimmedCustom.startsWith("-") ||
        /[eE]/.test(trimmedCustom)
        ? "Amount must be between $10 and $1,000."
        : !hasValidDecimalPlaces
          ? "Please enter an amount with at most 2 decimal places."
          : null
      : null;

  const disabledHint = !isAmountValid
    ? amountError || "Select or enter an amount between $10 and $1,000."
    : !isNameValid
      ? "Enter your full name to continue."
      : !isEmailValid
        ? "Enter a valid email address to continue."
        : !isRecipientValid
          ? "Enter a valid recipient email address to continue."
          : null;

  return (
    <div className="space-y-8">
      {/* Amount Selection */}
      <div>
        <h3 className="text-lg font-semibold text-[hsl(var(--golf-green-dark))] mb-4">
          Select an Amount
        </h3>
        <div className="grid grid-cols-3 sm:grid-cols-5 gap-3">
          {presetAmounts.map((preset) => (
            <button
              key={preset}
              onClick={() => {
                setFormData({ ...formData, amount: preset, customAmount: preset.toString() });
              }}
              className={`relative py-3 px-2 rounded-xl border w-full flex items-center justify-center font-bold text-base tracking-tight cursor-pointer transition-colors ${
                selectedAmount === preset
                  ? "border-[hsl(var(--golf-orange))] bg-[hsl(var(--golf-orange))]/5 text-[hsl(var(--golf-orange))]"
                  : "border-gray-200 bg-white hover:border-[hsl(var(--golf-orange))]/40 text-gray-800"
              }`}
            >
              ${preset}
            </button>
          ))}
        </div>

        {/* Custom Amount */}
        <div className="mt-4">
          <label className="text-sm font-medium text-gray-600 mb-1 block">
            Or enter a custom amount ($10 - $1,000)
          </label>
          <div className="relative">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 font-medium">
              $
            </span>
            <Input
              type="number"
              min={10}
              max={1000}
              step="0.01"
              placeholder="Enter amount"
              value={customAmount}
              onChange={(e) => {
                setFormData({ ...formData, customAmount: e.target.value, amount: null });
              }}
              className="pl-7"
            />
          </div>
          {amountError && (
            <p className="text-xs text-red-600 mt-1">{amountError}</p>
          )}
        </div>
      </div>

      {/* Purchaser Info */}
      <div className="space-y-4">
        <h3 className="text-lg font-semibold text-[hsl(var(--golf-green-dark))]">
          Your Information
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="text-sm font-medium text-gray-700 mb-1 block">
              Full Name *
            </label>
            <Input
              placeholder="John Doe"
              value={name}
              onChange={(e) => setFormData({ ...formData, name: e.target.value })}
            />
          </div>
          <div>
            <label className="text-sm font-medium text-gray-700 mb-1 block">
              Email Address *
            </label>
            <Input
              type="email"
              placeholder="john@example.com"
              value={email}
              onChange={(e) => setFormData({ ...formData, email: e.target.value })}
            />
          </div>
        </div>

        {/* Recipient Toggle */}
        <div>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={isForSomeoneElse}
              onChange={(e) => setFormData({ ...formData, isForSomeoneElse: e.target.checked })}
              className="rounded border-gray-300 text-[hsl(var(--golf-orange))] focus:ring-[hsl(var(--golf-orange))]"
            />
            <span className="text-sm text-gray-700">
              This is a gift for someone else
            </span>
          </label>
        </div>

        {isForSomeoneElse && (
          <div>
            <label className="text-sm font-medium text-gray-700 mb-1 block">
              Recipient&apos;s Email *
            </label>
            <Input
              type="email"
              placeholder="recipient@example.com"
              value={recipientEmail}
              onChange={(e) => setFormData({ ...formData, recipientEmail: e.target.value })}
            />
            <p className="text-xs text-gray-500 mt-1">
              The gift card code will also be sent to this email.
            </p>
          </div>
        )}
      </div>

      {/* Continue Button */}
      <div className="space-y-2">
        <Button
          onClick={() =>
            onNext({
              amount: Math.round(selectedAmount * 100) / 100,
              name: name.trim(),
              email: email.trim(),
              recipientEmail: isForSomeoneElse
                ? recipientEmail.trim()
                : undefined,
            })
          }
          disabled={!isValid}
          className="w-full h-12 text-base font-semibold bg-[hsl(var(--golf-orange))] enabled:hover:bg-[hsl(var(--golf-orange))]/90"
        >
          <CreditCard className="w-5 h-5 mr-2" />
          Continue to Payment
        </Button>
        {disabledHint && (
          <p className="text-xs text-gray-500 text-center">{disabledHint}</p>
        )}
      </div>

      {/* Program Suggestions */}
      {matchingPrograms.length > 0 && (
        <div className="mt-8 pt-6 border-t border-gray-200">
          <p className="text-sm font-bold text-[hsl(var(--golf-green-dark))] mb-4 tracking-wider">
            Can be used for:
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {matchingPrograms.map((p) => {
              const getProgramInfo = (name: string, type: string) => {
                const n = name.trim();
                const normalizedType =
                  type === "adult" || type === "private" ? "adult" : "junior";
                if (normalizedType === "adult") {
                  if (n.includes("Level II") || n.includes("Level 2"))
                    return {
                      slug: "get-golf-ready-level-2",
                      img: PROGRAM_IMAGES.golfReadyLevel2,
                    };
                  if (n.includes("Level I") || n.includes("Level 1"))
                    return {
                      slug: "get-golf-ready-level-1",
                      img: PROGRAM_IMAGES.golfReadyLevel1,
                    };
                  if (n.includes("Women"))
                    return { slug: "women", img: PROGRAM_IMAGES.golfForWomen };
                  if (n.includes("Short Game"))
                    return {
                      slug: "short-game",
                      img: PROGRAM_IMAGES.adultShortGame,
                    };
                  if (n.includes("Open Practice"))
                    return {
                      slug: "open-practice",
                      img: PROGRAM_IMAGES.adultOpenPractice,
                    };
                  if (n.includes("Private"))
                    return {
                      slug: "private",
                      img: PROGRAM_IMAGES.adultPrivateInstruction,
                    };
                } else {
                  if (n.includes("Beginner"))
                    return {
                      slug: "beginner-series",
                      img: PROGRAM_IMAGES.juniorBeginnerSeries,
                    };
                  if (n.includes("Developmental Series"))
                    return {
                      slug: "developmental-series",
                      img: PROGRAM_IMAGES.juniorDevelopmentSeries,
                    };
                  if (n.includes("Developmental Camp") || n.includes("Golf Camp"))
                    return {
                      slug: "developmental-camp",
                      img: PROGRAM_IMAGES.juniorGolfCamp,
                    };
                  if (n.includes("Private"))
                    return {
                      slug: "private-instruction",
                      img: PROGRAM_IMAGES.juniorPrivateInstruction,
                    };
                }
                return {
                  slug: n.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
                  img: PROGRAM_IMAGES.heroImage,
                };
              };

              const info = getProgramInfo(p.name, p.type);
              const routePrefix =
                p.type === "adult" || p.type === "private"
                  ? "adult-programs"
                  : "junior-programs";
              const url = `/${routePrefix}/${info.slug}`;
              const programImage = info.img;
              const isContainLogo =
                shouldContainProgramImage(null, p.id.split("-").slice(0, 5).join("-")) ||
                info.img === PROGRAM_IMAGES.golfReadyLevel1 ||
                info.img === PROGRAM_IMAGES.golfReadyLevel2 ||
                info.img === PROGRAM_IMAGES.adultPrivateInstruction;
              const isAnimatedGif =
                info.img === PROGRAM_IMAGES.juniorDevelopmentSeries;

              const numericPrice = parseFloat(p.price);
              const quantity =
                numericPrice > 0 ? Math.floor(selectedAmount / numericPrice) : 1;

              return (
                <Link
                  key={p.id}
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="group flex flex-col rounded-xl border border-gray-200 overflow-hidden bg-white hover:border-[hsl(var(--golf-orange))]/50 hover:shadow-md transition-all h-full"
                >
                  <div className="w-full h-24 relative overflow-hidden bg-gray-100 border-b border-gray-100">
                    <Image
                      src={programImage}
                      alt={p.name}
                      fill
                      quality={95}
                      sizes="(max-width: 640px) 100vw, 480px"
                      unoptimized={isAnimatedGif}
                      className={
                        isContainLogo ? "object-contain p-1.5" : "object-contain"
                      }
                    />
                  </div>
                  <div className="p-3 flex flex-col flex-grow">
                    <div className="flex items-start justify-between mb-1 gap-2">
                      <h4 className="font-bold text-sm text-gray-900 group-hover:text-[hsl(var(--golf-orange))] transition-colors">
                        {p.name}
                      </h4>
                    </div>
                    <div className="overflow-hidden mb-2" style={{ maxHeight: "3.75rem" }}>
                      <SafeHTML
                        html={
                          p.description ||
                          "The perfect way to improve your golf game."
                        }
                        stripToText
                        className="text-xs text-gray-500 line-clamp-3 text-left"
                      />
                    </div>
                    <div className="mt-auto">
                      <span className="inline-block text-[hsl(var(--golf-green-dark))] text-xs font-bold rounded">
                        {quantity > 1 && (
                          <span className="text-[hsl(var(--golf-orange))]">
                            {quantity}x{" "}
                          </span>
                        )}
                        ${formatPrice(p.price)}
                      </span>
                    </div>
                  </div>
                </Link>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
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

// ============================================
// STEP 2: Payment Form (Stripe Elements)
// ============================================
function PaymentForm({
  onSuccess,
  onProcessing,
  onBack,
  hasRecipient,
  amount,
}: {
  onSuccess: () => void;
  onProcessing: () => void;
  onBack: () => void;
  hasRecipient: boolean;
  amount: number;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const [isProcessing, setIsProcessing] = useState(false);
  const submittingRef = useRef(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isPaymentComplete, setIsPaymentComplete] = useState(false);
  const [paymentFieldError, setPaymentFieldError] = useState<string | null>(
    null,
  );

  useEffect(() => {
    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        submittingRef.current = false;
        setIsProcessing(false);
      }
    };
    window.addEventListener("pageshow", handlePageShow);
    return () => window.removeEventListener("pageshow", handlePageShow);
  }, []);

  const handlePaymentChange = (event: StripePaymentElementChangeEvent) => {
    setIsPaymentComplete(event.complete);
    setPaymentFieldError(getPaymentElementErrorMessage(event));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (
      !stripe ||
      !elements ||
      submittingRef.current ||
      isProcessing ||
      !isPaymentComplete
    ) {
      return;
    }

    submittingRef.current = true;
    setIsProcessing(true);
    setErrorMessage(null);
    let completed = false;

    try {
      const { error: submitError } = await elements.submit();
      if (submitError) {
        setErrorMessage(
          submitError.message || "An error occurred during payment.",
        );
        return;
      }

      const { error, paymentIntent } = await stripe.confirmPayment({
        elements,
        confirmParams: {
          return_url: `${window.location.origin}/gift-cards`,
        },
        redirect: "if_required",
      });

      if (error) {
        setErrorMessage(error.message || "An error occurred during payment.");
      } else if (paymentIntent?.status === "processing") {
        completed = true;
        onProcessing();
        return;
      } else if (paymentIntent?.status === "succeeded") {
        completed = true;
        onSuccess();
        return;
      } else {
        setErrorMessage(
          "Your payment requires additional confirmation. Please try again.",
        );
      }
    } catch (err) {
      console.error("Gift card payment error:", err);
      setErrorMessage(
        "Unable to complete payment right now. Please check your connection and try again.",
      );
    } finally {
      if (!completed) {
        submittingRef.current = false;
        setIsProcessing(false);
      }
    }
  };

  const submitDisabled = !stripe || isProcessing || !isPaymentComplete;

  const completePurchaseDisabledHint = (): string => {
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

  const completePurchaseButtonClass =
    "h-9 sm:h-10 rounded-lg w-full sm:w-auto px-5 text-sm font-semibold bg-green-600 enabled:hover:bg-green-700 text-white cursor-pointer transition-colors disabled:bg-gray-300 disabled:text-gray-500 disabled:opacity-100 disabled:cursor-not-allowed";

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <div className="bg-green-50 border border-green-200 rounded-lg p-4 text-sm text-green-800 font-medium">
        <p>
          {hasRecipient
            ? "Both you and the recipient will receive an email with a code to activate this gift card."
            : "You will receive an email with a code to activate this gift card."}
        </p>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="h-5 w-5 shrink-0 text-red-600 mt-0.5" />
            <div className="min-w-0 flex-1 space-y-1">
              <p className="font-semibold text-red-900">Payment Issue</p>
              <p>{errorMessage}</p>
            </div>
          </div>
        </div>
      )}

      <div className="bg-white p-3 sm:p-6 rounded-lg border border-gray-200 shadow-sm">
        <div className="flex justify-between items-center gap-3 mb-4 pb-4 border-b border-gray-100">
          <div className="min-w-0">
            <h3 className="text-base sm:text-lg font-semibold flex items-center gap-2">
              <Lock className="w-4 h-4 text-green-600 shrink-0" />
              Secure Payment
            </h3>
            <p className="text-xs sm:text-sm text-gray-500 mt-1">
              You are purchasing a ${formatPrice(amount)} gift card
            </p>
          </div>
          <div className="text-right shrink-0 whitespace-nowrap">
            <p className="text-[11px] sm:text-xs text-gray-500 font-medium uppercase tracking-wider mb-1">
              Total Due
            </p>
            <p className="text-xl sm:text-2xl font-bold text-green-700 tabular-nums">
              ${formatPrice(amount)}
            </p>
          </div>
        </div>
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
          Back to Details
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
                      className={`${completePurchaseButtonClass} pointer-events-none cursor-not-allowed`}
                    >
                      {isProcessing ? (
                        <>
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                          Processing...
                        </>
                      ) : (
                        "Complete Purchase"
                      )}
                    </Button>
                  </span>
                </TooltipTrigger>
                <TooltipContent
                  side="bottom"
                  sideOffset={8}
                  className="max-w-xs text-left text-xs leading-snug bg-gray-900 text-white border-gray-800"
                >
                  {completePurchaseDisabledHint()}
                </TooltipContent>
              </Tooltip>
            ) : (
              <Button
                type="submit"
                size="sm"
                className={completePurchaseButtonClass}
              >
                Complete Purchase
              </Button>
            )}
          </TooltipProvider>
        </div>
      </div>
      {submitDisabled && !isProcessing && (
        <p className="text-xs text-gray-500 text-center sm:hidden">
          {completePurchaseDisabledHint()}
        </p>
      )}
    </form>
  );
}

// ============================================
// STEP 3: Success Screen
// ============================================
function SuccessScreen({
  code,
  amount,
  paymentIntentId,
  paymentIntentClientSecret,
  initiallyActivated = false,
  onBuyAnother,
}: {
  code: string;
  amount: number;
  paymentIntentId?: string;
  paymentIntentClientSecret?: string;
  initiallyActivated?: boolean;
  onBuyAnother: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [isActivated, setIsActivated] = useState(initiallyActivated);
  const [pollTimedOut, setPollTimedOut] = useState(false);
  const [pollRun, setPollRun] = useState(0);

  useEffect(() => {
    if (isActivated || !paymentIntentId || !paymentIntentClientSecret) return;
    let cancelled = false;
    let attempts = 0;
    const maxAttempts = 8;
    let timer: ReturnType<typeof setTimeout> | null = null;
    setPollTimedOut(false);

    const pollActivation = async () => {
      if (cancelled) return;
      attempts++;
      try {
        const res = await verifyGiftCardPurchase(
          paymentIntentId,
          paymentIntentClientSecret,
        );
        if (cancelled) return;
        if (res.activated) {
          setIsActivated(true);
          setPollTimedOut(false);
          return;
        }
      } catch {
        // ignore transient poll errors
      }
      if (!cancelled) {
        if (attempts < maxAttempts) {
          timer = setTimeout(() => void pollActivation(), 1500);
        } else {
          setPollTimedOut(true);
        }
      }
    };

    timer = setTimeout(() => void pollActivation(), 800);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [isActivated, paymentIntentId, paymentIntentClientSecret, pollRun]);

  const formattedCode = `${code.slice(0, 4)}-${code.slice(4, 8)}-${code.slice(8, 12)}`;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(formattedCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard unavailable (e.g., insecure context or denied permission)
    }
  };

  return (
    <div className="text-center space-y-6 py-6 sm:py-8">
      <div>
        <h2 className="text-2xl sm:text-3xl font-bold text-gray-900 mb-2 tracking-tight">
          Gift Card Purchased!
        </h2>
        <p className="text-sm sm:text-base text-gray-600 max-w-md mx-auto">
          {isActivated
            ? "Your gift card is active and ready to use. A confirmation email has been sent with your code."
            : pollTimedOut
              ? "Your payment succeeded, and activation is taking a little longer than usual. Your code will be emailed shortly — you can also check again below or call (248) 563-3561."
              : "Your payment is confirmed and your gift card is activating now — it will be ready to redeem within moments and emailed to you shortly."}
        </p>
        {!isActivated && pollTimedOut && (
          <div className="mt-3">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setPollRun((r) => r + 1)}
              className="h-9 rounded-lg border border-gray-300 px-4 text-xs sm:text-sm font-medium text-gray-700 enabled:hover:bg-gray-50 enabled:hover:text-gray-900 cursor-pointer"
            >
              Check Status Again
            </Button>
          </div>
        )}
      </div>

      <div className="max-w-sm mx-auto">
        <div className="bg-gradient-to-br from-[hsl(var(--golf-green-dark))] to-[hsl(var(--golf-green))] rounded-xl p-5 sm:p-6 text-center shadow-lg relative overflow-hidden">
          {/* Decorative Accent Bar */}
          <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-transparent via-[hsl(var(--golf-orange))] to-transparent opacity-80" />

          <p className="relative z-10 m-0 text-white/80 text-[11px] uppercase tracking-[0.16em] mb-2 font-medium">
            Gift Card Code
          </p>

          <div className="relative z-10 flex items-center justify-center gap-2 mb-4">
            <span className="text-lg sm:text-2xl font-mono font-semibold tracking-wider text-white whitespace-nowrap">
              {formattedCode}
            </span>
            <button
              type="button"
              onClick={handleCopy}
              aria-label={copied ? "Gift card code copied" : "Copy gift card code"}
              className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 border border-white/20 transition-colors cursor-pointer shrink-0"
              title={copied ? "Copied!" : "Copy code"}
            >
              {copied ? (
                <Check className="w-4 h-4 text-green-300" />
              ) : (
                <Copy className="w-4 h-4 text-white/90" />
              )}
            </button>
          </div>

          <div className="relative z-10 inline-block bg-white/10 backdrop-blur-md border border-white/20 rounded-lg px-5 py-1.5 shadow-inner">
            <p className="m-0 text-white text-xl sm:text-2xl font-bold tracking-tight">
              ${formatPrice(amount.toString())}
            </p>
          </div>
        </div>
      </div>

      <p className="text-sm text-gray-500 max-w-md mx-auto leading-relaxed">
        Use this code at checkout to apply it as a credit toward any program or
        private lesson.
      </p>

      <div className="flex flex-col sm:flex-row gap-2.5 justify-center items-center pt-1">
        <Button
          asChild
          size="sm"
          className="w-full sm:w-auto h-10 rounded-lg px-5 text-sm font-semibold bg-green-600 hover:bg-green-700 text-white shadow-sm"
        >
          <Link href="/calendar">Browse Schedule</Link>
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onBuyAnother}
          className="w-full sm:w-auto h-10 rounded-lg border border-gray-300 px-4 text-sm font-medium text-gray-700 enabled:hover:bg-gray-50 enabled:hover:text-gray-900 cursor-pointer"
        >
          Buy Another Gift Card
        </Button>
      </div>
    </div>
  );
}

// ============================================
// MAIN CLIENT COMPONENT
// ============================================
export default function GiftCardPurchaseClient() {
  const [formData, setFormData] = useState<GiftCardFormData>({
    amount: null,
    customAmount: "",
    name: "",
    email: "",
    recipientEmail: "",
    isForSomeoneElse: false,
  });
  const [step, setStep] = useState<1 | 2 | 3 | "processing">(1);
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [pendingGiftCardId, setPendingGiftCardId] = useState<string | undefined>(undefined);
  const [pendingPaymentIntentId, setPendingPaymentIntentId] = useState<string | undefined>(undefined);
  const [completedPaymentIntentId, setCompletedPaymentIntentId] = useState<string | undefined>(undefined);
  const [completedClientSecret, setCompletedClientSecret] = useState<string | undefined>(undefined);
  const [giftCardCode, setGiftCardCode] = useState("");
  const [giftCardActivated, setGiftCardActivated] = useState(false);
  const [purchaseAmount, setPurchaseAmount] = useState(0);
  const [isCreating, setIsCreating] = useState(false);
  const [isVerifyingRedirect, setIsVerifyingRedirect] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasRecipient, setHasRecipient] = useState(false);

  // Handle return from Stripe redirect-based payment methods (3DS, Cash App Pay, Klarna, Link, etc.)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const paymentIntentId = params.get("payment_intent");
    const paymentIntentClientSecret = params.get("payment_intent_client_secret");
    if (!paymentIntentId) return;

    if (!paymentIntentClientSecret) {
      setError("Could not verify your payment link. Please check your email for your gift card code.");
      window.history.replaceState({}, "", "/gift-cards");
      return;
    }

    let cancelled = false;
    setIsVerifyingRedirect(true);
    setError(null);

    verifyGiftCardPurchase(paymentIntentId, paymentIntentClientSecret)
      .then((res) => {
        if (cancelled) return;
        if (res.status === "succeeded" && res.code) {
          setCompletedPaymentIntentId(paymentIntentId);
          setCompletedClientSecret(paymentIntentClientSecret);
          setGiftCardCode(res.code);
          setGiftCardActivated(Boolean(res.activated));
          setPurchaseAmount(res.amount || 0);
          setStep(3);
        } else if (res.status === "processing") {
          setPurchaseAmount(res.amount || 0);
          setStep("processing");
        } else {
          setError(res.error || "Payment was not completed. Please try again.");
          setStep(1);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError("Could not verify your payment. Please check your email for confirmation.");
          setStep(1);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsVerifyingRedirect(false);
          window.history.replaceState({}, "", "/gift-cards");
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const stepOneSubmittingRef = useRef(false);

  const handleStepOneComplete = async (data: {
    amount: number;
    name: string;
    email: string;
    recipientEmail?: string;
  }) => {
    if (stepOneSubmittingRef.current) return;
    stepOneSubmittingRef.current = true;
    setIsCreating(true);
    setError(null);

    try {
      const result = await purchaseGiftCard({
        amount: data.amount,
        purchaserName: data.name,
        purchaserEmail: data.email,
        recipientEmail: data.recipientEmail,
        previousGiftCardId: pendingGiftCardId,
        previousPaymentIntentId: pendingPaymentIntentId,
      });

      if ("error" in result && result.error) {
        setError(result.error);
        return;
      }

      if (result.clientSecret && result.code) {
        setClientSecret(result.clientSecret);
        setPendingGiftCardId(result.giftCardId);
        setPendingPaymentIntentId(result.paymentIntentId);
        setGiftCardCode(result.code);
        setPurchaseAmount(data.amount);
        setHasRecipient(!!data.recipientEmail);
        setStep(2);
      } else {
        setError("Unable to initialize payment right now. Please try again.");
      }
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      stepOneSubmittingRef.current = false;
      setIsCreating(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#f9fafc]">
      {/* Visual Image Banner */}
      <div className="relative w-full h-[280px] sm:h-[380px] md:h-[480px] lg:h-[560px] max-h-[656px] bg-neutral-900 overflow-hidden flex items-center justify-center">
        <div className="relative h-full w-auto max-w-full overflow-hidden flex items-center justify-center">
          <Image
            src={PROGRAM_IMAGES.golfGift}
            alt="Toski Golf Academy - The Gift of Golf"
            width={986}
            height={656}
            priority
            className="h-full w-auto max-w-full object-contain mx-auto"
          />
          {/* Edge gradients to blend smoothly into the background */}
          <div className="hidden sm:block absolute inset-y-0 left-0 w-24 bg-gradient-to-r from-neutral-900 to-transparent pointer-events-none" />
          <div className="hidden sm:block absolute inset-y-0 right-0 w-24 bg-gradient-to-l from-neutral-900 to-transparent pointer-events-none" />
          <div className="absolute inset-x-0 top-0 h-8 bg-gradient-to-b from-neutral-900/40 to-transparent pointer-events-none" />
          <div className="absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-neutral-900/40 to-transparent pointer-events-none" />
        </div>
      </div>

      {/* Main Content */}
      <div className="relative z-10 mx-auto max-w-2xl px-4 py-8 sm:py-12 pb-24">
        {/* Title and Intro Text */}
        <div className="mb-8 text-center">
          <h1 className="mb-3 text-3xl font-bold tracking-tight text-gray-900 sm:text-4xl">
            Gift Cards
          </h1>
          <p className="mx-auto max-w-xl text-base text-gray-600 sm:text-lg leading-relaxed">
            The perfect gift for golfers of all skill levels. Redeemable for any
            program or private lesson at Toski Golf Academy.
          </p>
        </div>

        <Card className="mx-auto max-w-2xl shadow-xl border border-gray-100 overflow-hidden ring-1 ring-black/5 rounded-2xl bg-white">
          {/* Step Indicator */}
          {(step === 1 || step === 2) && (
            <div className="bg-gray-50 px-6 py-4 border-b">
              <div className="flex items-center gap-3">
                {[1, 2].map((s) => (
                  <div key={s} className="flex items-center gap-2">
                    <div
                      className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-semibold transition-all ${
                        step >= s
                          ? "bg-green-600 text-white"
                          : "bg-gray-200 text-gray-500"
                      }`}
                    >
                      {step > s ? <Check className="w-4 h-4" /> : s}
                    </div>
                    <span
                      className={`text-sm font-medium ${
                        step >= s ? "text-gray-900" : "text-gray-400"
                      }`}
                    >
                      {s === 1 ? "Details" : "Payment"}
                    </span>
                    {s < 2 && (
                      <div className="w-12 h-0.5 bg-gray-200 mx-1">
                        <div
                          className={`h-full transition-all ${
                            step > s
                              ? "bg-green-600 w-full"
                              : "w-0"
                          }`}
                        />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          <CardContent className="p-4 sm:p-8">
            {error && (
              <div className="mb-6 p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
                {error}
              </div>
            )}

            {(isCreating || isVerifyingRedirect) && (
              <div className="flex items-center justify-center py-12">
                <div className="flex flex-col items-center gap-3">
                  <span className="w-8 h-8 border-3 border-[hsl(var(--golf-orange))] border-t-transparent rounded-full animate-spin" />
                  <p className="text-sm text-gray-500">
                    {isVerifyingRedirect
                      ? "Verifying your gift card payment..."
                      : "Setting up your gift card..."}
                  </p>
                </div>
              </div>
            )}

            {!isCreating && !isVerifyingRedirect && step === 1 && (
              <StepOne onNext={handleStepOneComplete} formData={formData} setFormData={setFormData} />
            )}

            {!isVerifyingRedirect && step === 2 && clientSecret && (
              <Elements
                stripe={stripePromise}
                options={{
                  clientSecret,
                  appearance: { theme: "stripe" },
                }}
              >
                <PaymentForm
                  onSuccess={() => {
                    setCompletedPaymentIntentId(pendingPaymentIntentId);
                    setCompletedClientSecret(clientSecret || undefined);
                    setGiftCardActivated(false);
                    setPendingGiftCardId(undefined);
                    setPendingPaymentIntentId(undefined);
                    setStep(3);
                  }}
                  onProcessing={() => {
                    setPendingGiftCardId(undefined);
                    setPendingPaymentIntentId(undefined);
                    setStep("processing");
                  }}
                  onBack={() => {
                    setStep(1);
                    setClientSecret(null);
                  }}
                  hasRecipient={hasRecipient}
                  amount={purchaseAmount}
                />
              </Elements>
            )}

            {step === "processing" && (
              <div className="text-center space-y-4 py-6">
                <div className="w-16 h-16 rounded-full bg-amber-100 flex items-center justify-center mx-auto">
                  <Mail className="w-8 h-8 text-amber-700" />
                </div>
                <h2 className="text-2xl font-bold text-gray-900">
                  Payment Processing
                </h2>
                <p className="text-gray-600 max-w-md mx-auto">
                  Your payment is currently processing with your bank. As soon as it
                  clears, your gift card will be activated and your code will be
                  emailed automatically.
                </p>
                <div className="pt-2">
                  <Button
                    asChild
                    size="sm"
                    className="h-10 rounded-lg px-5 text-sm font-semibold bg-green-600 hover:bg-green-700 text-white shadow-sm"
                  >
                    <Link href="/">Return to Home</Link>
                  </Button>
                </div>
              </div>
            )}

            {step === 3 && (
              <SuccessScreen
                code={giftCardCode}
                amount={purchaseAmount}
                paymentIntentId={completedPaymentIntentId}
                paymentIntentClientSecret={completedClientSecret}
                initiallyActivated={giftCardActivated}
                onBuyAnother={() => {
                  setStep(1);
                  setClientSecret(null);
                  setPendingGiftCardId(undefined);
                  setPendingPaymentIntentId(undefined);
                  setCompletedPaymentIntentId(undefined);
                  setCompletedClientSecret(undefined);
                  setGiftCardActivated(false);
                  setGiftCardCode("");
                  setFormData({
                    amount: null,
                    customAmount: "",
                    name: "",
                    email: "",
                    isForSomeoneElse: false,
                    recipientEmail: "",
                  });
                }}
              />
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
