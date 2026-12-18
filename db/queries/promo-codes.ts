import "server-only";

import { db, withTransaction, type DbTransaction } from "@/db";
import { promoCode, promoCodeRedemption } from "@/db/schema";
import { and, eq, isNull, lt, or, sql } from "drizzle-orm";

export async function getPromoCodeByCode(code: string) {
  const result = await db
    .select()
    .from(promoCode)
    .where(eq(promoCode.code, code.toUpperCase()));
  return result[0] || null;
}

export async function getPromoCodeById(id: string) {
  const result = await db
    .select()
    .from(promoCode)
    .where(eq(promoCode.id, id));
  return result[0] || null;
}

export async function incrementPromoCodeUses(id: string) {
  const [updated] = await db
    .update(promoCode)
    .set({
      currentUses: sql`${promoCode.currentUses} + 1`,
    })
    .where(
      and(
        eq(promoCode.id, id),
        or(
          isNull(promoCode.maxUses),
          lt(promoCode.currentUses, promoCode.maxUses),
        ),
      ),
    )
    .returning();

  return updated || null;
}

export async function recordPromoCodeRedemption(
  params: {
    promoCodeId: string;
    promoCode: string;
    checkoutSessionId?: string;
    stripePaymentIntentId?: string;
    customerEmail?: string;
    customerName?: string;
    discountAmount: string;
    strictMaxUses?: boolean;
    expectedDiscountType?: string;
    expectedDiscountValue?: number;
  },
  outerTx?: DbTransaction,
) {
  const execute = async (tx: DbTransaction) => {
    if (params.checkoutSessionId) {
      const [existing] = await tx
        .select()
        .from(promoCodeRedemption)
        .where(
          eq(promoCodeRedemption.checkoutSessionId, params.checkoutSessionId),
        )
        .limit(1);

      if (existing) return existing;
    }

    const [codeRow] = await tx
      .select()
      .from(promoCode)
      .where(eq(promoCode.id, params.promoCodeId))
      .for("update");

    if (!codeRow) {
      throw new Error("The applied promo code is no longer available.");
    }

    if (params.strictMaxUses) {
      const now = new Date();
      if (!codeRow.isActive) {
        throw new Error("Promo code is no longer active");
      }
      if (codeRow.validFrom && now < new Date(codeRow.validFrom)) {
        throw new Error("Promo code is not yet valid");
      }
      if (codeRow.validUntil && now > new Date(codeRow.validUntil)) {
        throw new Error("Promo code has expired");
      }
      if (codeRow.maxUses !== null && codeRow.currentUses >= codeRow.maxUses) {
        throw new Error("Promo code has reached its maximum number of uses");
      }
      if (
        params.expectedDiscountType !== undefined &&
        codeRow.discountType !== params.expectedDiscountType
      ) {
        throw new Error(
          "Promo code discount type was updated. Please review your order total.",
        );
      }
      if (
        params.expectedDiscountValue !== undefined &&
        Math.abs(parseFloat(codeRow.discountValue) - params.expectedDiscountValue) >=
          0.005
      ) {
        throw new Error(
          "Promo code value was updated. Please review your order total.",
        );
      }
    }

    const [created] = await tx
      .insert(promoCodeRedemption)
      .values({
        promoCodeId: params.promoCodeId,
        promoCode: params.promoCode.toUpperCase(),
        checkoutSessionId: params.checkoutSessionId,
        stripePaymentIntentId: params.stripePaymentIntentId,
        customerEmail: params.customerEmail,
        customerName: params.customerName,
        discountAmount: params.discountAmount,
      })
      .returning();

    await tx
      .update(promoCode)
      .set({
        currentUses: sql`${promoCode.currentUses} + 1`,
      })
      .where(eq(promoCode.id, params.promoCodeId));

    return created;
  };

  if (outerTx) {
    return await execute(outerTx);
  }
  return await withTransaction(execute);
}

export async function getAllPromoCodes() {
  return await db
    .select()
    .from(promoCode)
    .orderBy(sql`${promoCode.createdAt} DESC`);
}
