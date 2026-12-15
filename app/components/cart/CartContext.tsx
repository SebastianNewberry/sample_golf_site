"use client";

import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
} from "react";
import {
  getCart,
  addToCart,
  removeFromCart,
  updateCartItem,
  emptyCart,
} from "@/app/actions/cart";
import { cartItemLineTotal, parseCartMetadata } from "@/lib/pricing-options";

export interface AppliedDiscount {
  type: "gift_card" | "promo";
  discountId: string;
  code: string;
  discountType: string;
  discountValue: number;
  balance?: number;
}

interface CartItem {
  id: string;
  cartId: string;
  programId: string;
  programSessionId: string | null;
  registrationType: "adult" | "junior";
  quantity: number;
  priceAtAdd: string;
  metadata: string | null;
  createdAt: Date;
  program: {
    id: string;
    name: string;
    description: string;
    type: string;
    price: string;
    duration: string;
    imageUrl: string | null;
    schedulingType?: string | null;
    pricingOptions?: unknown;
  } | null;
  session: {
    id: string;
    name: string;
    startDate: Date;
    endDate: Date;
    schedule: unknown;
    capacity: number;
    enrolledCount: number;
  } | null;
  availability?: {
    isAvailable: boolean;
    error?: string;
    maxQuantity?: number;
  };
}

interface CartContextType {
  items: CartItem[];
  itemCount: number;
  total: number;
  taxAmount: number;
  discountAmount: number;
  finalTotal: number;
  isLoading: boolean;
  isAddingToCart: boolean;
  cartAnimationTrigger: number;
  addItem: (data: {
    programId: string;
    programSessionId?: string;
    registrationType: "adult" | "junior";
    price: number;
    metadata?: string;
    quantity?: number;
  }) => Promise<{ success: boolean; message?: string; error?: string }>;
  removeItem: (itemId: string) => Promise<void>;
  updateQuantity: (
    itemId: string,
    quantity: number,
  ) => Promise<{ success: boolean; error?: string }>;
  clearCart: () => Promise<void>;
  refreshCart: () => Promise<void>;
  appliedDiscount: AppliedDiscount | null;
  setAppliedDiscount: React.Dispatch<React.SetStateAction<AppliedDiscount | null>>;
}

const CartContext = createContext<CartContextType | undefined>(undefined);

