"use client";

import React, { useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { useCart } from "./CartContext";
import { AnimatePresence, motion } from "motion/react";
import { Button } from "@/components/ui/button";
import { Trash2, ArrowRight } from "lucide-react";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { formatPrice } from "@/lib/utils";
import {
  cartItemLineTotal,
  getCartItemOnCourseLimits,
} from "@/lib/pricing-options";
import {
  PROGRAM_IMAGES,
  resolveProgramImage,
  shouldContainProgramImage,
} from "@/lib/program-images";

interface CartPopupProps {
  isOpen?: boolean;
  setIsOpen?: (isOpen: boolean) => void;
}

export function CartPopup({ isOpen, setIsOpen }: CartPopupProps) {
  const { items, itemCount, total, updateQuantity, removeItem, isMutating } =
    useCart();
  const [popupError, setPopupError] = useState<string | null>(null);

  // Get items in reverse order (newest first)
  const recentItems = [...items].reverse();

  const hasUnavailableItems = items.some((item) => {
    const isSeries = item.program
      ? item.program.schedulingType === "series"
      : item.programId === "cc6a73ca-95fb-4acb-be01-6cee4ce44475";
    if (item.availability && !item.availability.isAvailable) return true;
    if (typeof item.availability?.maxQuantity === "number") {
      return item.availability.maxQuantity === 0 || item.quantity > item.availability.maxQuantity;
    }
    if (item.session && !isSeries) {
      const maxAvail = Math.max(0, item.session.capacity - (item.session.enrolledCount ?? 0));
      return maxAvail === 0 || item.quantity > maxAvail;
    }
    return false;
  });

  // Handle quantity updates inside popup
  const handleUpdateQuantity = (
    e: React.MouseEvent,
    itemId: string,
    newQty: number,
  ) => {
    e.preventDefault();
    e.stopPropagation();

    // Find item to check limits
    const item = items.find((i) => i.id === itemId);
    if (!item) return;

    const isSeries =
      item.program
      ? item.program.schedulingType === "series"
      : item.programId === "cc6a73ca-95fb-4acb-be01-6cee4ce44475";
    const isPrivateInstruction =
      !isSeries &&
      (item.program?.schedulingType === "appointment" ||
        item.program?.type === "private" ||
        item.program?.type === "junior_private" ||
        item.program?.name?.toLowerCase().includes("private") ||
        (Boolean(item.metadata) && !item.session));

    const limits = getCartItemOnCourseLimits(item);

    // Block increasing quantity on non-on-course private lessons (fixed player package)
    if (isPrivateInstruction && !limits.isOnCourse && newQty > item.quantity) {
      return;
    }

    if (newQty > item.quantity) {
      if (typeof item.availability?.maxQuantity === "number") {
        if (newQty > item.availability.maxQuantity) {
          return;
        }
      } else if (item.session && !isSeries) {
        const enrolled = item.session.enrolledCount ?? 0;
        const maxAvailable = item.session.capacity - enrolled;
        if (newQty > maxAvailable) {
          return;
        }
      }
    }

    if (limits.isOnCourse && newQty > limits.max) {
      return;
    }

    if (newQty > 0) {
      setPopupError(null);
      void updateQuantity(itemId, newQty).then((res) => {
        if (res && !res.success && res.error) {
          setPopupError(res.error);
        }
      });
    }
  };

  const handleRemoveItem = (e: React.MouseEvent, itemId: string) => {
    e.preventDefault();
    e.stopPropagation();
    setPopupError(null);
    removeItem(itemId);
  };

  return (
    <TooltipProvider delayDuration={300}>
      <AnimatePresence>
        {isOpen && items.length > 0 && (
          <motion.div
            initial={{ opacity: 0, y: 10, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.95, pointerEvents: "none" }}
            transition={{ duration: 0.2 }}
            className="w-[90vw] max-w-[400px] bg-white rounded-xl shadow-xl border border-gray-100 overflow-hidden"
          >
            {/* Items List */}
            <div className="max-h-[450px] md:max-h-[500px] overflow-y-auto pt-2">
              {popupError && (
                <div className="mx-3 mb-2 rounded-md border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs text-red-700">
                  {popupError}
                </div>
              )}
              {recentItems.map((item) => {
                const programImage =
                  resolveProgramImage(item.program?.imageUrl, item.programId) ||
                  PROGRAM_IMAGES.heroImage;
                const isContainImage = shouldContainProgramImage(
                  item.program?.imageUrl,
                  item.programId,
                );

                // Compact session info
                let sessionInfo = "";
                if (item.session) {
                  try {
                    if (item.session.name) {
                      sessionInfo = item.session.name;
                    }
                  } catch (e) {
                    sessionInfo = "Session Selected";
                  }
                } else if (item.metadata) {
                  try {
                    const meta = JSON.parse(item.metadata);
                    if (meta.slots?.length > 0) {
                      sessionInfo = `${meta.slots.length} Session${meta.slots.length > 1 ? "s" : ""}`;
                    }
                  } catch (e) {
                    sessionInfo = "Private Instruction";
                  }
                }

                // Distinguish Series vs Private Instruction vs Group Session
                const isSeries =
                  item.program
                  ? item.program.schedulingType === "series"
                  : item.programId === "cc6a73ca-95fb-4acb-be01-6cee4ce44475";
                const isPrivateInstruction =
                  !isSeries &&
                  (item.program?.schedulingType === "appointment" ||
                    item.program?.type === "private" ||
                    item.program?.type === "junior_private" ||
                    item.program?.name?.toLowerCase().includes("private") ||
                    (Boolean(item.metadata) && !item.session));
                const playerLimits = getCartItemOnCourseLimits(item);

                // Calculate max quantity from server availability (handles Series per-slot & sibling cart items)
                let maxQuantity = Infinity;
                let isSoldOut = false;
                let hasInsufficientQuantity = false;

                if (typeof item.availability?.maxQuantity === "number") {
                  maxQuantity = item.availability.maxQuantity;
                  isSoldOut = maxQuantity === 0;
                  hasInsufficientQuantity = item.quantity > maxQuantity;
                } else if (item.session && !isSeries) {
                  const enrolled = item.session.enrolledCount ?? 0;
                  maxQuantity = Math.max(0, item.session.capacity - enrolled);
                  isSoldOut = maxQuantity === 0;
                  hasInsufficientQuantity = item.quantity > maxQuantity;
                }

                // Check for new availability property
                if (item.availability && !item.availability.isAvailable) {
                  isSoldOut = true; // Treat as sold out/unavailable for styling
                }

                return (
                  <div
                    key={item.id}
                    className={`p-3 border-b flex gap-3 last:border-0 transition-colors group relative ${
                      hasInsufficientQuantity || isSoldOut ? "bg-red-50" : ""
                    }`}
                  >
                    <button
                      onClick={(e) => handleRemoveItem(e, item.id)}
                      className="absolute top-2 right-2 text-gray-400 hover:text-red-500 transition-colors p-1 cursor-pointer"
                      title="Remove Item"
                    >
                      <Trash2 size={14} />
                    </button>
                    <div
                      className={`relative h-12 w-12 flex-shrink-0 overflow-hidden rounded-md md:h-16 md:w-16 ${
                        isContainImage
                          ? "bg-white border border-gray-100"
                          : "bg-gray-100"
                      }`}
                    >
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
                      />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex justify-between items-start gap-2">
                        <div className="w-full pr-8">
                          <p className="font-bold text-gray-900 text-xs md:text-sm">
                            {item.program?.name}
                          </p>
                          <p className="text-xs text-gray-500 truncate">
                            {sessionInfo}
                          </p>
                          {(hasInsufficientQuantity || isSoldOut) && (
                            <p className="text-xs text-red-600 font-bold mt-1">
                              {item.availability?.error ||
                                (isSoldOut
                                  ? "Sold Out (0 available)"
                                  : `Only ${maxQuantity} available`)}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex items-end justify-between mt-3 select-none">
                        <div
                          className="flex items-center gap-2 border border-gray-200 rounded-md bg-white"
                          onMouseDown={(e) => {
                            if (e.detail > 1) e.preventDefault();
                          }}
                        >
                          {(() => {
                            const minQuantity = isPrivateInstruction
                              ? playerLimits.min
                              : 1;
                            const isAtMinimum = item.quantity <= minQuantity;

                            return isAtMinimum ? (
                              minQuantity > 1 ? (
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <span
                                      tabIndex={0}
                                      className="inline-flex cursor-not-allowed"
                                    >
                                      <button
                                        disabled
                                        className="w-6 h-6 flex items-center justify-center text-gray-500 opacity-50 pointer-events-none"
                                      >
                                        -
                                      </button>
                                    </span>
                                  </TooltipTrigger>
                                  <TooltipContent side="bottom">
                                    <p>
                                      {`Minimum ${minQuantity} golfers for this package`}
                                    </p>
                                  </TooltipContent>
                                </Tooltip>
                              ) : (
                                <span className="inline-flex cursor-not-allowed">
                                  <button
                                    disabled
                                    className="w-6 h-6 flex items-center justify-center text-gray-500 opacity-50 pointer-events-none"
                                  >
                                    -
                                  </button>
                                </span>
                              )
                            ) : (
                              <button
                                onClick={(e) =>
                                  handleUpdateQuantity(
                                    e,
                                    item.id,
                                    item.quantity - 1,
                                  )
                                }
                                className="w-6 h-6 flex items-center justify-center text-gray-500 hover:bg-gray-100 cursor-pointer"
                              >
                                -
                              </button>
                            );
                          })()}
                          <span className="text-xs font-medium min-w-[3rem] text-center whitespace-nowrap px-2">
                            {item.quantity} Golfer
                            {item.quantity !== 1 ? "s" : ""}
                          </span>
                          {(() => {
                            const isFixedPrivatePackage =
                              isPrivateInstruction && !playerLimits.isOnCourse;
                            const atMax =
                              isFixedPrivatePackage ||
                              (typeof item.availability?.maxQuantity ===
                                "number" &&
                                item.quantity >=
                                  item.availability.maxQuantity) ||
                              (item.session &&
                                !isPrivateInstruction &&
                                !isSeries &&
                                item.quantity >= maxQuantity) ||
                              (playerLimits.isOnCourse &&
                                item.quantity >= playerLimits.max);

                            if (atMax) {
                              return (
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <span
                                      tabIndex={0}
                                      className="inline-flex cursor-not-allowed"
                                    >
                                      <button
                                        disabled
                                        className="w-6 h-6 flex items-center justify-center text-gray-500 opacity-50 pointer-events-none"
                                      >
                                        +
                                      </button>
                                    </span>
                                  </TooltipTrigger>
                                  <TooltipContent side="bottom">
                                    <p>
                                      {isFixedPrivatePackage
                                        ? "Golfer count is fixed for this package"
                                        : "Session capacity reached"}
                                    </p>
                                  </TooltipContent>
                                </Tooltip>
                              );
                            }

                            return (
                              <button
                                onClick={(e) =>
                                  handleUpdateQuantity(
                                    e,
                                    item.id,
                                    item.quantity + 1,
                                  )
                                }
                                className="w-6 h-6 flex items-center justify-center text-gray-500 hover:bg-gray-100 cursor-pointer"
                              >
                                +
                              </button>
                            );
                          })()}
                        </div>
                        <div className="flex items-center justify-end">
                          <span className="text-sm font-bold text-gray-800">
                            ${formatPrice(cartItemLineTotal(item))}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Footer / Summary */}
            <div className="p-4 bg-gray-50 border-t border-gray-100">
              <div className="flex justify-between items-center mb-4">
                <span className="text-sm text-gray-600">Subtotal</span>
                <span className="text-lg font-bold text-gray-900">
                  ${formatPrice(total)}
                </span>
              </div>

              <div className="space-y-2">
                {hasUnavailableItems ? (
                  <>
                    <p className="text-xs text-red-600 font-medium text-center">
                      Some items are unavailable. Review your cart before checkout.
                    </p>
                    <Button
                      disabled
                      className="w-full bg-gray-300 text-gray-500 h-8 md:h-9 text-xs md:text-sm cursor-not-allowed"
                    >
                      Checkout <ArrowRight size={14} className="ml-1" />
                    </Button>
                  </>
                ) : isMutating ? (
                  <Button
                    disabled
                    className="w-full bg-gray-300 text-gray-500 h-8 md:h-9 text-xs md:text-sm cursor-not-allowed"
                  >
                    Updating Cart...
                  </Button>
                ) : (
                  <Button
                    asChild
                    className="w-full bg-orange-500 hover:bg-orange-600 text-white shadow-sm cursor-pointer h-8 md:h-9 text-xs md:text-sm"
                  >
                    <Link
                      href="/checkout"
                      onClick={() => setIsOpen && setIsOpen(false)}
                    >
                      Checkout <ArrowRight size={14} className="ml-1" />
                    </Link>
                  </Button>
                )}
                <Button
                  asChild
                  variant="outline"
                  className="w-full border-green-600 bg-green-50 text-green-700 hover:bg-green-200 hover:border-green-700 hover:text-green-700 cursor-pointer h-8 md:h-9 text-xs md:text-sm border-2"
                >
                  <Link
                    href="/cart"
                    onClick={() => setIsOpen && setIsOpen(false)}
                  >
                    View Cart
                  </Link>
                </Button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </TooltipProvider>
  );
}
