"use client";

import React, { Suspense } from "react";
import CartContent from "./CartContent";

export default function CartPage() {
  return (
    <Suspense fallback={<div className="min-h-[calc(100svh-5.5rem)] bg-gray-100" />}>
      <CartContent />
    </Suspense>
  );
}
