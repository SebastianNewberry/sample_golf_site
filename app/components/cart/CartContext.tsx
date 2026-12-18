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
import { refreshAppliedDiscounts } from "@/app/actions/gift-cards";
import { cartItemLineTotal, parseCartMetadata } from "@/lib/pricing-options";

export const MAX_GIFT_CARDS = 5;
const DISCOUNTS_STORAGE_KEY = "cart_applied_discounts";

function isValidAppliedDiscount(
  value: unknown,
  expectedType: AppliedDiscount["type"],
): value is AppliedDiscount {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    v.type === expectedType &&
    typeof v.discountId === "string" &&
    typeof v.code === "string" &&
    typeof v.discountType === "string" &&
    typeof v.discountValue === "number" &&
    Number.isFinite(v.discountValue) &&
    (v.balance === undefined ||
      (typeof v.balance === "number" && Number.isFinite(v.balance)))
  );
}

function parseStoredDiscounts(raw: string | null): {
  appliedPromo: AppliedDiscount | null;
  appliedGiftCards: AppliedDiscount[];
} {
  if (!raw) return { appliedPromo: null, appliedGiftCards: [] };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") {
      return { appliedPromo: null, appliedGiftCards: [] };
    }
    const obj = parsed as Record<string, unknown>;
    const appliedPromo = isValidAppliedDiscount(obj.appliedPromo, "promo")
      ? obj.appliedPromo
      : null;
    const appliedGiftCards = Array.isArray(obj.appliedGiftCards)
      ? obj.appliedGiftCards
          .filter((item): item is AppliedDiscount =>
            isValidAppliedDiscount(item, "gift_card"),
          )
          .slice(0, MAX_GIFT_CARDS)
      : [];
    return { appliedPromo, appliedGiftCards };
  } catch {
    return { appliedPromo: null, appliedGiftCards: [] };
  }
}

export interface AppliedDiscount {
  type: "gift_card" | "promo";
  discountId: string;
  code: string;
  discountType: string;
  discountValue: number;
  balance?: number;
}

export interface GiftCardAllocation {
  card: AppliedDiscount;
  amount: number;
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
  /** Navbar badge count (stays filled while order confirmation is finalizing) */
  badgeCount: number;
  setHeldBadgeCount: (count: number | null) => void;
  total: number;
  taxAmount: number;
  taxInclusive: boolean;
  /** Promo + gift card together */
  discountAmount: number;
  promoDiscountAmount: number;
  giftCardAmount: number;
  finalTotal: number;
  isLoading: boolean;
  isAddingToCart: boolean;
  isMutating: boolean;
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
  refreshCart: (options?: {
    skipDiscountSync?: boolean;
    force?: boolean;
  }) => Promise<{
    discountsChanged: boolean;
    hadPriceUpdates: boolean;
    itemsSignature?: string;
  }>;
  syncDiscounts: () => Promise<boolean>;
  /** One promo code and up to MAX_GIFT_CARDS gift cards (exhausted in typed-in order) */
  appliedPromo: AppliedDiscount | null;
  appliedGiftCard: AppliedDiscount | null;
  appliedGiftCards: AppliedDiscount[];
  giftCardAllocations: GiftCardAllocation[];
  /** Apply a validated code (replaces promo; appends gift card in typed-in order) */
  applyDiscount: (discount: AppliedDiscount) => void;
  removeDiscount: (type: AppliedDiscount["type"], discountId?: string) => void;
  clearDiscounts: () => void;
  syncDiscountValues: (updates: {
    promo?: {
      id: string;
      code?: string;
      discountType: string;
      discountValue: number;
    };
    giftCards?: Array<{ id: string; liveBalance: number }>;
  }) => void;
  cartPricingUpdatedNotice: string | null;
  notifyCartPricingUpdated: () => void;
  clearCartPricingUpdatedNotice: () => void;
}

const CartContext = createContext<CartContextType | undefined>(undefined);

