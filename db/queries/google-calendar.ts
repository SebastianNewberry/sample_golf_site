import "server-only";

import { db } from "@/db";
import { googleCalendarIntegration } from "@/db/schema";
import { eq } from "drizzle-orm";

export async function getActiveGoogleCalendarIntegration() {
  return await db.query.googleCalendarIntegration.findFirst({
    where: eq(googleCalendarIntegration.isActive, true),
  });
}

export async function updateGoogleCalendarTokens(
  id: string,
  updates: { accessToken?: string; refreshToken?: string },
) {
  if (!updates.accessToken && !updates.refreshToken) return;
  await db
    .update(googleCalendarIntegration)
    .set(updates)
    .where(eq(googleCalendarIntegration.id, id));
}
