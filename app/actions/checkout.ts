"use server";

import { cookies } from "next/headers";
import stripe from "@/lib/stripe";
import { getCartWithItems, deleteCart } from "@/db/queries/cart";
import {
  createCheckoutSession,
  updateCheckoutSessionPaymentIntent,
  completeCheckoutSession,
} from "@/db/queries/checkout-sessions";
import {
  getGiftCardByCode,
  applyGiftCardRedemption,
} from "@/db/queries/gift-cards";
import {
  getPromoCodeByCode,
  recordPromoCodeRedemption,
} from "@/db/queries/promo-codes";

const CART_SESSION_COOKIE = "cart_session_id";

import { validateCartAvailability } from "@/app/actions/validation";
import { cartItemLineTotal } from "@/lib/pricing-options";
import { calculateSalesTax } from "@/lib/tax";
import { fromZonedTime } from "date-fns-tz";
import { formatTime12h, parseLocalDate } from "@/lib/session-schedule";
import { createAdultRegistration } from "@/db/queries/adult-registrations";
import {
  createJuniorRegistration,
  createJuniorProgramRegistration,
} from "@/db/queries/junior-registrations";
import { getOrCreateRegularUser } from "@/db/queries/users";
import {
  createBooking,
  checkTimeSlotAvailability,
} from "@/db/queries/bookings";
import {
  checkProgramSessionCapacity,
  createSeriesSlotEnrollment,
  getProgramById,
  getProgramSessionById,
  getSlotEnrollmentCount,
} from "@/db/queries/programs";
import { sendRegistrationConfirmationEmail } from "@/lib/email";
import {
  getActiveGoogleCalendarIntegration,
  updateGoogleCalendarTokens,
} from "@/db/queries/google-calendar";
import { createEvent } from "@/lib/google-calendar";

interface AdultFormData {
  firstName: string;
  lastName: string;
  email: string;
  phoneNumber: string;
  additionalComments?: string;
}

interface JuniorFormData {
  primaryContactFirstName: string;
  primaryContactLastName: string;
  primaryContactEmail: string;
  primaryContactPhone: string;
  phoneType: "mobile" | "home" | "work";
  preferredContactMethod: "text" | "email";
  childFirstName: string;
  childLastName: string;
  childAge: number;
  childExperienceLevel: string;
  hasOwnClubs: boolean;
  friendsToGroupWith?: string;
  additionalComments?: string;
}

interface CheckoutItem {
  cartItemId: string;
  programId: string;
  programSessionId?: string;
  registrationType: "adult" | "junior";
  formData: AdultFormData | JuniorFormData;
  metadata?: string;
}

interface CheckoutData {
  items: CheckoutItem[];
  totalAmount: number;
  discountCode?: string;
  discountType?: "gift_card" | "promo";
  discountId?: string;
  discountAmount?: number;
}

/**
 * Process checkout - creates payment intent with all form data stored in database
 * Registrations are created ONLY after payment succeeds (in webhook)
 */
