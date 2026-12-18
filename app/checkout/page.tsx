import { redirect } from "next/navigation";
import { getCartCount } from "@/app/actions/cart";
import { CheckoutClient } from "./CheckoutClient";
import React, { Suspense } from "react";

export default async function CheckoutPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const params = await searchParams;
  const isSuccess = params.success === "true";

  // Read-only count check so SSR never mutates DB prices and swallows priceUpdates
  // before CheckoutClient mounts and shows the red pricing-updated banner.
  const cartCount = await getCartCount();

  // If cart is empty and not on success page, redirect to cart
  if (cartCount.count === 0 && !isSuccess) {
    redirect("/cart");
  }

  return (
    <Suspense fallback={<div className="min-h-screen bg-gray-100" />}>
      <CheckoutClient />
    </Suspense>
  );
}
