import "server-only";

import { db } from "@/db";
import {
  adultRegistration,
  googleCalendarIntegration,
  juniorProgramRegistration,
  juniorRegistration,
  program,
  programSession,
  seriesSlotEnrollment,
} from "@/db/schema";
import { and, eq } from "drizzle-orm";
import { formatInTimeZone } from "date-fns-tz";
import { getEvents, updateEvent } from "@/lib/google-calendar";
import { sendScheduleConflictEmail } from "@/lib/email";
import { normalizeDateString, parseSchedule } from "@/lib/session-schedule";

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

/**
 * Checks if any other busy Google Calendar event overlaps [startDate, endDate]
 * (excluding `excludeEventId` and transparent/free/cancelled events).
 * If an overlap exists, sends a plain-text alert email to SITE_OWNER_EMAIL.
 */
export async function notifyIfGoogleCalendarConflict(params: {
  bookingTitle: string;
  startDate: Date;
  endDate: Date;
  excludeEventId?: string;
  source?: string;
}) {
  try {
    const activeIntegration = await getActiveGoogleCalendarIntegration();
    if (!activeIntegration) return;

    const events = await getEvents(
      activeIntegration.accessToken,
      activeIntegration.refreshToken || undefined,
      activeIntegration.calendarId,
      params.startDate.toISOString(),
      params.endDate.toISOString(),
      false,
      async (tokens) => {
        await updateGoogleCalendarTokens(activeIntegration.id, {
          accessToken: tokens.access_token || undefined,
          refreshToken: tokens.refresh_token || undefined,
        });
      },
    );

    const conflictingEvents: Array<{
      summary: string;
      startTime: string;
      endTime: string;
    }> = [];

    for (const ev of events || []) {
      if (!ev || ev.status === "cancelled") continue;
      if (params.excludeEventId && ev.id === params.excludeEventId) continue;
      // Ignore "free" (transparent) events
      if (ev.transparency === "transparent") continue;
      // Ignore legacy availability block events if any still remain
      if (
        ev.summary === "Adult Private Golf Instruction" ||
        ev.summary === "Junior Private Golf Instruction"
      ) {
        continue;
      }

      if (ev.start?.dateTime && ev.end?.dateTime) {
        const evStart = new Date(ev.start.dateTime);
        const evEnd = new Date(ev.end.dateTime);
        if (evStart < params.endDate && evEnd > params.startDate) {
          conflictingEvents.push({
            summary: ev.summary || "Busy Event",
            startTime: formatInTimeZone(
              evStart,
              "America/New_York",
              "h:mm a",
            ),
            endTime: formatInTimeZone(evEnd, "America/New_York", "h:mm a"),
          });
        }
      } else if (ev.start?.date) {
        // All-day busy event
        conflictingEvents.push({
          summary: ev.summary || "All-Day Event",
          startTime: "All Day",
          endTime: "All Day",
        });
      }
    }

    if (conflictingEvents.length > 0) {
      await sendScheduleConflictEmail({
        bookingTitle: params.bookingTitle,
        date: formatInTimeZone(
          params.startDate,
          "America/New_York",
          "EEEE, MMM d, yyyy",
        ),
        startTime: formatInTimeZone(
          params.startDate,
          "America/New_York",
          "h:mm a",
        ),
        endTime: formatInTimeZone(
          params.endDate,
          "America/New_York",
          "h:mm a",
        ),
        conflictingEvents,
        source: params.source,
      });
    }
  } catch (error) {
    console.error(
      "[GoogleCalendar] Failed to check/notify schedule conflict:",
      error,
    );
  }
}

/**
 * Updates Google Calendar events for a Program Session (group or series) so each
 * slot's summary & description reflect current enrolled count / max capacity and roster.
 */
