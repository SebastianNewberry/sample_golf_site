"use client";

import React, { useRef, useState } from "react";
import { Tag, Gift, Loader2, XIcon } from "lucide-react";
import { formatGiftCardCode, formatPrice } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { validateDiscountCode } from "@/app/actions/gift-cards";
import {
  MAX_GIFT_CARDS,
  useCart,
  type AppliedDiscount,
} from "./CartContext";

export function DiscountSection({ disabled = false }: { disabled?: boolean }) {
  const {
    appliedPromo,
    appliedGiftCards,
    giftCardAllocations,
    finalTotal,
    applyDiscount,
    removeDiscount,
  } = useCart();
  const [showDiscountInput, setShowDiscountInput] = useState(false);
  const [discountTypeTab, setDiscountTypeTab] = useState<"promo" | "gift_card">("promo");
  const [discountCode, setDiscountCode] = useState("");
  const [discountError, setDiscountError] = useState("");
  const [isApplyingDiscount, setIsApplyingDiscount] = useState(false);

  // One promo code + up to MAX_GIFT_CARDS gift cards (while a balance remains to pay)
  const remainingToPay = finalTotal > 0 && finalTotal < 0.5 ? 0 : finalTotal;
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;
  const appliedPromoRef = useRef(appliedPromo);
  appliedPromoRef.current = appliedPromo;
  const appliedGiftCardsRef = useRef(appliedGiftCards);
  appliedGiftCardsRef.current = appliedGiftCards;
  const remainingToPayRef = useRef(remainingToPay);
  remainingToPayRef.current = remainingToPay;
  const isLocked = disabled || isApplyingDiscount;
  const canAddPromo = !appliedPromo;
  const canAddGiftCard =
    appliedGiftCards.length < MAX_GIFT_CARDS && remainingToPay > 0;
  const activeTab: "promo" | "gift_card" =
    discountTypeTab === "promo" && !canAddPromo
      ? "gift_card"
      : discountTypeTab === "gift_card" && !canAddGiftCard
        ? "promo"
        : discountTypeTab;

  const hasAnyApplied = Boolean(appliedPromo) || appliedGiftCards.length > 0;
  const giftCardUsedById = new Map(
    giftCardAllocations.map((entry) => [entry.card.discountId, entry.amount]),
  );

  const switchTab = (tab: "promo" | "gift_card") => {
    setDiscountTypeTab(tab);
    setDiscountCode("");
    setDiscountError("");
  };

  const handleApplyDiscount = async () => {
    if (disabled || isApplyingDiscount) return;
    const rawCode =
      activeTab === "gift_card"
        ? discountCode.replace(/-/g, "").trim()
        : discountCode.trim();
    if (!rawCode) return;
    if (activeTab === "gift_card") {
      if (rawCode.length < 12) return;
      const normalized = rawCode.toUpperCase();
      if (
        appliedGiftCards.some(
          (g) => g.code.replace(/-/g, "").toUpperCase() === normalized,
        )
      ) {
        setDiscountError("This gift card is already applied.");
        return;
      }
      if (appliedGiftCards.length >= MAX_GIFT_CARDS) {
        setDiscountError(`You can use up to ${MAX_GIFT_CARDS} gift cards on one order.`);
        return;
      }
    }
    setIsApplyingDiscount(true);
    setDiscountError("");

    try {
      const result = await validateDiscountCode(rawCode);
      // Re-check live disabled state & live discounts after async validation
      // so mid-flight checkout submission or cross-tab discount changes aren't overwritten.
      if (disabledRef.current) return;
      if (result.valid && result.type) {
        const liveGiftCards = appliedGiftCardsRef.current;
        const livePromo = appliedPromoRef.current;
        const liveRemaining = remainingToPayRef.current;
        if (result.type === "gift_card") {
          const normalizedCode = (result.code || rawCode)
            .replace(/-/g, "")
            .toUpperCase();
          if (
            liveGiftCards.some(
              (g) => g.code.replace(/-/g, "").toUpperCase() === normalizedCode,
            )
          ) {
            setDiscountError("This gift card is already applied.");
            return;
          }
          if (liveGiftCards.length >= MAX_GIFT_CARDS) {
            setDiscountError(
              `You can use up to ${MAX_GIFT_CARDS} gift cards on one order.`,
            );
            return;
          }
          if (liveRemaining <= 0) {
            setDiscountError(
              "Your order total is already $0.00 — no additional gift card is needed.",
            );
            return;
          }
        } else if (result.type === "promo" && livePromo) {
          setDiscountError(
            "A promo code is already applied. Remove it first to use a different one.",
          );
          return;
        }

        applyDiscount({
          type: result.type,
          discountId: result.discountId!,
          code: result.code!,
          discountType: result.discountType!,
          discountValue: result.discountValue!,
          balance: result.type === "gift_card" ? result.balance : undefined,
        });
        setDiscountCode("");
        setShowDiscountInput(false);
      } else {
        setDiscountError(result.error || "Invalid code");
      }
    } catch {
      setDiscountError("Failed to validate code. Please try again.");
    } finally {
      setIsApplyingDiscount(false);
    }
  };

  const handleRemoveDiscount = (
    type: AppliedDiscount["type"],
    discountId?: string,
  ) => {
    if (disabled) return;
    removeDiscount(type, discountId);
    setDiscountCode("");
    setDiscountError("");
  };

  return (
    <div className="w-full space-y-2">
      {appliedPromo && (
        <div className="flex items-center justify-between gap-2 bg-gray-100 rounded-lg px-3 py-2">
          <div className="flex items-start gap-2 min-w-0">
            <Tag className="w-4 h-4 text-gray-500 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div className="text-sm font-semibold text-gray-700 break-all">
                {appliedPromo.code}
              </div>
              <div className="text-xs text-gray-500">
                {appliedPromo.discountType === "percentage"
                  ? `${appliedPromo.discountValue}% off`
                  : `$${formatPrice(appliedPromo.discountValue)} off`}
              </div>
            </div>
          </div>
          <button
            type="button"
            disabled={disabled}
            onClick={() => handleRemoveDiscount("promo")}
            aria-label="Remove promo code"
            className="p-2 -mr-1 rounded-full enabled:hover:bg-gray-200 transition-colors shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <XIcon className="w-3.5 h-3.5 text-gray-500" />
          </button>
        </div>
      )}

      {appliedGiftCards.map((card) => {
        const usedAmount = giftCardUsedById.get(card.discountId) ?? 0;
        const statusText =
          usedAmount <= 0
            ? `$${formatPrice(card.discountValue)} balance · Not needed ($0.00 used)`
            : usedAmount >= card.discountValue
              ? `Using full $${formatPrice(card.discountValue)} balance`
              : `Using $${formatPrice(usedAmount)} of $${formatPrice(card.discountValue)} balance`;

        return (
          <div
            key={card.discountId}
            className="flex items-center justify-between gap-2 bg-gray-100 rounded-lg px-3 py-2"
          >
            <div className="flex items-start gap-2 min-w-0">
              <Gift className="w-4 h-4 text-gray-500 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="text-sm font-semibold text-gray-700 font-mono tracking-wide">
                  {formatGiftCardCode(card.code)}
                </div>
                <div className="text-xs text-gray-500">{statusText}</div>
              </div>
            </div>
            <button
              type="button"
              disabled={disabled}
              onClick={() => handleRemoveDiscount("gift_card", card.discountId)}
              aria-label={`Remove gift card ${formatGiftCardCode(card.code)}`}
              className="p-2 -mr-1 rounded-full enabled:hover:bg-gray-200 transition-colors shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <XIcon className="w-3.5 h-3.5 text-gray-500" />
            </button>
          </div>
        );
      })}

      {(canAddPromo || canAddGiftCard) && (
        <div>
          {!showDiscountInput ? (
            <button
              type="button"
              disabled={disabled}
              onClick={() => setShowDiscountInput(true)}
              className="py-1.5 text-sm text-[hsl(var(--golf-orange))] enabled:hover:text-[hsl(var(--golf-orange))]/80 font-medium transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {!hasAnyApplied
                ? "Have a gift card or promo code?"
                : canAddPromo && canAddGiftCard
                  ? "Add a promo code or another gift card"
                  : canAddGiftCard
                    ? appliedGiftCards.length > 0
                      ? "Add another gift card"
                      : "Add a gift card"
                    : "Add a promo code"}
            </button>
          ) : (
            <div className="space-y-4">
              {/* Tab switcher: only the kinds not applied yet */}
              {canAddPromo && canAddGiftCard && (
                <div className="flex p-1 bg-gray-100 rounded-lg">
                  <button
                    type="button"
                    disabled={isLocked}
                    onClick={() => switchTab("promo")}
                    className={`cursor-pointer flex-1 flex items-center justify-center gap-1.5 py-1.5 text-xs font-medium rounded-md transition-all disabled:opacity-50 disabled:cursor-not-allowed ${
                      activeTab === "promo"
                        ? "bg-white text-gray-900 shadow-sm"
                        : "text-gray-500 enabled:hover:text-gray-700"
                    }`}
                  >
                    <Tag className="w-3.5 h-3.5" />
                    Promo Code
                  </button>
                  <button
                    type="button"
                    disabled={isLocked}
                    onClick={() => switchTab("gift_card")}
                    className={`cursor-pointer flex-1 flex items-center justify-center gap-1.5 py-1.5 text-xs font-medium rounded-md transition-all disabled:opacity-50 disabled:cursor-not-allowed ${
                      activeTab === "gift_card"
                        ? "bg-white text-gray-900 shadow-sm"
                        : "text-gray-500 enabled:hover:text-gray-700"
                    }`}
                  >
                    <Gift className="w-3.5 h-3.5" />
                    Gift Card
                  </button>
                </div>
              )}

              <div className="space-y-3 max-w-full min-w-0">
                {activeTab === "promo" ? (
                  <div className="flex gap-2 w-full">
                    <Input
                      type="text"
                      disabled={isLocked}
                      value={discountCode}
                      onChange={(e) => {
                        setDiscountCode(e.target.value.toUpperCase());
                        setDiscountError("");
                      }}
                      placeholder="Enter promo code"
                      className="flex-1 uppercase tracking-wider min-w-0 bg-background focus-visible:ring-2 focus-visible:ring-[hsl(var(--golf-orange))]/50 focus-visible:border-[hsl(var(--golf-orange))]"
                      onKeyDown={(e) => e.key === "Enter" && handleApplyDiscount()}
                    />
                  </div>
                ) : (
                  <div className="w-full">
                    <Input
                      type="text"
                      disabled={isLocked}
                      value={formatGiftCardCode(discountCode)}
                      onChange={(e) => {
                        // Strip dashes, keep only alphanumeric, max 12 raw chars
                        const raw = e.target.value.replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 12);
                        setDiscountCode(raw);
                        setDiscountError("");
                      }}
                      placeholder="XXXX-XXXX-XXXX"
                      className="w-full uppercase tracking-[0.25em] font-mono text-center bg-background focus-visible:ring-2 focus-visible:ring-[hsl(var(--golf-orange))]/50 focus-visible:border-[hsl(var(--golf-orange))]"
                      onKeyDown={(e) => e.key === "Enter" && handleApplyDiscount()}
                    />
                    <p className="text-[10px] text-gray-400 text-center mt-1">
                      12-character gift card code
                    </p>
                  </div>
                )}

                <div className="flex flex-col gap-2">
                  <Button
                    size="sm"
                    onClick={handleApplyDiscount}
                    disabled={
                      isLocked ||
                      !discountCode.trim() ||
                      (activeTab === "gift_card" && discountCode.length < 12)
                    }
                    className="bg-[hsl(var(--golf-orange))] enabled:hover:bg-[hsl(var(--golf-orange))]/90 text-xs w-full cursor-pointer"
                  >
                    {isApplyingDiscount ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      `Apply ${activeTab === "promo" ? "Promo Code" : "Gift Card"}`
                    )}
                  </Button>

                  {discountError && (
                    <p className="text-xs text-red-600 text-center">{discountError}</p>
                  )}

                  <button
                    type="button"
                    disabled={isLocked}
                    onClick={() => {
                      setShowDiscountInput(false);
                      setDiscountCode("");
                      setDiscountError("");
                    }}
                    className="text-xs text-gray-400 enabled:hover:text-gray-600 text-center py-1 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