export async function createCheckoutPaymentIntent(data: CheckoutData) {
  try {
    const cookieStore = await cookies();
    const sessionId = cookieStore.get(CART_SESSION_COOKIE)?.value;

    if (!sessionId) {
      return {
        success: false,
        error: "No cart session found",
      };
    }

    // Verify cart exists and matches
    const cart = await getCartWithItems(sessionId);

    if (!cart) {
      return {
        success: false,
        error: "Cart not found",
      };
    }

    // Validate items match cart (check total quantity)
    const totalCartItems = cart.items.reduce(
      (sum, item) => sum + item.quantity,
      0,
    );
    if (data.items.length !== totalCartItems) {
      return {
        success: false,
        error:
          "Cart has changed or is incomplete. Please refresh and try again.",
      };
    }

    // --------------------------------------------------------
    // CAPACITY CHECK
    // --------------------------------------------------------
    // Passing cart.items (which has metadata) to validation
    const availability = await validateCartAvailability(cart.items);
    if (!availability.valid) {
      let errorMessage = "Some items in your cart are no longer available.";

      if (availability.errors && Object.keys(availability.errors).length > 0) {
        const errorList = Object.values(availability.errors)
          .map((err) => `<li>${err}</li>`)
          .join("");
        errorMessage = `
          <p>The following issues were found:</p>
          <ul class="list-disc pl-5 my-2 text-sm text-left">
            ${errorList}
          </ul>
          <a href="/cart" class="text-blue-600 hover:underline mt-2 block font-medium">Return to Cart to fix issues</a>
        `;
      } else if (availability.error) {
        errorMessage = availability.error;
      }

      return {
        success: false,
        error: errorMessage,
      };
    }

    // Re-fetch cart after price reconciliation during validation
    const refreshedCart = await getCartWithItems(sessionId);
    if (!refreshedCart) {
      return { success: false, error: "Cart not found" };
    }

    // --------------------------------------------------------
    // STRICT TOTAL CALCULATION
    // --------------------------------------------------------
    const serverTotalAmount = refreshedCart.items.reduce((sum, item) => {
      return sum + cartItemLineTotal(item);
    }, 0);

    const primaryEmail = getPrimaryEmail(data.items[0]);
    const primaryName = getPrimaryName(data.items[0]);
    const checkoutId = crypto.randomUUID();

    // --------------------------------------------------------
    // SERVER-SIDE DISCOUNT & TAX VALIDATION
    // Promo codes reduce the taxable subtotal BEFORE sales tax.
    // Gift cards act as tender AFTER sales tax is calculated so
    // sales tax is still paid on the purchase.
    // --------------------------------------------------------
    let validatedPromoAmount = 0;
    let validatedGiftCardAmount = 0;
    let validatedDiscountAmount = 0;
    let discountMetadata: Record<string, string> = {};
    let validatedPromoId: string | undefined;
    let validatedGiftCardId: string | undefined;

    if (
      data.discountCode &&
      data.discountType === "promo" &&
      data.discountId
    ) {
      const promo = await getPromoCodeByCode(data.discountCode);
      if (promo && promo.isActive) {
        const isWithinLimits =
          promo.maxUses === null || promo.currentUses < promo.maxUses;
        const isWithinDates =
          (!promo.validFrom || new Date() >= promo.validFrom) &&
          (!promo.validUntil || new Date() <= promo.validUntil);

        if (isWithinLimits && isWithinDates) {
          if (promo.discountType === "percentage") {
            validatedPromoAmount = Math.min(
              serverTotalAmount,
              Math.round(
                serverTotalAmount * parseFloat(promo.discountValue),
              ) / 100,
            );
          } else {
            validatedPromoAmount = Math.min(
              serverTotalAmount,
              parseFloat(promo.discountValue),
            );
          }
          validatedPromoAmount = Math.round(validatedPromoAmount * 100) / 100;
          validatedPromoId = promo.id;
          discountMetadata = {
            promoCodeId: promo.id,
            promoAmount: validatedPromoAmount.toFixed(2),
            discountType: "promo",
            discountCode: data.discountCode,
          };
        }
      }
    }

    const taxableSubtotal = Math.max(
      0,
      Math.round((serverTotalAmount - validatedPromoAmount) * 100) / 100,
    );

    const taxResult = await calculateSalesTax({
      amountCents: Math.round(taxableSubtotal * 100),
      reference: checkoutId,
    });
    const taxAmount = taxResult.taxCents / 100;
    const grossTotalWithTax = taxResult.totalCents / 100;

    if (
      data.discountCode &&
      data.discountType === "gift_card" &&
      data.discountId
    ) {
      const giftCard = await getGiftCardByCode(data.discountCode);
      if (
        giftCard &&
        giftCard.isActive &&
        parseFloat(giftCard.currentBalance) > 0
      ) {
        const balance = parseFloat(giftCard.currentBalance);
        validatedGiftCardAmount =
          Math.round(Math.min(balance, grossTotalWithTax) * 100) / 100;
        validatedGiftCardId = giftCard.id;
        discountMetadata = {
          giftCardId: giftCard.id,
          giftCardAmount: validatedGiftCardAmount.toFixed(2),
          discountType: "gift_card",
          discountCode: data.discountCode,
        };
      }
    }

    validatedDiscountAmount =
      validatedGiftCardAmount > 0
        ? validatedGiftCardAmount
        : validatedPromoAmount;

    const chargeAmount = Math.max(
      0,
      Math.round((grossTotalWithTax - validatedGiftCardAmount) * 100) / 100,
    );
    const chargeAmountCents = Math.round(chargeAmount * 100);

    const discountLabel =
      validatedDiscountAmount > 0
        ? validatedGiftCardAmount > 0
          ? `Gift Card (${data.discountCode?.slice(0, 4)}...)`
          : `Promo (${data.discountCode})`
        : undefined;

    const normalizedItems = data.items.map((item) => {
      const cartMatch = refreshedCart.items.find(
        (ci) => ci.id === item.cartItemId,
      );
      return {
        cartItemId: item.cartItemId,
        programId: item.programId,
        programSessionId: item.programSessionId,
        registrationType: item.registrationType,
        formData: item.formData as unknown as Record<string, unknown>,
        metadata: cartMatch?.metadata || undefined,
        priceAtAdd: cartMatch?.priceAtAdd || "0",
      };
    });

    // Store checkout data in database
    const savedSession = await createCheckoutSession({
      checkoutId,
      cartId: cart.id,
      formData: {
        items: normalizedItems,
        orderSummary: {
          subtotalAmount: serverTotalAmount.toFixed(2),
          discountAmount: validatedDiscountAmount.toFixed(2),
          taxAmount: taxAmount.toFixed(2),
          totalAmount: chargeAmount.toFixed(2),
          taxInclusive: taxResult.inclusive,
          ...(discountLabel ? { discountLabel } : {}),
        },
      },
      totalAmount: chargeAmount.toFixed(2),
      taxAmount: taxAmount.toFixed(2),
      subtotalAmount: serverTotalAmount.toFixed(2),
      discountAmount: validatedDiscountAmount.toFixed(2),
      taxInclusive: taxResult.inclusive,
      promoCodeId: validatedPromoId,
      giftCardId: validatedGiftCardId,
      customerEmail: primaryEmail,
      customerName: primaryName,
    });

    console.log(
      `[Checkout] Created session ${checkoutId} with ${data.items.length} items. DB ID: ${savedSession.id}. Listed: $${serverTotalAmount}. Discount: $${validatedDiscountAmount}. Tax: $${taxAmount}. Charge: $${chargeAmount}. Inclusive: ${taxResult.inclusive}`,
    );

    // --------------------------------------------------------
    // FULL COVERAGE: Gift card or 100% promo covers entire order
    // Fulfill bookings, registrations, series enrollments & email directly
    // since Stripe payment & webhook are skipped.
    // --------------------------------------------------------
    if (chargeAmountCents <= 0 && validatedDiscountAmount > 0) {
      const syntheticPaymentId =
        validatedGiftCardId
          ? `gift_card_full_${checkoutId}`
          : `promo_full_${checkoutId}`;

      if (validatedGiftCardId && validatedGiftCardAmount > 0) {
        await applyGiftCardRedemption({
          giftCardId: validatedGiftCardId,
          amount: validatedGiftCardAmount,
          checkoutSessionId: savedSession.id,
          stripePaymentIntentId: syntheticPaymentId,
          customerEmail: primaryEmail,
          customerName: primaryName,
        });
      }
      if (validatedPromoId && validatedPromoAmount > 0) {
        await recordPromoCodeRedemption({
          promoCodeId: validatedPromoId,
          promoCode: data.discountCode || validatedPromoId,
          checkoutSessionId: savedSession.id,
          stripePaymentIntentId: syntheticPaymentId,
          customerEmail: primaryEmail,
          customerName: primaryName,
          discountAmount: validatedPromoAmount.toFixed(2),
        });
      }

      if (taxResult.calculationId) {
        try {
          await stripe.tax.transactions.createFromCalculation({
            calculation: taxResult.calculationId,
            reference: syntheticPaymentId,
          });
        } catch (taxError) {
          console.error(
            `[Checkout] Failed to record Stripe Tax transaction for ${syntheticPaymentId}:`,
            taxError,
          );
        }
      }

      await fulfillFullCoverageCheckout({
        items: normalizedItems,
        paymentId: syntheticPaymentId,
        totalAmount: chargeAmount.toFixed(2),
        recipientEmail: primaryEmail,
      });

      await updateCheckoutSessionPaymentIntent(checkoutId, syntheticPaymentId);
      await completeCheckoutSession(checkoutId);
      await deleteCart(cart.id);

      return {
        success: true,
        skipPayment: true,
        checkoutId,
        chargeAmount,
        taxAmount,
      };
    }

    // Create Stripe metadata
    const metadata: Record<string, string> = {
      checkoutId,
      cartId: cart.id,
      type: "cart_checkout",
      itemCount: data.items.length.toString(),
      reservationBookingIds: "[]",
      groupRegistrationIds: "[]",
      taxAmount: taxAmount.toFixed(2),
      taxInclusive: taxResult.inclusive ? "true" : "false",
      ...(taxResult.calculationId
        ? { taxCalculationId: taxResult.calculationId }
        : {}),
      ...discountMetadata,
    };

    // Create PaymentIntent (Embedded Checkout)
    const paymentIntent = await stripe.paymentIntents.create({
      amount: chargeAmountCents,
      currency: "usd",
      metadata: metadata,
      automatic_payment_methods: {
        enabled: true,
      },
      receipt_email: primaryEmail,
    });

    if (!paymentIntent.client_secret) {
      return {
        success: false,
        error: "Failed to create payment intent",
      };
    }

    // IMMEDIATELY save the Payment Intent ID to the session
    await updateCheckoutSessionPaymentIntent(checkoutId, paymentIntent.id);

    return {
      success: true,
      clientSecret: paymentIntent.client_secret,
      checkoutId,
      chargeAmount,
      taxAmount,
    };
  } catch (error) {
    console.error("Error processing checkout:", error);
    return {
      success: false,
      error: "Failed to process checkout. Please try again.",
    };
  }
}

