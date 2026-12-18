"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useCart } from "@/app/components/cart/CartContext";
import { checkSessionAvailability } from "@/app/actions/cart";
import { cn } from "@/lib/utils";

interface AddToCartButtonProps {
  programId: string;
  programSessionId?: string;
  registrationType: "adult" | "junior";
  price: number;
  quantity?: number;
  className?: string;
  variant?: "default" | "outline";
  size?: "default" | "sm" | "lg";
  children?: React.ReactNode;
  disabled?: boolean;
  /** Optional callback when added; when provided, suppresses inline confirmation so parent can place it below a button grid. */
  onAdded?: () => void;
  /** Optional shared synchronous lock across sibling Add to Cart / Buy Now buttons. */
  sharedLockRef?: React.MutableRefObject<boolean>;
  onBusyChange?: (busy: boolean) => void;
  onAvailabilityRefresh?: () => void;
}

export function AddToCartButton({
  programId,
  programSessionId,
  registrationType,
  price,
  className = "",
  variant = "default",
  size = "default",
  children,
  disabled = false,
  quantity = 1,
  onAdded,
  sharedLockRef,
  onBusyChange,
  onAvailabilityRefresh,
}: AddToCartButtonProps) {
  const { addItem, items, isAddingToCart } = useCart();
  const router = useRouter();
  const [isAdding, setIsAdding] = useState(false);
  const [showAdded, setShowAdded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submittingRef = useRef(false);
  const successTimer = useRef<number | null>(null);
  const errorTimer = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (successTimer.current) window.clearTimeout(successTimer.current);
      if (errorTimer.current) window.clearTimeout(errorTimer.current);
    };
  }, []);

  const showError = (message: string) => {
    setError(message);
    if (errorTimer.current) window.clearTimeout(errorTimer.current);
    errorTimer.current = window.setTimeout(() => setError(null), 3000);
  };

  const handleAddToCart = async () => {
    if (
      disabled ||
      isAdding ||
      isAddingToCart ||
      submittingRef.current ||
      sharedLockRef?.current
    ) {
      return;
    }
    submittingRef.current = true;
    if (sharedLockRef) sharedLockRef.current = true;
    onBusyChange?.(true);
    setError(null);
    setShowAdded(false);
    setIsAdding(true);

    try {
      const addQuantity = Math.max(1, Math.floor(quantity));

      if (programSessionId) {
        const inCartQuantity = items
          .filter((item) => item.programSessionId === programSessionId)
          .reduce((sum, item) => sum + item.quantity, 0);

        const availability = await checkSessionAvailability(programSessionId);

        if (!availability.success) {
          showError("Failed to check availability");
          return;
        }

        const { available, remaining, reason } = availability;
        const maxCanAdd = (remaining ?? 0) - inCartQuantity;

        if (!available || maxCanAdd <= 0 || addQuantity > maxCanAdd) {
          showError(
            !available && reason
              ? reason
              : maxCanAdd <= 0
                ? "No more spots available"
                : `Only ${maxCanAdd} ${maxCanAdd === 1 ? "spot is" : "spots are"} available`,
          );
          onAvailabilityRefresh?.();
          router.refresh();
          return;
        }
      }

      const result = await addItem({
        programId,
        programSessionId,
        registrationType,
        price,
        quantity: addQuantity,
      });

      if (result.success) {
        if (onAdded) {
          onAdded();
        } else {
          setShowAdded(true);
          if (successTimer.current) window.clearTimeout(successTimer.current);
          successTimer.current = window.setTimeout(
            () => setShowAdded(false),
            3000,
          );
        }
      } else {
        showError(result.error || "Failed to add");
        onAvailabilityRefresh?.();
        router.refresh();
      }
    } catch (err) {
      console.error("Error adding to cart:", err);
      showError("Unable to add to cart right now. Please try again.");
    } finally {
      submittingRef.current = false;
      if (sharedLockRef) sharedLockRef.current = false;
      onBusyChange?.(false);
      setIsAdding(false);
    }
  };

  return (
    <div className="flex flex-col w-full">
      <Button
        onClick={handleAddToCart}
        disabled={disabled || isAdding || isAddingToCart}
        aria-busy={isAdding}
        className={cn(
          variant === "default" && "bg-orange-500 enabled:hover:bg-orange-600",
          className,
          (isAdding || isAddingToCart) &&
            "bg-gray-50 border-gray-200 text-gray-400 shadow-none disabled:opacity-100 cursor-not-allowed",
        )}
        variant={variant}
        size={size}
      >
        {children || "Add to Cart"}
      </Button>
      {showAdded && (
        <div className="mt-2.5 flex items-center justify-center gap-1.5 text-xs font-medium text-green-700 animate-in fade-in slide-in-from-top-1">
          <Check className="h-3.5 w-3.5 shrink-0" />
          <span>Added to cart</span>
          <span className="text-gray-300">·</span>
          <Link
            href="/cart"
            className="underline underline-offset-2 hover:text-green-800"
          >
            View cart
          </Link>
        </div>
      )}
      {error && (
        <p className="text-red-500 text-xs mt-1 text-center font-medium animate-in fade-in slide-in-from-top-1">
          {error}
        </p>
      )}
    </div>
  );
}
