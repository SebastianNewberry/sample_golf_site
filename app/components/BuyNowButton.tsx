"use client";

import React, { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { checkSessionAvailability } from "@/app/actions/cart";
import { useCart } from "@/app/components/cart/CartContext";
import { cn } from "@/lib/utils";

interface BuyNowButtonProps {
  programId: string;
  programSessionId?: string;
  registrationType: "adult" | "junior";
  price: number;
  quantity?: number;
  className?: string;
  size?: "default" | "sm" | "lg" | "icon";
  children?: React.ReactNode;
  disabled?: boolean;
  /** Optional shared synchronous lock across sibling Add to Cart / Buy Now buttons. */
  sharedLockRef?: React.MutableRefObject<boolean>;
  onBusyChange?: (busy: boolean) => void;
  onAvailabilityRefresh?: () => void;
}

export function BuyNowButton({
  programId,
  programSessionId,
  registrationType,
  price,
  className = "",
  size = "default",
  children,
  disabled = false,
  quantity = 1,
  sharedLockRef,
  onBusyChange,
  onAvailabilityRefresh,
}: BuyNowButtonProps) {
  const [isLoading, setIsLoading] = useState(false);
  const submittingRef = useRef(false);
  const router = useRouter();
  const { addItem, items, isAddingToCart } = useCart();

  useEffect(() => {
    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        submittingRef.current = false;
        if (sharedLockRef) sharedLockRef.current = false;
        onBusyChange?.(false);
        setIsLoading(false);
      }
    };
    window.addEventListener("pageshow", handlePageShow);
    return () => window.removeEventListener("pageshow", handlePageShow);
  }, [sharedLockRef, onBusyChange]);

  const handleBuyNow = async () => {
    if (
      disabled ||
      isLoading ||
      isAddingToCart ||
      submittingRef.current ||
      sharedLockRef?.current
    ) {
      return;
    }

    submittingRef.current = true;
    if (sharedLockRef) sharedLockRef.current = true;
    onBusyChange?.(true);
    setIsLoading(true);
    let didRedirect = false;

    try {
      // If adding a specific session, check capacity
      const addQuantity = Math.max(1, Math.floor(quantity));

      if (programSessionId) {
        const availability = await checkSessionAvailability(programSessionId);

        if (!availability.success) {
          alert("Failed to check availability");
          setIsLoading(false);
          return;
        }

        const { available, remaining, reason } = availability;

        const inCartQuantity = items
          .filter((item) => item.programSessionId === programSessionId)
          .reduce((sum, item) => sum + item.quantity, 0);

        const maxCanAdd = (remaining ?? 0) - inCartQuantity;

        if (!available || maxCanAdd <= 0 || addQuantity > maxCanAdd) {
          alert(
            !available && reason
              ? reason
              : maxCanAdd <= 0
                ? "Sorry, no more spots available."
                : `Only ${maxCanAdd} ${maxCanAdd === 1 ? "spot is" : "spots are"} available.`,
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
        didRedirect = true;
        router.push("/cart");
      } else {
        console.error("Failed to add to cart:", result.error);
        alert(result.error || "Failed to proceed to checkout. Please try again.");
        onAvailabilityRefresh?.();
        router.refresh();
      }
    } catch (error) {
      console.error("Error during buy now:", error);
      alert("An error occurred. Please try again.");
    } finally {
      if (!didRedirect) {
        submittingRef.current = false;
        if (sharedLockRef) sharedLockRef.current = false;
        onBusyChange?.(false);
        setIsLoading(false);
      }
    }
  };

  return (
    <Button
      onClick={handleBuyNow}
      disabled={isLoading || isAddingToCart || disabled}
      className={cn(
        className,
        (isLoading || isAddingToCart) &&
          "bg-gray-200 text-gray-400 shadow-none disabled:opacity-100 cursor-not-allowed",
      )}
      size={size}
      variant="default"
    >
      {children || "Buy Now"}
    </Button>
  );
}