export async function syncSessionEnrollmentToGoogleCalendar(
  programSessionId: string,
  targetSlots?: Array<{ date: string; startTime: string }>,
) {
  try {
    const activeIntegration = await getActiveGoogleCalendarIntegration();
    if (!activeIntegration) return;

    const [sessionRow] = await db
      .select()
      .from(programSession)
      .where(eq(programSession.id, programSessionId))
      .limit(1);

    if (!sessionRow) return;

    const [programRow] = await db
      .select()
      .from(program)
      .where(eq(program.id, sessionRow.programId))
      .limit(1);

    if (!programRow) return;

    const schedule = parseSchedule(sessionRow.schedule) as Array<{
      date: string;
      startTime: string;
      endTime: string;
      googleEventId?: string;
    }> | null;

    if (!schedule || schedule.length === 0) return;

    const calendarId =
      sessionRow.googleCalendarId || activeIntegration.calendarId;
    const isSeries = programRow.schedulingType === "series";

    const onTokens = async (tokens: {
      access_token?: string | null;
      refresh_token?: string | null;
    }) => {
      await updateGoogleCalendarTokens(activeIntegration.id, {
        accessToken: tokens.access_token || undefined,
        refreshToken: tokens.refresh_token || undefined,
      });
    };

    if (isSeries) {
      const maxCap =
        programRow.seriesCapacityPerSlot != null
          ? programRow.seriesCapacityPerSlot
          : sessionRow.capacity;

      const enrollments = await db.query.seriesSlotEnrollment.findMany({
        where: and(
          eq(seriesSlotEnrollment.programSessionId, programSessionId),
          eq(seriesSlotEnrollment.status, "confirmed"),
        ),
        with: {
          adultRegistration: true,
          juniorProgramRegistration: {
            with: {
              juniorRegistration: true,
            },
          },
        },
      });

      const targetKeySet = targetSlots
        ? new Set(
            targetSlots.map(
              (s) => `${normalizeDateString(s.date)}|${s.startTime}`,
            ),
          )
        : null;

      for (const slot of schedule) {
        if (!slot.googleEventId) continue;
        const slotDate = normalizeDateString(slot.date);
        const key = `${slotDate}|${slot.startTime}`;
        if (targetKeySet && !targetKeySet.has(key)) continue;

        const slotEnrollees = enrollments.filter(
          (e) =>
            normalizeDateString(e.slotDate) === slotDate &&
            e.slotStartTime === slot.startTime,
        );
        const names = slotEnrollees.map((e) => {
          if (e.adultRegistration) {
            return `${e.adultRegistration.firstName} ${e.adultRegistration.lastName}`;
          }
          const jr = e.juniorProgramRegistration?.juniorRegistration;
          if (jr) {
            return `${jr.childFirstName} ${jr.childLastName}`;
          }
          return "Participant";
        });

        const summary = `${programRow.name} - ${sessionRow.name} (${slotEnrollees.length}/${maxCap} Enrolled)`;
        const description = [
          programRow.description,
          "",
          `Type: ${programRow.type} (Series)`,
          `Capacity: ${slotEnrollees.length}/${maxCap}`,
          names.length > 0
            ? `\nEnrolled Participants:\n${names.map((n) => `- ${n}`).join("\n")}`
            : "\nNo participants enrolled yet.",
        ].join("\n");

        await updateEvent(
          activeIntegration.accessToken,
          activeIntegration.refreshToken || undefined,
          calendarId,
          slot.googleEventId,
          { summary, description },
          onTokens,
        );
      }
    } else {
      // Group session
      let names: string[] = [];
      if (programRow.type === "adult") {
        const regs = await db
          .select({
            firstName: adultRegistration.firstName,
            lastName: adultRegistration.lastName,
          })
          .from(adultRegistration)
          .where(
            and(
              eq(adultRegistration.programSessionId, programSessionId),
              eq(adultRegistration.paymentStatus, "paid"),
            ),
          );
        names = regs.map((r) => `${r.firstName} ${r.lastName}`);
      } else {
        const regs = await db
          .select({
            childFirstName: juniorRegistration.childFirstName,
            childLastName: juniorRegistration.childLastName,
          })
          .from(juniorProgramRegistration)
          .innerJoin(
            juniorRegistration,
            eq(
              juniorProgramRegistration.juniorRegistrationId,
              juniorRegistration.id,
            ),
          )
          .where(
            and(
              eq(juniorProgramRegistration.programSessionId, programSessionId),
              eq(juniorProgramRegistration.paymentStatus, "paid"),
            ),
          );
        names = regs.map((r) => `${r.childFirstName} ${r.childLastName}`);
      }

      const summary = `${programRow.name} - ${sessionRow.name} (${names.length}/${sessionRow.capacity} Enrolled)`;
      const description = [
        programRow.description,
        "",
        `Type: ${programRow.type}`,
        `Capacity: ${names.length}/${sessionRow.capacity}`,
        names.length > 0
          ? `\nEnrolled Participants:\n${names.map((n) => `- ${n}`).join("\n")}`
          : "\nNo participants enrolled yet.",
      ].join("\n");

      for (const slot of schedule) {
        if (!slot.googleEventId) continue;
        await updateEvent(
          activeIntegration.accessToken,
          activeIntegration.refreshToken || undefined,
          calendarId,
          slot.googleEventId,
          { summary, description },
          onTokens,
        );
      }
    }
  } catch (error) {
    console.error(
      "[GoogleCalendar] Failed to sync session enrollment count:",
      error,
    );
  }
}
