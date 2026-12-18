import "server-only";

import { getAllPrograms } from "@/db/queries/programs";
import { parsePricingOptions } from "@/lib/pricing-options";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * GET /api/gift-cards/programs
 * Returns active programs with their prices for the gift card purchase page
 */
export async function GET() {
  try {
    const programs = await getAllPrograms();
    const activePrograms = programs
      .flatMap((p) => {
        if (!p.isActive) return [];
        if (p.schedulingType === "session") {
          const basePrice = parseFloat(p.price);
          if (!Number.isFinite(basePrice) || basePrice <= 0) return [];
          return [
            {
              id: p.id,
              name: p.name,
              type: p.type,
              schedulingType: p.schedulingType,
              duration: p.duration,
              price: p.price,
              description: p.description,
              pricingOptions: null,
            },
          ];
        }
        const validOptions = parsePricingOptions(p.pricingOptions).filter(
          (opt) => {
            const optPrice = parseFloat(String(opt.price));
            return Number.isFinite(optPrice) && optPrice > 0;
          },
        );
        if (validOptions.length === 0) return [];
        return [
          {
            id: p.id,
            name: p.name,
            type: p.type,
            schedulingType: p.schedulingType,
            duration: p.duration,
            price: p.price,
            description: p.description,
            pricingOptions: validOptions,
          },
        ];
      })
      .sort((a, b) => parseFloat(a.price) - parseFloat(b.price));

    return NextResponse.json(activePrograms);
  } catch (error) {
    console.error("Error fetching programs for gift cards:", error);
    return NextResponse.json(
      { error: "Failed to fetch programs" },
      { status: 500 },
    );
  }
}