function getPrimaryName(item: CheckoutItem): string {
  if (item.registrationType === "adult") {
    const data = item.formData as AdultFormData;
    return `${data.firstName} ${data.lastName}`.trim();
  }
  const data = item.formData as JuniorFormData;
  return `${data.primaryContactFirstName} ${data.primaryContactLastName}`.trim();
}

function getPrimaryEmail(item: CheckoutItem): string {
  if (item.registrationType === "adult") {
    return (item.formData as AdultFormData).email;
  } else {
    return (item.formData as JuniorFormData).primaryContactEmail;
  }
}

/**
 * Clear cart after successful payment
 */
export async function clearCartAfterPayment(cartId: string) {
  try {
    await deleteCart(cartId);
    return { success: true };
  } catch (error) {
    console.error("Error clearing cart:", error);
    return { success: false };
  }
}

interface NormalizedCheckoutItem {
  cartItemId: string;
  programId: string;
  programSessionId?: string;
  registrationType: "adult" | "junior";
  formData: Record<string, unknown>;
  metadata?: string;
  priceAtAdd: string;
}

async function createRegistrationForItem(
  item: NormalizedCheckoutItem,
  paymentId: string,
  paymentStatus: "paid" | "failed" = "paid",
  bookingId?: string,
) {
  const itemPrice = Number(item.priceAtAdd || 0).toFixed(2);

  if (item.registrationType === "adult") {
    const f = item.formData as unknown as AdultFormData;
    const user = await getOrCreateRegularUser({
      firstName: f.firstName,
      lastName: f.lastName,
      email: f.email,
      phoneNumber: f.phoneNumber,
    });

    const reg = await createAdultRegistration({
      userId: user.id,
      programId: item.programId,
      programSessionId: item.programSessionId,
      firstName: f.firstName,
      lastName: f.lastName,
      email: f.email,
      phoneNumber: f.phoneNumber,
      additionalComments: f.additionalComments,
      bookingId,
      stripePaymentIntentId: paymentId,
      paymentStatus,
      paymentAmount: itemPrice,
    });

    return { adultRegId: reg.id };
  }

  const f = item.formData as unknown as JuniorFormData;
  const user = await getOrCreateRegularUser({
    firstName: f.primaryContactFirstName,
    lastName: f.primaryContactLastName,
    email: f.primaryContactEmail,
    phoneNumber: f.primaryContactPhone,
  });

  const juniorReg = await createJuniorRegistration({
    userId: user.id,
    bookingId,
    primaryContactFirstName: f.primaryContactFirstName,
    primaryContactLastName: f.primaryContactLastName,
    primaryContactEmail: f.primaryContactEmail,
    primaryContactPhone: f.primaryContactPhone,
    phoneType: f.phoneType,
    preferredContactMethod: f.preferredContactMethod,
    childFirstName: f.childFirstName,
    childLastName: f.childLastName,
    childAge: f.childAge,
    childExperienceLevel: f.childExperienceLevel,
    hasOwnClubs: f.hasOwnClubs,
    friendsToGroupWith: f.friendsToGroupWith,
    additionalComments: f.additionalComments,
  });

  const programReg = await createJuniorProgramRegistration({
    juniorRegistrationId: juniorReg.id,
    programId: item.programId,
    programSessionId: item.programSessionId,
    stripePaymentIntentId: paymentId,
    paymentStatus,
    paymentAmount: itemPrice,
  });

  return { juniorProgramRegId: programReg.id };
}