export function CartProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<CartItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isAddingToCart, setIsAddingToCart] = useState(false);
  const [cartAnimationTrigger, setCartAnimationTrigger] = useState(0);
  const [appliedDiscount, setAppliedDiscount] = useState<AppliedDiscount | null>(null);

  // Monotonic mutation version + per-item write serialization prevent stale
  // refreshCart() responses from flashing older quantities back onto the UI.
  const cartVersionRef = useRef(0);
  const itemQueueRef = useRef<Map<string, Promise<unknown>>>(new Map());
  const latestQtyByItemRef = useRef<Map<string, number>>(new Map());

  const itemCount = useMemo(
    () => items.reduce((sum, i) => sum + i.quantity, 0),
    [items],
  );
  const total = useMemo(
    () => items.reduce((sum, i) => sum + cartItemLineTotal(i), 0),
    [items],
  );

  const refreshCart = useCallback(async () => {
    const startVersion = cartVersionRef.current;
    try {
      const result = await getCart();
      // Discard stale response if a newer optimistic mutation happened mid-flight
      if (cartVersionRef.current !== startVersion) return;
      if (result.success) {
        // Sort items by createdAt to ensure consistent order (first added = first displayed)
        const sortedItems = (result.items as CartItem[]).sort((a, b) => {
          return (
            new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
          );
        });
        setItems(sortedItems);
      }
    } catch (error) {
      console.error("Error refreshing cart:", error);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshCart();
  }, [refreshCart]);

  const addItem = async (data: {
    programId: string;
    programSessionId?: string;
    registrationType: "adult" | "junior";
    price: number;
    metadata?: string;
    quantity?: number;
  }) => {
    setIsAddingToCart(true);
    try {
      const result = await addToCart(data);
      if (result.success) {
        cartVersionRef.current += 1;
        await refreshCart();
        // Trigger animation when item is successfully added
        setCartAnimationTrigger((prev) => prev + 1);
        return { success: true, message: result.message };
      }
      return { success: false, error: result.error };
    } catch (error) {
      console.error("Error adding to cart:", error);
      return { success: false, error: "Failed to add to cart" };
    } finally {
      setIsAddingToCart(false);
    }
  };

  const removeItem = async (itemId: string) => {
    const myVersion = ++cartVersionRef.current;
    latestQtyByItemRef.current.delete(itemId);

    // Optimistic update: remove item from local state immediately
    setItems((prevItems) => prevItems.filter((item) => item.id !== itemId));

    // Sync with database and refresh once settled so sibling items get fresh maxQuantity
    try {
      await removeFromCart(itemId);
      if (cartVersionRef.current === myVersion) {
        await refreshCart();
      }
    } catch (error) {
      console.error("Error removing item:", error);
      if (cartVersionRef.current === myVersion) {
        await refreshCart();
      }
    }
  };

  const updateQuantity = async (
    itemId: string,
    quantity: number,
  ): Promise<{ success: boolean; error?: string }> => {
    if (quantity <= 0) {
      await removeItem(itemId);
      return { success: true };
    }

    const myVersion = ++cartVersionRef.current;
    latestQtyByItemRef.current.set(itemId, quantity);

    const existing = items.find((item) => item.id === itemId);
    const isOnCourse = Boolean(
      parseCartMetadata(existing?.metadata).isOnCourse,
    );

    // Apply optimistic quantity update immediately for non-on-course items
    if (!isOnCourse) {
      setItems((prevItems) =>
        prevItems.map((item) =>
          item.id === itemId ? { ...item, quantity } : item,
        ),
      );
    }

    // Serialize server writes per item so rapid clicks never commit out of order
    const prevTask = itemQueueRef.current.get(itemId) ?? Promise.resolve();
    const currentTask = prevTask
      .catch(() => undefined)
      .then(async (): Promise<{ success: boolean; error?: string }> => {
        // Coalesce rapid clicks: if an even newer quantity was already requested for this item, skip intermediate write
        if (latestQtyByItemRef.current.get(itemId) !== quantity) {
          return { success: true };
        }

        try {
          const result = await updateCartItem(itemId, quantity);
          if (!result.success) {
            console.warn("Cart quantity update rejected:", result.error);
            if (cartVersionRef.current === myVersion) {
              await refreshCart();
            }
            return { success: false, error: result.error };
          }
          // Refresh only if no newer click arrived while saving (avoids flickering back to intermediate counts)
          if (cartVersionRef.current === myVersion) {
            await refreshCart();
          }
          return { success: true };
        } catch (error) {
          console.error("Error updating quantity:", error);
          if (cartVersionRef.current === myVersion) {
            await refreshCart();
          }
          return { success: false, error: "Failed to update quantity." };
        }
      });

    itemQueueRef.current.set(itemId, currentTask);
    return currentTask;
  };

  const clearCartItems = useCallback(async () => {
    const myVersion = ++cartVersionRef.current;
    latestQtyByItemRef.current.clear();

    // Clear local state immediately so the badge never lingers after checkout.
    setItems([]);
    setAppliedDiscount(null);
    try {
      await emptyCart();
      if (cartVersionRef.current === myVersion) {
        await refreshCart();
      }
    } catch (error) {
      console.error("Error clearing cart:", error);
    }
  }, [refreshCart]);

  // Calculate sales tax (Michigan 6%, added on top) and discounts.
  // Promo codes reduce the taxable subtotal before tax;
  // gift cards apply as payment after tax so tax is still charged on the purchase.
  const { taxAmount, discountAmount, finalTotal } = React.useMemo(() => {
    const TAX_RATE = 0.06;

    if (appliedDiscount?.type === "promo") {
      const promoDiscount =
        appliedDiscount.discountType === "percentage"
          ? Math.min(total, Math.round(total * appliedDiscount.discountValue) / 100)
          : Math.min(total, appliedDiscount.discountValue);
      const taxableSubtotal = Math.max(0, total - promoDiscount);
      const tax = Math.round(taxableSubtotal * TAX_RATE * 100) / 100;
      const final = Math.round((taxableSubtotal + tax) * 100) / 100;
      return {
        taxAmount: tax,
        discountAmount: Math.round(promoDiscount * 100) / 100,
        finalTotal: final,
      };
    }

    const tax = Math.round(total * TAX_RATE * 100) / 100;
    const grossWithTax = Math.round((total + tax) * 100) / 100;

    if (appliedDiscount?.type === "gift_card") {
      const giftCardApplied = Math.min(grossWithTax, appliedDiscount.discountValue);
      const final = Math.max(
        0,
        Math.round((grossWithTax - giftCardApplied) * 100) / 100,
      );
      return {
        taxAmount: tax,
        discountAmount: Math.round(giftCardApplied * 100) / 100,
        finalTotal: final,
      };
    }

    return {
      taxAmount: tax,
      discountAmount: 0,
      finalTotal: grossWithTax,
    };
  }, [appliedDiscount, total]);

  return (
    <CartContext.Provider
      value={{
        items,
        itemCount,
        total,
        taxAmount,
        discountAmount,
        finalTotal,
        isLoading,
        isAddingToCart,
        cartAnimationTrigger,
        addItem,
        removeItem,
        updateQuantity,
        clearCart: clearCartItems,
        refreshCart,
        appliedDiscount,
        setAppliedDiscount,
      }}
    >
      {children}
    </CartContext.Provider>
  );
}

export function useCart() {
  const context = useContext(CartContext);
  if (context === undefined) {
    throw new Error("useCart must be used within a CartProvider");
  }
  return context;
}
