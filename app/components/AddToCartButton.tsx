"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, Check } from "lucide-react";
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
}: AddToCartButtonProps) {
  const { addItem, items } = useCart();
  const [isAdding, setIsAdding] = useState(false);
  const [showAdded, setShowAdded] = useState(false);
  const [error, setError] = useState<string | null>(null);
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
    if (disabled || isAdding) return;
    setError(null);
    setShowAdded(false);
    setIsAdding(true);

    const addQuantity = Math.max(1, Math.floor(quantity));

    if (programSessionId) {
      const inCartQuantity = items
        .filter((item) => item.programSessionId === programSessionId)
        .reduce((sum, item) => sum + item.quantity, 0);

      const availability = await checkSessionAvailability(programSessionId);

      if (!availability.success) {
        setIsAdding(false);
        showError("Failed to check availability");
        return;
      }

      const { available, remaining } = availability;
      const maxCanAdd = (remaining ?? 0) - inCartQuantity;

      if (!available || maxCanAdd <= 0 || addQuantity > maxCanAdd) {
        setIsAdding(false);
        showError(
          maxCanAdd <= 0
            ? "No more spots available"
            : `Only ${maxCanAdd} ${maxCanAdd === 1 ? "spot is" : "spots are"} available`,
        );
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

    setIsAdding(false);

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
    }
  };

  return (
    <div className="flex flex-col w-full">
      <Button
        onClick={handleAddToCart}
        disabled={disabled || isAdding}
        aria-busy={isAdding}
        className={cn(
          variant === "default" && "bg-orange-500 enabled:hover:bg-orange-600",
          className,
          isAdding &&
            "bg-gray-50 border-gray-200 text-gray-400 shadow-none disabled:opacity-100 cursor-not-allowed",
        )}
        variant={variant}
        size={size}
      >
        {children || "Add to Cart"}
      </Button>
      {showAdded && (
        <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-green-200 bg-green-50/80 px-3 py-1.5 text-xs animate-in fade-in slide-in-from-top-1">
          <span className="flex items-center gap-1.5 font-medium text-green-800">
            <Check className="h-3.5 w-3.5 text-green-600 shrink-0" />
            Added to cart
          </span>
          <Link
            href="/cart"
            className="inline-flex items-center gap-1 font-semibold text-green-700 hover:text-green-900 transition-colors shrink-0"
          >
            View Cart
            <ArrowRight className="h-3 w-3" />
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