/**
 * Fulfill an order completely covered by a gift card or 100% promo code
 * (where Stripe PaymentIntent & webhook are skipped).
 */
async function fulfillFullCoverageCheckout(params: {
  items: NormalizedCheckoutItem[];
  paymentId: string;
  totalAmount: string;
  recipientEmail: string;
}) {
  const { items, paymentId, totalAmount, recipientEmail } = params;

  // 1. Private Instruction Bookings (grouped by time slot)
  const bookingGroups = new Map<
    string,
    {
      slot: { date: string; startTime: string; endTime: string };
      items: NormalizedCheckoutItem[];
    }
  >();

  for (const item of items) {
    if (!item.metadata) continue;
    const programData = await getProgramById(item.programId);
    if (programData?.schedulingType === "series") continue;

    try {
      const slotData = JSON.parse(item.metadata);
      const slots: Array<{ date: string; startTime: string; endTime: string }> =
        slotData.slots || (slotData.date ? [slotData] : []);

      for (const slot of slots) {
        const key = `${slot.date}-${slot.startTime}-${slot.endTime}`;
        const existing = bookingGroups.get(key) ?? { slot, items: [] };
        existing.items.push(item);
        bookingGroups.set(key, existing);
      }
    } catch (err) {
      console.error("[Checkout] Failed to parse private metadata:", err);
    }
  }

  for (const [, group] of bookingGroups.entries()) {
    const { slot, items: groupItems } = group;
    const startDate = fromZonedTime(
      `${slot.date} ${slot.startTime}`,
      "America/New_York",
    );
    const endDate = fromZonedTime(
      `${slot.date} ${slot.endTime}`,
      "America/New_York",
    );

    const firstItem = groupItems[0];
    const ownerUser =
      firstItem.registrationType === "adult"
        ? await getOrCreateRegularUser({
            firstName: (firstItem.formData as unknown as AdultFormData)
              .firstName,
            lastName: (firstItem.formData as unknown as AdultFormData).lastName,
            email: (firstItem.formData as unknown as AdultFormData).email,
            phoneNumber: (firstItem.formData as unknown as AdultFormData)
              .phoneNumber,
          })
        : await getOrCreateRegularUser({
            firstName: (firstItem.formData as unknown as JuniorFormData)
              .primaryContactFirstName,
            lastName: (firstItem.formData as unknown as JuniorFormData)
              .primaryContactLastName,
            email: (firstItem.formData as unknown as JuniorFormData)
              .primaryContactEmail,
            phoneNumber: (firstItem.formData as unknown as JuniorFormData)
              .primaryContactPhone,
          });

    const availability = await checkTimeSlotAvailability(startDate, endDate);
    const status = availability.available ? "confirmed" : "conflict";

    const participantLines = groupItems.map((cItem) => {
      if (cItem.registrationType === "adult") {
        const f = cItem.formData as unknown as AdultFormData;
        return `- ${f.firstName} ${f.lastName} (adult)`;
      }
      const f = cItem.formData as unknown as JuniorFormData;
      return `- ${f.childFirstName} ${f.childLastName} (junior)`;
    });

    const notes = [
      `Private Lesson Group (${groupItems.length} participants)`,
      ...participantLines,
      !availability.available ? "[CONFLICT - REFUND NEEDED]" : null,
    ]
      .filter(Boolean)
      .join("\n");

    const firstTypeLabel =
      firstItem.registrationType === "adult" ? "Adult" : "Junior";
    const title = `${firstTypeLabel} Lesson (${groupItems.length} participant${groupItems.length === 1 ? "" : "s"})`;

    let googleCalendarEventId: string | undefined;
    let googleCalendarId: string | undefined;

    if (availability.available) {
      try {
        const activeIntegration = await getActiveGoogleCalendarIntegration();
        if (activeIntegration) {
          const gEvent = await createEvent(
            activeIntegration.accessToken,
            activeIntegration.refreshToken || undefined,
            activeIntegration.calendarId,
            {
              summary: title,
              description: notes,
              start: {
                dateTime: startDate.toISOString(),
                timeZone: "America/New_York",
              },
              end: {
                dateTime: endDate.toISOString(),
                timeZone: "America/New_York",
              },
              colorId: firstItem.registrationType === "adult" ? "6" : "10",
            },
            async (tokens) => {
              await updateGoogleCalendarTokens(activeIntegration.id, {
                accessToken: tokens.access_token || undefined,
                refreshToken: tokens.refresh_token || undefined,
              });
            },
          );
          googleCalendarEventId = gEvent.id || undefined;
          googleCalendarId = activeIntegration.calendarId;
        }
      } catch (gErr) {
        console.error(
          "[Checkout] Failed to create Google Calendar event for private booking:",
          gErr,
        );
      }
    }

    const newBooking = await createBooking(
      {
        title,
        userId: ownerUser.id,
        startTime: startDate,
        endTime: endDate,
        type: firstItem.registrationType,
        status,
        notes,
        googleCalendarEventId,
        googleCalendarId,
      },
      [],
    );

    for (const cItem of groupItems) {
      await createRegistrationForItem(cItem, paymentId, "paid", newBooking.id);
    }
  }

  // 2. Series Registrations
  for (const item of items) {
    if (!item.metadata || !item.programId) continue;
    const programData = await getProgramById(item.programId);
    if (!programData || programData.schedulingType !== "series") continue;

    let slots: Array<{ date: string; startTime: string; endTime: string }> = [];
    let hasOverbookedSlot = false;
    const capacity = programData.seriesCapacityPerSlot || 999;

    try {
      const slotData = JSON.parse(item.metadata);
      slots = slotData.slots || (slotData.date ? [slotData] : []);

      if (item.programSessionId) {
        for (const slot of slots) {
          const enrolledCount = await getSlotEnrollmentCount(
            item.programSessionId,
            slot.date,
            slot.startTime,
          );
          if (enrolledCount >= capacity) {
            hasOverbookedSlot = true;
            break;
          }
        }
      }
    } catch (err) {
      console.error("[Checkout] Failed to parse series metadata:", err);
    }

    const paymentStatus: "paid" | "failed" = hasOverbookedSlot
      ? "failed"
      : "paid";
    const regResult = await createRegistrationForItem(
      item,
      paymentId,
      paymentStatus,
    );

    if (item.programSessionId) {
      for (const slot of slots) {
        const enrolledCount = await getSlotEnrollmentCount(
          item.programSessionId,
          slot.date,
          slot.startTime,
        );
        if (enrolledCount >= capacity) continue;

        await createSeriesSlotEnrollment({
          programSessionId: item.programSessionId,
          slotDate: slot.date,
          slotStartTime: slot.startTime,
          slotEndTime: slot.endTime,
          status: "confirmed",
          ...(regResult.adultRegId
            ? { adultRegistrationId: regResult.adultRegId }
            : {}),
          ...(regResult.juniorProgramRegId
            ? { juniorProgramRegistrationId: regResult.juniorProgramRegId }
            : {}),
        });
      }
    }
  }

  // 3. Group Session Registrations
  for (const item of items) {
    if (item.metadata || !item.programId) continue;

    let paymentStatus: "paid" | "failed" = "paid";
    if (item.programSessionId) {
      const capacityCheck = await checkProgramSessionCapacity(
        item.programSessionId,
      );
      if (!capacityCheck.available) {
        paymentStatus = "failed";
      }
    }

    await createRegistrationForItem(item, paymentId, paymentStatus);
  }

  // 4. Send Confirmation Email
  if (recipientEmail) {
    try {
      const emailItems = await Promise.all(
        items.map(async (item) => {
          const programData = await getProgramById(item.programId);
          const programName = programData ? programData.name : "Golf Program";
          let sessionInfo: string | undefined;
          let startDate: Date | undefined;
          let sessionDates: { date: string; time: string }[] = [];

          if (item.metadata) {
            try {
              const meta = JSON.parse(item.metadata);
              const slots: Array<{
                date: string;
                startTime: string;
                endTime: string;
              }> = meta.slots || (meta.date ? [meta] : []);

              if (slots.length > 0) {
                startDate = parseLocalDate(slots[0].date);
                sessionDates = slots.map((s) => {
                  const d = parseLocalDate(s.date);
                  return {
                    date: d.toLocaleDateString("en-US", {
                      weekday: "long",
                      month: "long",
                      day: "numeric",
                      year: "numeric",
                    }),
                    time: formatTime12h(s.startTime),
                  };
                });
                sessionInfo = sessionDates
                  .map((sd) => `${sd.date} at ${sd.time}`)
                  .join("; ");
              }
            } catch {
              // Ignore metadata formatting errors
            }
          } else if (item.programSessionId) {
            const session = await getProgramSessionById(item.programSessionId);
            if (session?.schedule) {
              try {
                const schedule =
                  typeof session.schedule === "string"
                    ? JSON.parse(session.schedule)
                    : session.schedule;
                if (Array.isArray(schedule) && schedule.length > 0) {
                  const firstDate = parseLocalDate(schedule[0].date);
                  startDate = firstDate;
                  const formattedDate = firstDate.toLocaleDateString("en-US", {
                    weekday: "long",
                    month: "long",
                    day: "numeric",
                    year: "numeric",
                  });
                  sessionDates = [
                    {
                      date: formattedDate,
                      time: formatTime12h(schedule[0].startTime),
                    },
                  ];
                  sessionInfo = `${formattedDate} at ${formatTime12h(schedule[0].startTime)}`;
                }
              } catch {
                // Ignore schedule parse error
              }
            } else if (session) {
              sessionInfo = session.name;
              if (session.startDate) startDate = new Date(session.startDate);
            }
          }

          return {
            programName,
            registrationType: item.registrationType,
            formData: item.formData as unknown as AdultFormData & JuniorFormData,
            sessionInfo,
            sessionDates: sessionDates.length > 0 ? sessionDates : undefined,
            price: Number(item.priceAtAdd || 0).toFixed(2),
            startDate,
          };
        }),
      );

      await sendRegistrationConfirmationEmail({
        to: recipientEmail,
        items: emailItems,
        totalAmount,
        paymentId,
      });
    } catch (emailErr) {
      console.error(
        "[Checkout] Failed to send full-coverage confirmation email:",
        emailErr,
      );
    }
  }
}
