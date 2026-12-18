import "server-only";

import { cache } from "react";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { siteSettings } from "@/db/schema";
import {
  DEFAULT_CALENDAR_RESET_DAY,
  DEFAULT_CALENDAR_RESET_MONTH,
  getActiveCutoffDateKey,
} from "@/lib/calendar-cutoff";

const DEFAULT_SETTINGS_ID = "default";

export const getCalendarResetSettings = cache(async () => {
  try {
    const rows = await db
      .select({
        calendarResetMonth: siteSettings.calendarResetMonth,
        calendarResetDay: siteSettings.calendarResetDay,
      })
      .from(siteSettings)
      .where(eq(siteSettings.id, DEFAULT_SETTINGS_ID))
      .limit(1);

    const row = rows[0];
    return {
      calendarResetMonth:
        row?.calendarResetMonth ?? DEFAULT_CALENDAR_RESET_MONTH,
      calendarResetDay: row?.calendarResetDay ?? DEFAULT_CALENDAR_RESET_DAY,
    };
  } catch (error) {
    console.error(
      "Failed to load site_settings; falling back to default Nov 1 cutoff:",
      error,
    );
    return {
      calendarResetMonth: DEFAULT_CALENDAR_RESET_MONTH,
      calendarResetDay: DEFAULT_CALENDAR_RESET_DAY,
    };
  }
});

/**
 * Request-cached active cutoff date ("YYYY-MM-DD" in America/New_York)
 * derived from the database-backed site_settings row.
 */
export const getCalendarResetCutoffDateKey = cache(
  async (): Promise<string> => {
    const { calendarResetMonth, calendarResetDay } =
      await getCalendarResetSettings();
    return getActiveCutoffDateKey(calendarResetMonth, calendarResetDay);
  },
);
