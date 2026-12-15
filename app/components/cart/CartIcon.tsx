"use client";

import React, { useState, useEffect, useLayoutEffect, useRef, useCallback } from "react";
import Link from "next/link";
import { ShoppingCart } from "lucide-react";
import { usePathname } from "next/navigation";
import { useCart } from "./CartContext";
import { motion } from "motion/react";
import { CartPopup } from "./CartPopup";

interface CartIconProps {
  /** When true, clicking always navigates straight to /cart with no hover/tap preview popup. */
  disablePopup?: boolean;
  onNavigate?: () => void;
}

export function CartIcon({ disablePopup = false, onNavigate }: CartIconProps) {
  const { itemCount, isLoading, cartAnimationTrigger } = useCart();
  const [isHovered, setIsHovered] = useState(false);
  const [isMobileTapped, setIsMobileTapped] = useState(false);
  const [autoShow, setAutoShow] = useState(false);
  const [isShaking, setIsShaking] = useState(false);
  const [popupLeft, setPopupLeft] = useState<number | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const popupWrapperRef = useRef<HTMLDivElement>(null);
  const autoShowTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const prevTriggerRef = useRef<number | null>(null);
  const pathname = usePathname();

  const isCartPage = pathname === "/cart";

  // Close all popup states when route changes
  useEffect(() => {
    setIsHovered(false);
    setIsMobileTapped(false);
    setAutoShow(false);
  }, [pathname]);

  // Close mobile popup when tapping outside
  useEffect(() => {
    if (!isMobileTapped) return;

    const handleClickOutside = (e: MouseEvent | TouchEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setIsMobileTapped(false);
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("touchstart", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("touchstart", handleClickOutside);
    };
  }, [isMobileTapped]);

  // Shake + popup only when an item is added — not on mount (e.g. opening mobile nav)
  useEffect(() => {
    if (prevTriggerRef.current === null) {
      prevTriggerRef.current = cartAnimationTrigger;
      return;
    }
    if (cartAnimationTrigger > prevTriggerRef.current) {
      setIsShaking(true);
      if (!disablePopup) {
        setAutoShow(true);

        if (autoShowTimeoutRef.current) clearTimeout(autoShowTimeoutRef.current);
        autoShowTimeoutRef.current = setTimeout(() => {
          setAutoShow(false);
        }, 4000);
      }
    }
    prevTriggerRef.current = cartAnimationTrigger;
  }, [cartAnimationTrigger, disablePopup]);

  // If user hovers while autoShow is active, clear autoShow to let hover take over
  useEffect(() => {
    if (isHovered && autoShow) {
      setAutoShow(false);
      if (autoShowTimeoutRef.current) clearTimeout(autoShowTimeoutRef.current);
    }
  }, [isHovered, autoShow]);

  // Clean up timeout on unmount
  useEffect(() => {
    return () => {
      if (autoShowTimeoutRef.current) clearTimeout(autoShowTimeoutRef.current);
    };
  }, []);

  const isOpen =
    !disablePopup && !isCartPage && (isHovered || isMobileTapped || autoShow);

  // Center popup under the cart icon when there is room; otherwise shift inward
  // to maintain a clean 16px margin from the viewport edges (accounting for scrollbar).
  const updatePopupPosition = useCallback(() => {
    const container = containerRef.current;
    if (!container || typeof window === "undefined") return;

    const EDGE_MARGIN = 16;
    const iconRect = container.getBoundingClientRect();
    const viewportWidth =
      document.documentElement.clientWidth || window.innerWidth;
    const measuredWidth = popupWrapperRef.current?.offsetWidth || 0;
    const popupWidth =
      measuredWidth > 0 ? measuredWidth : Math.min(viewportWidth * 0.9, 400);

    const idealViewportLeft =
      iconRect.left + iconRect.width / 2 - popupWidth / 2;
    const maxViewportLeft = Math.max(
      EDGE_MARGIN,
      viewportWidth - EDGE_MARGIN - popupWidth,
    );
    const clampedViewportLeft = Math.min(
      Math.max(idealViewportLeft, EDGE_MARGIN),
      maxViewportLeft,
    );

    setPopupLeft(Math.round(clampedViewportLeft - iconRect.left));
  }, []);

  useLayoutEffect(() => {
    if (!isOpen) return;
    updatePopupPosition();
    window.addEventListener("resize", updatePopupPosition);
    return () => {
      window.removeEventListener("resize", updatePopupPosition);
    };
  }, [isOpen, itemCount, updatePopupPosition]);

  return (
    <div
      ref={containerRef}
      className="relative z-50 flex"
      onMouseEnter={disablePopup ? undefined : () => setIsHovered(true)}
      onMouseLeave={disablePopup ? undefined : () => setIsHovered(false)}
    >
      <Link
        href="/cart"
        onClick={onNavigate}
        className="relative z-10 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-gray-300"
        aria-label={
          itemCount > 0 ? `Shopping cart (${itemCount})` : "Shopping cart"
        }
      >
        <motion.div
          animate={
            isShaking
              ? { rotate: [0, -10, 10, -10, 10, 0] }
              : { rotate: 0 }
          }
          transition={
            isShaking
              ? { duration: 0.5, ease: "easeInOut" }
              : { duration: 0 }
          }
          onAnimationComplete={() => setIsShaking(false)}
        >
          <ShoppingCart size={20} className="text-gray-800" />
        </motion.div>
        {!isLoading && itemCount > 0 && (
          <span className="absolute -top-1 -right-1 bg-orange-500 text-white text-xs font-bold rounded-full min-w-[20px] h-5 flex items-center justify-center px-1">
            {itemCount > 99 ? "99+" : itemCount}
          </span>
        )}
      </Link>

      {/* Cart Popup - desktop only */}
      {!disablePopup && (
        <div
          ref={popupWrapperRef}
          style={popupLeft !== null ? { left: `${popupLeft}px` } : undefined}
          className={`absolute top-full z-50 pt-2 ${
            popupLeft === null ? "left-0 md:left-1/2 md:-translate-x-1/2" : ""
          } ${isOpen ? "pointer-events-auto" : "pointer-events-none"}`}
        >
          <CartPopup
            isOpen={isOpen}
            setIsOpen={(open) => {
              setIsHovered(open);
              if (!open) setIsMobileTapped(false);
            }}
          />
        </div>
      )}
    </div>
  );
}