export function CartProvider({
  children,
  taxInclusive = false,
  initialItemCount = 0,
}: {
  children: React.ReactNode;
  taxInclusive?: boolean;
  initialItemCount?: number;
}) {
  const [items, setItems] = useState<CartItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isAddingToCart, setIsAddingToCart] = useState(false);
  const [pendingMutations, setPendingMutations] = useState(0);
  const [cartAnimationTrigger, setCartAnimationTrigger] = useState(0);
  const [heldBadgeCount, setHeldBadgeCount] = useState<number | null>(null);
  const [appliedPromo, setAppliedPromo] = useState<AppliedDiscount | null>(null);
  const [appliedGiftCards, setAppliedGiftCards] = useState<AppliedDiscount[]>([]);
  const [cartPricingUpdatedNotice, setCartPricingUpdatedNotice] = useState<
    string | null
  >(null);
  const appliedGiftCard = appliedGiftCards[0] ?? null;
  const notifyCartPricingUpdated = useCallback(() => {
    setCartPricingUpdatedNotice(
      "Your cart pricing or applied discounts were updated. Please review your order before proceeding.",
    );
  }, []);
  const clearCartPricingUpdatedNotice = useCallback(() => {
    setCartPricingUpdatedNotice(null);
  }, []);
  const [discountsHydrated, setDiscountsHydrated] = useState(false);
  const [hasLoadedCartSuccessfully, setHasLoadedCartSuccessfully] =
    useState(false);

  const appliedPromoRef = useRef<AppliedDiscount | null>(null);
  appliedPromoRef.current = appliedPromo;
  const appliedGiftCardsRef = useRef<AppliedDiscount[]>([]);
  appliedGiftCardsRef.current = appliedGiftCards;
  // Monotonic discount mutation version prevents slow out-of-order syncDiscountsFromDb()
  // responses from overwriting fresher values applied by syncDiscountValues / storage / user edits.
  const discountSyncVersionRef = useRef(0);
  const inFlightDiscountSyncRef = useRef<{
    requestKey: string;
    mutationVersion: number;
    promise: Promise<boolean>;
  } | null>(null);

  const syncDiscountsFromStorage = useCallback((raw: string | null) => {
    const next = parseStoredDiscounts(raw);
    const promoChanged =
      JSON.stringify(appliedPromoRef.current) !==
      JSON.stringify(next.appliedPromo);
    const giftCardsChanged =
      JSON.stringify(appliedGiftCardsRef.current) !==
      JSON.stringify(next.appliedGiftCards);
    if (!promoChanged && !giftCardsChanged) {
      return next;
    }
    discountSyncVersionRef.current += 1;
    if (promoChanged) {
      appliedPromoRef.current = next.appliedPromo;
      setAppliedPromo(next.appliedPromo);
    }
    if (giftCardsChanged) {
      appliedGiftCardsRef.current = next.appliedGiftCards;
      setAppliedGiftCards(next.appliedGiftCards);
    }
    return next;
  }, []);

  const syncDiscountsFromDb = useCallback(
    async (
      promoOverride?: AppliedDiscount | null,
      giftCardsOverride?: AppliedDiscount[],
    ): Promise<boolean> => {
      const currentPromo =
        promoOverride !== undefined ? promoOverride : appliedPromoRef.current;
      const currentGiftCards =
        giftCardsOverride !== undefined
          ? giftCardsOverride
          : appliedGiftCardsRef.current;

      if (!currentPromo && currentGiftCards.length === 0) return false;

      const startDiscountVersion = discountSyncVersionRef.current;
      const requestKey = `${currentPromo?.discountId ?? ""}|${currentGiftCards.map((g) => g.discountId).join(",")}`;

      // Coalesce overlapping identical sync calls (e.g., window.focus refreshCart overlapping
      // with a Proceed to Checkout click) so both callers receive the same authoritative result.
      const existing = inFlightDiscountSyncRef.current;
      if (
        existing &&
        existing.requestKey === requestKey &&
        existing.mutationVersion === startDiscountVersion
      ) {
        return existing.promise;
      }

      const syncPromise = (async (): Promise<boolean> => {
        try {
          const live = await refreshAppliedDiscounts({
            promoId: currentPromo?.discountId ?? null,
            giftCardIds: currentGiftCards.map((g) => g.discountId),
          });

          // Discard stale response if any manual discount edit/storage event occurred mid-flight
          if (discountSyncVersionRef.current !== startDiscountVersion) {
            return false;
          }

          let changed = false;

          // Re-check live refs AFTER await so manual removal or clearDiscounts mid-flight
          // is never overwritten by a stale response.
          const latestPromo = appliedPromoRef.current;
          if (
            live.promo &&
            latestPromo &&
            live.promo.id === latestPromo.discountId
          ) {
            if (!live.promo.valid) {
              changed = true;
              appliedPromoRef.current = null;
              setAppliedPromo((prev) =>
                prev && prev.discountId === live.promo!.id ? null : prev,
              );
            } else if (
              live.promo.discountType &&
              typeof live.promo.discountValue === "number" &&
              (live.promo.discountType !== latestPromo.discountType ||
                Math.abs(live.promo.discountValue - latestPromo.discountValue) >=
                  0.005 ||
                (typeof live.promo.code === "string" &&
                  live.promo.code.length > 0 &&
                  live.promo.code.toUpperCase() !==
                    latestPromo.code.toUpperCase()))
            ) {
              const nextType = live.promo.discountType;
              const nextVal = live.promo.discountValue;
              const nextCode =
                typeof live.promo.code === "string" && live.promo.code.length > 0
                  ? live.promo.code.toUpperCase()
                  : latestPromo.code;
              const valueOrTypeChanged =
                nextType !== latestPromo.discountType ||
                Math.abs(nextVal - latestPromo.discountValue) >= 0.005;
              if (valueOrTypeChanged) {
                changed = true;
              }
              appliedPromoRef.current = {
                ...latestPromo,
                code: nextCode,
                discountType: nextType,
                discountValue: nextVal,
              };
              setAppliedPromo((prev) =>
                prev && prev.discountId === live.promo!.id
                  ? {
                      ...prev,
                      code: nextCode,
                      discountType: nextType,
                      discountValue: nextVal,
                    }
                  : prev,
              );
            }
          }

          const latestGiftCards = appliedGiftCardsRef.current;
          if (live.giftCards.length > 0 && latestGiftCards.length > 0) {
            const liveById = new Map(live.giftCards.map((g) => [g.id, g]));

            const nextGiftCards: AppliedDiscount[] = [];
            let giftCardsChanged = false;
            for (const card of latestGiftCards) {
              const entry = liveById.get(card.discountId);
              if (!entry) {
                nextGiftCards.push(card);
                continue;
              }
              if (!entry.valid) {
                giftCardsChanged = true;
                continue;
              }
              if (
                Math.abs(card.discountValue - entry.liveBalance) >= 0.005 ||
                (card.balance !== undefined &&
                  Math.abs(card.balance - entry.liveBalance) >= 0.005)
              ) {
                giftCardsChanged = true;
                nextGiftCards.push({
                  ...card,
                  discountValue: entry.liveBalance,
                  balance: entry.liveBalance,
                });
              } else {
                nextGiftCards.push(card);
              }
            }
            if (giftCardsChanged) {
              changed = true;
              appliedGiftCardsRef.current = nextGiftCards;
              setAppliedGiftCards(nextGiftCards);
            }
          }

          return changed;
        } catch (error) {
          console.error("Error syncing applied discounts:", error);
          return false;
        } finally {
          if (inFlightDiscountSyncRef.current?.promise === syncPromise) {
            inFlightDiscountSyncRef.current = null;
          }
        }
      })();

      inFlightDiscountSyncRef.current = {
        requestKey,
        mutationVersion: startDiscountVersion,
        promise: syncPromise,
      };
      return syncPromise;
    },
    [],
  );

  // Hydrate persisted promo code & gift cards on mount and sync across tabs
  // (Live DB discount syncing runs through refreshCart() only when the cart is non-empty,
  // avoiding duplicate mount requests and ghost banners on /checkout?success=true.)
  useEffect(() => {
    try {
      syncDiscountsFromStorage(localStorage.getItem(DISCOUNTS_STORAGE_KEY));
    } catch {
      // Ignore storage errors (e.g. private browsing restrictions)
    }
    setDiscountsHydrated(true);

    const handleStorage = (e: StorageEvent) => {
      if (e.key === DISCOUNTS_STORAGE_KEY || e.key === null) {
        syncDiscountsFromStorage(e.newValue);
      }
    };

    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, [syncDiscountsFromStorage]);

  // Persist promo code & gift cards whenever they change in this tab
  useEffect(() => {
    if (!discountsHydrated) return;
    try {
      const hasAny = appliedPromo !== null || appliedGiftCards.length > 0;
      const currentRaw = localStorage.getItem(DISCOUNTS_STORAGE_KEY);
      if (!hasAny) {
        if (currentRaw !== null) {
          localStorage.removeItem(DISCOUNTS_STORAGE_KEY);
        }
        return;
      }
      const nextRaw = JSON.stringify({ appliedPromo, appliedGiftCards });
      if (currentRaw !== nextRaw) {
        localStorage.setItem(DISCOUNTS_STORAGE_KEY, nextRaw);
      }
    } catch {
      // Ignore storage errors
    }
  }, [discountsHydrated, appliedPromo, appliedGiftCards]);

  const applyDiscount = useCallback((discount: AppliedDiscount) => {
    discountSyncVersionRef.current += 1;
    if (discount.type === "promo") {
      appliedPromoRef.current = discount;
      setAppliedPromo(discount);
      return;
    }
    const prev = appliedGiftCardsRef.current;
    if (prev.length >= MAX_GIFT_CARDS) return;
    const normalizedCode = discount.code.replace(/-/g, "").toUpperCase();
    if (
      prev.some(
        (existing) =>
          existing.discountId === discount.discountId ||
          existing.code.replace(/-/g, "").toUpperCase() === normalizedCode,
      )
    ) {
      return;
    }
    const next = [...prev, discount];
    appliedGiftCardsRef.current = next;
    setAppliedGiftCards(next);
  }, []);

  const removeDiscount = useCallback(
    (type: AppliedDiscount["type"], discountId?: string) => {
      discountSyncVersionRef.current += 1;
      if (type === "promo") {
        appliedPromoRef.current = null;
        setAppliedPromo(null);
      } else if (discountId) {
        const next = appliedGiftCardsRef.current.filter(
          (g) => g.discountId !== discountId,
        );
        appliedGiftCardsRef.current = next;
        setAppliedGiftCards(next);
      } else {
        appliedGiftCardsRef.current = [];
        setAppliedGiftCards([]);
      }
    },
    [],
  );

  const clearDiscounts = useCallback(() => {
    discountSyncVersionRef.current += 1;
    appliedPromoRef.current = null;
    appliedGiftCardsRef.current = [];
    setAppliedPromo(null);
    setAppliedGiftCards([]);
  }, []);

  const syncDiscountValues = useCallback(
    (updates: {
      promo?: {
        id: string;
        code?: string;
        discountType: string;
        discountValue: number;
      };
      giftCards?: Array<{ id: string; liveBalance: number }>;
    }) => {
      discountSyncVersionRef.current += 1;
      if (updates.promo) {
        const nextPromo = updates.promo;
        const prev = appliedPromoRef.current;
        const nextCode =
          typeof nextPromo.code === "string" && nextPromo.code.trim().length > 0
            ? nextPromo.code.trim().toUpperCase()
            : prev?.code;
        if (
          prev &&
          prev.discountId === nextPromo.id &&
          (prev.discountType !== nextPromo.discountType ||
            Math.abs(prev.discountValue - nextPromo.discountValue) >= 0.005 ||
            (nextCode !== undefined &&
              nextCode !== prev.code.toUpperCase()))
        ) {
          const updated = {
            ...prev,
            code: nextCode ?? prev.code,
            discountType: nextPromo.discountType,
            discountValue: nextPromo.discountValue,
          };
          appliedPromoRef.current = updated;
          setAppliedPromo(updated);
        }
      }
      if (updates.giftCards && updates.giftCards.length > 0) {
        const balanceById = new Map(
          updates.giftCards.map((g) => [g.id, g.liveBalance]),
        );
        const prev = appliedGiftCardsRef.current;
        let changed = false;
        const next = prev.map((card) => {
          const liveBalance = balanceById.get(card.discountId);
          if (
            liveBalance !== undefined &&
            (Math.abs(card.discountValue - liveBalance) >= 0.005 ||
              (card.balance !== undefined &&
                Math.abs(card.balance - liveBalance) >= 0.005))
          ) {
            changed = true;
            return {
              ...card,
              discountValue: liveBalance,
              balance: liveBalance,
            };
          }
          return card;
        });
        if (changed) {
          appliedGiftCardsRef.current = next;
          setAppliedGiftCards(next);
        }
      }
    },
    [],
  );

  // Removing the last item also drops any applied codes —
  // only once the cart has loaded successfully so a transient network failure never wipes saved codes.
  useEffect(() => {
    if (!isLoading && hasLoadedCartSuccessfully && items.length === 0) {
      clearDiscounts();
      setCartPricingUpdatedNotice(null);
      try {
        localStorage.removeItem("checkout_form_data");
        localStorage.removeItem("checkout_form_drafts");
        localStorage.removeItem("pending_checkout_id");
      } catch {
        // Ignore storage access errors
      }
    }
  }, [isLoading, hasLoadedCartSuccessfully, items.length, clearDiscounts]);

  const syncDiscounts = useCallback(
    () => syncDiscountsFromDb(),
    [syncDiscountsFromDb],
  );

  // Monotonic mutation version + monotonic refresh sequence + latest refresh promise
  // + active-write counter + per-item write serialization prevent stale refreshCart()
  // responses from flashing older quantities/prices or prematurely clearing isLoading
  // when multiple refreshCart() calls overlap.
  const cartVersionRef = useRef(0);
  const refreshSeqRef = useRef(0);
  const completedRefreshSeqRef = useRef(0);
  const latestRefreshPromiseRef = useRef<Promise<{
    discountsChanged: boolean;
    hadPriceUpdates: boolean;
  }> | null>(null);
  const inFlightRefreshRef = useRef<{
    startVersion: number;
    wantsDiscountSync: boolean;
    promise: Promise<{ discountsChanged: boolean; hadPriceUpdates: boolean }>;
  } | null>(null);
  const itemsRef = useRef<CartItem[]>(items);
  itemsRef.current = items;
  const pendingDiscountSyncRef = useRef(false);
  const pendingPriceUpdateRef = useRef(false);
  const activeWritesRef = useRef(0);
  const itemQueueRef = useRef<Map<string, Promise<unknown>>>(new Map());
  const latestQtyByItemRef = useRef<Map<string, number>>(new Map());
  const pendingMutationsRef = useRef(0);
  pendingMutationsRef.current = pendingMutations;
  const lastFocusRefreshRef = useRef(0);

  const itemCount = useMemo(
    () =>
      hasLoadedCartSuccessfully
        ? items.reduce((sum, i) => sum + i.quantity, 0)
        : initialItemCount,
    [hasLoadedCartSuccessfully, initialItemCount, items],
  );
  const badgeCount = heldBadgeCount !== null ? heldBadgeCount : itemCount;
  const total = useMemo(
    () => items.reduce((sum, i) => sum + cartItemLineTotal(i), 0),
    [items],
  );

  const refreshCart = useCallback(
    async (options?: {
      skipDiscountSync?: boolean;
      force?: boolean;
    }): Promise<{
      discountsChanged: boolean;
      hadPriceUpdates: boolean;
      itemsSignature?: string;
    }> => {
      const wantsDiscountSync = !options?.skipDiscountSync;
      const startVersion = cartVersionRef.current;

      // Coalesce identical overlapping refreshes (e.g., CartProvider + CheckoutClient
      // both calling refreshCart() on initial mount) unless force=true is passed
      // after an external server-side cart/order mutation.
      const existingInFlight = inFlightRefreshRef.current;
      if (
        !options?.force &&
        existingInFlight &&
        existingInFlight.startVersion === startVersion &&
        (existingInFlight.wantsDiscountSync || !wantsDiscountSync)
      ) {
        return existingInFlight.promise;
      }

      if (wantsDiscountSync) {
        pendingDiscountSyncRef.current = true;
      }
      const seq = ++refreshSeqRef.current;

      const run = (async (): Promise<{
        discountsChanged: boolean;
        hadPriceUpdates: boolean;
        itemsSignature?: string;
      }> => {
        let discountsChanged = false;
        let hadPriceUpdates = false;
        let itemsSignature: string | undefined;
        try {
          const result = await getCart();
          const resultHadPriceUpdates = Boolean(
            result.success &&
              result.priceUpdates &&
              result.priceUpdates.length > 0,
          );
          if (resultHadPriceUpdates) {
            pendingPriceUpdateRef.current = true;
          }
          // If a newer refreshCart() started mid-flight, await IT instead of resolving
          // early with stale items or prematurely clearing isLoading.
          if (seq !== refreshSeqRef.current) {
            const newer = latestRefreshPromiseRef.current;
            const newerResult =
              newer && newer !== run
                ? await newer
                : { discountsChanged: false, hadPriceUpdates: false };
            // If the newer refresh already settled without seeing this call's
            // priceUpdates, consume pendingPriceUpdateRef now so it surfaces
            // immediately instead of leaking onto a later unrelated refresh.
            if (
              resultHadPriceUpdates &&
              pendingPriceUpdateRef.current &&
              completedRefreshSeqRef.current >= refreshSeqRef.current
            ) {
              pendingPriceUpdateRef.current = false;
              if (itemsRef.current.length > 0) {
                setCartPricingUpdatedNotice(
                  "Your cart pricing or applied discounts were updated. Please review your order before proceeding.",
                );
              }
              return { ...newerResult, hadPriceUpdates: true };
            }
            return newerResult;
          }
          // Discard stale response if a newer optimistic mutation happened mid-flight
          if (cartVersionRef.current !== startVersion) {
            return { discountsChanged: false, hadPriceUpdates: false };
          }
          if (result.success) {
            setHasLoadedCartSuccessfully(true);
            if (pendingPriceUpdateRef.current || resultHadPriceUpdates) {
              hadPriceUpdates = true;
              pendingPriceUpdateRef.current = false;
            }
            // Sort items by createdAt to ensure consistent order (first added = first displayed)
            const sortedItems = (result.items as CartItem[]).sort((a, b) => {
              return (
                new Date(a.createdAt).getTime() -
                new Date(b.createdAt).getTime()
              );
            });
            // Detect price updates reconciled by another open tab (reconcileCartPricing
            // only emits priceUpdates once when updating cart_item.price_at_add in Postgres).
            if (!hadPriceUpdates && itemsRef.current.length > 0) {
              const prevById = new Map(
                itemsRef.current.map((item) => [item.id, item]),
              );
              for (const nextItem of sortedItems) {
                const prevItem = prevById.get(nextItem.id);
                if (!prevItem) continue;
                // Skip On-Course Coaching player-count tier switches (where changing
                // quantity legitimately switches to another tier's per-player priceAtAdd).
                // Group sessions and series keep fixed unit prices regardless of quantity.
                const prevMeta = parseCartMetadata(prevItem.metadata);
                const nextMeta = parseCartMetadata(nextItem.metadata);
                if (
                  (prevMeta.isOnCourse || nextMeta.isOnCourse) &&
                  (prevItem.quantity !== nextItem.quantity ||
                    (prevMeta.packageId &&
                      nextMeta.packageId &&
                      prevMeta.packageId !== nextMeta.packageId) ||
                    (typeof prevMeta.playersCount === "number" &&
                      prevMeta.playersCount !== nextItem.quantity))
                ) {
                  continue;
                }
                const prevUnit =
                  cartItemLineTotal(prevItem) / Math.max(1, prevItem.quantity);
                const nextUnit =
                  cartItemLineTotal(nextItem) / Math.max(1, nextItem.quantity);
                if (
                  Math.abs(prevUnit - nextUnit) >= 0.005 ||
                  prevItem.priceAtAdd !== nextItem.priceAtAdd
                ) {
                  hadPriceUpdates = true;
                  break;
                }
              }
            }
            itemsRef.current = sortedItems;
            itemsSignature = sortedItems
              .map(
                (i) => `${i.id}:${i.quantity}:${cartItemLineTotal(i).toFixed(2)}`,
              )
              .join("|");
            setItems((prev) =>
              JSON.stringify(prev) === JSON.stringify(sortedItems)
                ? prev
                : sortedItems,
            );
            // Sync live discounts when the cart has items and either this call or an
            // earlier superseded refresh requested discount syncing.
            const shouldSyncDiscounts =
              (wantsDiscountSync || pendingDiscountSyncRef.current) &&
              sortedItems.length > 0;
            if (shouldSyncDiscounts) {
              pendingDiscountSyncRef.current = false;
              discountsChanged = await syncDiscountsFromDb();
            } else if (sortedItems.length === 0) {
              pendingDiscountSyncRef.current = false;
            }
            if (sortedItems.length > 0 && (hadPriceUpdates || discountsChanged)) {
              setCartPricingUpdatedNotice(
                "Your cart pricing or applied discounts were updated. Please review your order before proceeding.",
              );
            }
          }
        } catch (error) {
          console.error("Error refreshing cart:", error);
          if (seq !== refreshSeqRef.current) {
            const newer = latestRefreshPromiseRef.current;
            if (newer && newer !== run) {
              return await newer;
            }
          }
        } finally {
          if (seq === refreshSeqRef.current) {
            completedRefreshSeqRef.current = seq;
            setIsLoading(false);
          }
          if (inFlightRefreshRef.current?.promise === run) {
            inFlightRefreshRef.current = null;
          }
        }
        return { discountsChanged, hadPriceUpdates, itemsSignature };
      })();

      inFlightRefreshRef.current = {
        startVersion,
        wantsDiscountSync,
        promise: run,
      };
      latestRefreshPromiseRef.current = run;
      return run;
    },
    [syncDiscountsFromDb],
  );

  useEffect(() => {
    refreshCart();
  }, [refreshCart]);

  // Refresh cart items, badge count, and per-item availability when returning
  // to the tab/window (e.g., after cart changes or bookings in another tab).
  useEffect(() => {
    const syncOnReturn = () => {
      if (document.visibilityState === "hidden") return;
      if (pendingMutationsRef.current > 0) return;
      const now = Date.now();
      if (now - lastFocusRefreshRef.current < 1000) return;
      lastFocusRefreshRef.current = now;
      try {
        syncDiscountsFromStorage(localStorage.getItem(DISCOUNTS_STORAGE_KEY));
      } catch {
        // Ignore storage errors
      }
      void refreshCart();
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        syncOnReturn();
      }
    };

    window.addEventListener("focus", syncOnReturn);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.removeEventListener("focus", syncOnReturn);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [refreshCart, syncDiscountsFromStorage]);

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
    cartVersionRef.current += 1;
    activeWritesRef.current += 1;
    latestQtyByItemRef.current.delete(itemId);
    setPendingMutations((c) => c + 1);

    // Optimistic update: remove item from local state immediately
    setItems((prevItems) => prevItems.filter((item) => item.id !== itemId));

    // Sync with database and refresh only once ALL concurrent writes have settled
    try {
      await removeFromCart(itemId);
    } catch (error) {
      console.error("Error removing item:", error);
    } finally {
      activeWritesRef.current = Math.max(0, activeWritesRef.current - 1);
      if (activeWritesRef.current === 0) {
        await refreshCart();
      }
      setPendingMutations((c) => Math.max(0, c - 1));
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

    cartVersionRef.current += 1;
    activeWritesRef.current += 1;
    latestQtyByItemRef.current.set(itemId, quantity);
    setPendingMutations((c) => c + 1);

    // Apply optimistic quantity update immediately so rapid clicks never read stale state.
    // If the item was previously flagged unavailable strictly due to exceeding maxQuantity
    // and the new quantity is now within maxQuantity, clear the stale shortage flag in the
    // exact same render so the error box disappears together with the quantity update.
    setItems((prevItems) =>
      prevItems.map((item) => {
        if (item.id !== itemId) return item;
        const avail = item.availability;
        const wasQuantityShortage =
          avail &&
          !avail.isAvailable &&
          typeof avail.maxQuantity === "number" &&
          avail.maxQuantity > 0 &&
          item.quantity > avail.maxQuantity;
        if (wasQuantityShortage && quantity <= avail.maxQuantity!) {
          return {
            ...item,
            quantity,
            availability: {
              isAvailable: true,
              maxQuantity: avail.maxQuantity,
            },
          };
        }
        return { ...item, quantity };
      }),
    );

    // Serialize server writes per item so rapid clicks never commit out of order
    const prevTask = itemQueueRef.current.get(itemId) ?? Promise.resolve();
    const currentTask = prevTask
      .catch(() => undefined)
      .then(async (): Promise<{ success: boolean; error?: string }> => {
        try {
          // Coalesce rapid clicks: if an even newer quantity was already requested for this item, skip intermediate write
          if (latestQtyByItemRef.current.get(itemId) !== quantity) {
            return { success: true };
          }

          const result = await updateCartItem(itemId, quantity);
          if (!result.success) {
            console.warn("Cart quantity update rejected:", result.error);
            return { success: false, error: result.error };
          }
          if (
            "priceUpdates" in result &&
            Array.isArray(result.priceUpdates) &&
            result.priceUpdates.length > 0
          ) {
            pendingPriceUpdateRef.current = true;
          }
          return { success: true };
        } catch (error) {
          console.error("Error updating quantity:", error);
          return { success: false, error: "Failed to update quantity." };
        } finally {
          activeWritesRef.current = Math.max(0, activeWritesRef.current - 1);
          // Only reconcile from Postgres once every in-flight item write has committed
          if (activeWritesRef.current === 0) {
            await refreshCart();
          }
          setPendingMutations((c) => Math.max(0, c - 1));
        }
      });

    itemQueueRef.current.set(itemId, currentTask);
    return currentTask;
  };

  const clearCartItems = useCallback(async () => {
    cartVersionRef.current += 1;
    activeWritesRef.current += 1;
    latestQtyByItemRef.current.clear();
    setPendingMutations((c) => c + 1);

    // Clear local state immediately so the badge never lingers after checkout.
    appliedPromoRef.current = null;
    appliedGiftCardsRef.current = [];
    setItems([]);
    setAppliedPromo(null);
    setAppliedGiftCards([]);
    try {
      localStorage.removeItem("checkout_form_data");
      localStorage.removeItem("checkout_form_drafts");
      localStorage.removeItem("pending_checkout_id");
    } catch {
      // Ignore storage access errors
    }
    try {
      await emptyCart();
    } catch (error) {
      console.error("Error clearing cart:", error);
    } finally {
      activeWritesRef.current = Math.max(0, activeWritesRef.current - 1);
      if (activeWritesRef.current === 0) {
        await refreshCart();
      }
      setPendingMutations((c) => Math.max(0, c - 1));
    }
  }, [refreshCart]);

  // Calculate sales tax (Michigan 6%, inclusive or exclusive matching SALES_TAX_INCLUSIVE)
  // and discounts. Promo codes reduce the taxable subtotal before tax;
  // gift cards apply as payment after tax, exhausting each card completely
  // in the exact order it was typed in before touching the next card.
  const {
    taxAmount,
    discountAmount,
    promoDiscountAmount,
    giftCardAmount,
    giftCardAllocations,
    finalTotal,
  } = React.useMemo(() => {
    const TAX_RATE = 0.06;
    const round = (n: number) => Math.round(n * 100) / 100;

    // 1. Promo code lowers the price before tax
    const totalCents = Math.round(total * 100);
    const promoDiscountCents = appliedPromo
      ? appliedPromo.discountType === "percentage"
        ? Math.min(
            totalCents,
            Math.round((totalCents * appliedPromo.discountValue) / 100),
          )
        : Math.min(totalCents, Math.round(appliedPromo.discountValue * 100))
      : 0;
    const promoDiscount = promoDiscountCents / 100;
    const taxableSubtotalCents = Math.max(0, totalCents - promoDiscountCents);
    // Compute sales tax in exact integer cents to match lib/tax.ts
    const taxCents = taxInclusive
      ? taxableSubtotalCents - Math.round(taxableSubtotalCents / (1 + TAX_RATE))
      : Math.round(taxableSubtotalCents * TAX_RATE);
    const tax = taxCents / 100;
    const grossWithTaxCents = taxInclusive
      ? taxableSubtotalCents
      : taxableSubtotalCents + taxCents;
    const grossWithTax = grossWithTaxCents / 100;

    // 2. Gift cards pay toward what's left after tax, sequentially in typed-in order
    let remaining = grossWithTax;
    const allocations: GiftCardAllocation[] = [];
    for (const card of appliedGiftCards) {
      const used =
        remaining > 0 ? round(Math.min(remaining, card.discountValue)) : 0;
      allocations.push({ card, amount: used });
      remaining = Math.max(0, round(remaining - used));
    }
    const giftCardApplied = round(
      allocations.reduce((sum, entry) => sum + entry.amount, 0),
    );

    return {
      taxAmount: tax,
      promoDiscountAmount: promoDiscount,
      giftCardAmount: giftCardApplied,
      giftCardAllocations: allocations,
      discountAmount: round(promoDiscount + giftCardApplied),
      finalTotal: Math.max(0, round(grossWithTax - giftCardApplied)),
    };
  }, [appliedPromo, appliedGiftCards, total, taxInclusive]);

  return (
    <CartContext.Provider
      value={{
        items,
        itemCount,
        badgeCount,
        setHeldBadgeCount,
        total,
        taxAmount,
        taxInclusive,
        discountAmount,
        promoDiscountAmount,
        giftCardAmount,
        finalTotal,
        isLoading,
        isAddingToCart,
        isMutating: pendingMutations > 0,
        cartAnimationTrigger,
        addItem,
        removeItem,
        updateQuantity,
        clearCart: clearCartItems,
        refreshCart,
        syncDiscounts,
        appliedPromo,
        appliedGiftCard,
        appliedGiftCards,
        giftCardAllocations,
        applyDiscount,
        removeDiscount,
        clearDiscounts,
        syncDiscountValues,
        cartPricingUpdatedNotice,
        notifyCartPricingUpdated,
        clearCartPricingUpdatedNotice,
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
