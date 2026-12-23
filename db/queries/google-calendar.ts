import "server-only";

import { db, withTransaction } from "@/db";
import {
  adultRegistration,
  googleCalendarIntegration,
  juniorProgramRegistration,
  juniorRegistration,
  program,
  programSession,
  seriesSlotEnrollment,
} from "@/db/schema";
import { and, desc, eq, sql } from "drizzle-orm";
import { formatInTimeZone } from "date-fns-tz";
import { getEventDescription, getEvents, updateEvent } from "@/lib/google-calendar";
import {
  buildSessionEventDescription,
  buildSessionEventSummary,
  computeGroupSessionSlotNumbers,
  withPreservedInstructorComments,
  type CalendarParticipant,
} from "@/lib/google-calendar-format";
import { sendScheduleConflictEmail } from "@/lib/email";
import {
  normalizeDateString,
  parseSchedule,
  resolveSlotCapacity,
} from "@/lib/session-schedule";

export async function getActiveGoogleCalendarIntegration(options?: {
  calendarId?: string | null;
}) {
  if (options?.calendarId) {
    const byCalendar = await db.query.googleCalendarIntegration.findFirst({
      where: and(
        eq(googleCalendarIntegration.calendarId, options.calendarId),
        eq(googleCalendarIntegration.isActive, true),
      ),
      orderBy: [desc(googleCalendarIntegration.updatedAt)],
    });
    if (byCalendar) return byCalendar;
  }
  return await db.query.googleCalendarIntegration.findFirst({
    where: eq(googleCalendarIntegration.isActive, true),
    orderBy: [desc(googleCalendarIntegration.updatedAt)],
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
      // Pad a day each side so all-day events still match evening (ET) lessons
      new Date(params.startDate.getTime() - 24 * 60 * 60 * 1000).toISOString(),
      new Date(params.endDate.getTime() + 24 * 60 * 60 * 1000).toISOString(),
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
        // Verify all-day event actually covers the booking's America/New_York calendar day
        const bookingDateNY = formatInTimeZone(
          params.startDate,
          "America/New_York",
          "yyyy-MM-dd",
        );
        const evStartDate = ev.start.date;
        const evEndDate = ev.end?.date;
        const overlapsDay = evEndDate
          ? evStartDate <= bookingDateNY && bookingDateNY < evEndDate
          : evStartDate === bookingDateNY;
        if (overlapsDay) {
          conflictingEvents.push({
            summary: ev.summary || "All-Day Event",
            startTime: "All Day",
            endTime: "All Day",
          });
        }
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
 * Compute (and unless dryRun, apply) the Google Calendar title/description for every
 * slot event of a session. Returns a fingerprint of the computed state, or null when
 * there is nothing to sync.
 */
async function applySessionEnrollmentSnapshot(
  programSessionId: string,
  targetSlots: Array<{ date: string; startTime: string }> | undefined,
  dryRun: boolean,
): Promise<string | null> {
  const written: string[] = [];
  {
    // Read snapshot in short DB queries and execute Google HTTP patches OUTSIDE
    // any open Postgres transaction or advisory lock.
    const [sessionRow] = await db
      .select()
      .from(programSession)
      .where(eq(programSession.id, programSessionId))
      .limit(1);

    if (!sessionRow || sessionRow.syncWithGoogleCalendar === false) return null;

    const activeIntegration = await getActiveGoogleCalendarIntegration({
      calendarId: sessionRow.googleCalendarId,
    });
    if (!activeIntegration) return null;

    const [programRow] = await db
      .select()
      .from(program)
      .where(eq(program.id, sessionRow.programId))
      .limit(1);

    if (!programRow) return null;

    const schedule = parseSchedule(sessionRow.schedule) as Array<{
      date: string;
      startTime: string;
      endTime: string;
      googleEventId?: string;
      instructorComments?: string;
      capacity?: number;
    }> | null;

    if (!schedule || schedule.length === 0) return null;

    const calendarId =
      sessionRow.googleCalendarId || activeIntegration.calendarId;
    const isSeries = programRow.schedulingType === "series";

    let currentAccessToken = activeIntegration.accessToken;
    let currentRefreshToken = activeIntegration.refreshToken || undefined;
    const onTokens = async (tokens: {
      access_token?: string | null;
      refresh_token?: string | null;
    }) => {
      if (tokens.access_token) currentAccessToken = tokens.access_token;
      if (tokens.refresh_token) currentRefreshToken = tokens.refresh_token;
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
        const participants: CalendarParticipant[] = slotEnrollees.map((e) => {
          if (e.adultRegistration) {
            return {
              name: `${e.adultRegistration.firstName} ${e.adultRegistration.lastName}`,
              email: e.adultRegistration.email,
              phone: e.adultRegistration.phoneNumber,
            };
          }
          const jr = e.juniorProgramRegistration?.juniorRegistration;
          if (jr) {
            return {
              name: `${jr.childFirstName} ${jr.childLastName}`,
              parentName: `${jr.primaryContactFirstName} ${jr.primaryContactLastName}`,
              email: jr.primaryContactEmail,
              phone: jr.primaryContactPhone,
            };
          }
          return { name: "Participant" };
        });

        const slotEffectiveCap = resolveSlotCapacity({
          slotCapacity: slot.capacity,
          isSeries: true,
          seriesCapacityPerSlot: maxCap,
          sessionCapacity: sessionRow.capacity,
        });
        const summary = buildSessionEventSummary({
          programName: programRow.name,
          sessionName: sessionRow.name,
          isSeries: true,
          enrolledCount: slotEnrollees.length,
          capacity: slotEffectiveCap,
        });
        const description = buildSessionEventDescription({
          programType: programRow.type,
          isSeries: true,
          enrolledCount: slotEnrollees.length,
          capacity: slotEffectiveCap,
          participants,
          instructorComments: slot.instructorComments,
        });

        written.push(
          JSON.stringify([slot.googleEventId, summary, description]),
        );
        if (dryRun) continue;
        try {
          const liveDesc = await getEventDescription(
            currentAccessToken,
            currentRefreshToken,
            calendarId,
            slot.googleEventId,
            onTokens,
          );
          const finalDescription = withPreservedInstructorComments(
            description,
            liveDesc,
            slot.instructorComments,
          );
          await updateEvent(
            currentAccessToken,
            currentRefreshToken,
            calendarId,
            slot.googleEventId,
            { summary, description: finalDescription },
            onTokens,
          );
        } catch (patchErr) {
          console.warn(
            `[GoogleCalendar] Failed to patch series slot event ${slot.googleEventId}:`,
            patchErr,
          );
        }
      }
    } else {
      const adultRegs = await db
        .select({
          firstName: adultRegistration.firstName,
          lastName: adultRegistration.lastName,
          email: adultRegistration.email,
          phoneNumber: adultRegistration.phoneNumber,
        })
        .from(adultRegistration)
        .where(
          and(
            eq(adultRegistration.programSessionId, programSessionId),
            eq(adultRegistration.paymentStatus, "paid"),
          ),
        );
      const juniorRegs = await db
        .select({
          childFirstName: juniorRegistration.childFirstName,
          childLastName: juniorRegistration.childLastName,
          primaryContactFirstName: juniorRegistration.primaryContactFirstName,
          primaryContactLastName: juniorRegistration.primaryContactLastName,
          primaryContactEmail: juniorRegistration.primaryContactEmail,
          primaryContactPhone: juniorRegistration.primaryContactPhone,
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
      const participants: CalendarParticipant[] = [
        ...adultRegs.map((r) => ({
          name: `${r.firstName} ${r.lastName}`,
          email: r.email,
          phone: r.phoneNumber,
        })),
        ...juniorRegs.map((r) => ({
          name: `${r.childFirstName} ${r.childLastName}`,
          parentName: `${r.primaryContactFirstName} ${r.primaryContactLastName}`,
          email: r.primaryContactEmail,
          phone: r.primaryContactPhone,
        })),
      ];

      const slotNumbers = computeGroupSessionSlotNumbers(schedule);

      for (const slot of schedule) {
        if (!slot.googleEventId) continue;
        const slotDate = normalizeDateString(slot.date);
        const numInfo = slotNumbers.get(`${slotDate}|${slot.startTime}`);
        const slotEffectiveCap = resolveSlotCapacity({
          slotCapacity: slot.capacity,
          isSeries: false,
          sessionCapacity: sessionRow.capacity,
        });
        const summary = buildSessionEventSummary({
          programName: programRow.name,
          sessionName: sessionRow.name,
          isSeries: false,
          enrolledCount: participants.length,
          capacity: slotEffectiveCap,
          sessionNumber: numInfo?.sessionNumber,
          totalSessions: numInfo?.totalSessions,
        });
        const description = buildSessionEventDescription({
          programType: programRow.type,
          isSeries: false,
          enrolledCount: participants.length,
          capacity: slotEffectiveCap,
          participants,
          sessionNumber: numInfo?.sessionNumber,
          totalSessions: numInfo?.totalSessions,
          instructorComments: slot.instructorComments,
        });

        written.push(
          JSON.stringify([slot.googleEventId, summary, description]),
        );
        if (dryRun) continue;
        try {
          const liveDesc = await getEventDescription(
            currentAccessToken,
            currentRefreshToken,
            calendarId,
            slot.googleEventId,
            onTokens,
          );
          const finalDescription = withPreservedInstructorComments(
            description,
            liveDesc,
            slot.instructorComments,
          );
          await updateEvent(
            currentAccessToken,
            currentRefreshToken,
            calendarId,
            slot.googleEventId,
            { summary, description: finalDescription },
            onTokens,
          );
        } catch (patchErr) {
          console.warn(
            `[GoogleCalendar] Failed to patch group slot event ${slot.googleEventId}:`,
            patchErr,
          );
        }
      }
    }
  }
  return JSON.stringify(written);
}

/**
 * Updates Google Calendar events for a Program Session (series or group) so each slot
 * shows accurate enrolled / capacity counts and participant names. Google HTTP calls run
 * OUTSIDE any Postgres transaction or advisory lock.
 *
 * Race safety: if two orders finish at the same moment, the patch that lands last could
 * carry an older snapshot. After patching we re-read the snapshot and patch again if it
 * changed, so the last writer always verifies its write and titles converge.
 */
export async function syncSessionEnrollmentToGoogleCalendar(
  programSessionId: string,
  targetSlots?: Array<{ date: string; startTime: string }>,
) {
  const MAX_ATTEMPTS = 3;
  try {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const applied = await applySessionEnrollmentSnapshot(
        programSessionId,
        targetSlots,
        false,
      );
      if (applied === null) return;
      const current = await applySessionEnrollmentSnapshot(
        programSessionId,
        targetSlots,
        true,
      );
      if (current === null || current === applied) return;
      // Enrollment changed while we were patching — loop to re-apply fresh state
    }
  } catch (error) {
    console.error(
      "[GoogleCalendar] Failed to sync session enrollment count:",
      error,
    );
  }
}
