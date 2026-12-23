import "server-only";

import { db } from "@/db";
import { program, programSession } from "@/db/schema";
import { and, eq } from "drizzle-orm";
import { formatInTimeZone } from "date-fns-tz";
import { zonedSlotTimeToUtc } from "@/lib/session-schedule";
import {
  extractBookedSessions,
  filterAvailableSlots,
  toESTTimeString,
  type RawSlot,
  type TimeSlot,
} from "@/lib/availability";
import { getActiveBookingsByType } from "@/db/queries/bookings";
import { getInstructorAvailability } from "@/db/queries/programs";

const PRIVATE_PROGRAM_IDS = {
  adult: "f89b62ee-ffda-421d-a525-8bd2a580f24e",
  junior: "754bf4be-0ef6-4123-b5ff-b107e03c2f10",
} as const;

export type PrivateInstructionAudience = keyof typeof PRIVATE_PROGRAM_IDS;

/**
 * Open lesson times for one private-instruction page.
 * Subtracts ALL confirmed bookings (Adult & Junior) AND ALL active group/series
 * program sessions, and trims past dates/times in America/New_York without
 * dropping today's remaining afternoon availability.
 */
export async function getPrivateInstructionSlots(
  type: PrivateInstructionAudience,
): Promise<TimeSlot[]> {
  const [realBookings, availabilityData, activeSessions] = await Promise.all([
    getActiveBookingsByType(type),
    getInstructorAvailability(type),
    db
      .select({
        id: programSession.id,
        programId: programSession.programId,
        name: programSession.name,
        startDate: programSession.startDate,
        endDate: programSession.endDate,
        schedule: programSession.schedule,
        isActive: programSession.isActive,
      })
      .from(programSession)
      .innerJoin(program, eq(programSession.programId, program.id))
      .where(
        and(eq(programSession.isActive, true), eq(program.isActive, true)),
      ),
  ]);

  const bookedSessions = [
    ...extractBookedSessions(activeSessions),
    // Split bookings that cross midnight into one block per Eastern day, so
    // each day's availability is reduced correctly.
    ...realBookings.flatMap((booking) => {
      const startDt = new Date(booking.startTime);
      const endDt = new Date(booking.endTime);
      const dayOf = (d: Date) =>
        d.toLocaleDateString("en-CA", { timeZone: "America/New_York" });
      const startDay = dayOf(startDt);
      const endDay = dayOf(endDt);
      const endHHMM = toESTTimeString(endDt);
      if (startDay === endDay) {
        return [{ date: startDt, startTime: toESTTimeString(startDt), endTime: endHHMM }];
      }
      const spans: Array<{ date: Date; startTime: string; endTime: string }> = [];
      let cursor = new Date(`${startDay}T12:00:00Z`);
      for (let i = 0; i < 366; i++) {
        const curDay = cursor.toISOString().split("T")[0];
        if (curDay > endDay) break;
        const isFirst = curDay === startDay;
        const isLast = curDay === endDay;
        if (!(isLast && endHHMM === "00:00")) {
          spans.push({
            date: isFirst ? startDt : new Date(`${curDay}T12:00:00Z`),
            startTime: isFirst ? toESTTimeString(startDt) : "00:00",
            endTime: isLast ? endHHMM : "24:00",
          });
        }
        cursor = new Date(cursor.getTime() + 24 * 60 * 60 * 1000);
      }
      return spans;
    }),
  ];

  const rawSlots: RawSlot[] = availabilityData.flatMap((entry) => {
    let parsed: unknown = entry.schedule;
    if (typeof parsed === "string") {
      try {
        parsed = JSON.parse(parsed);
      } catch {
        return [];
      }
    }
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((slot) => {
      if (typeof slot !== "object" || slot === null) return [];
      const record = slot as Record<string, unknown>;
      if (
        typeof record.date !== "string" ||
        typeof record.startTime !== "string" ||
        typeof record.endTime !== "string"
      ) {
        return [];
      }
      return [
        {
          date: record.date,
          startTime: record.startTime,
          endTime: record.endTime,
        },
      ];
    });
  });

  const filtered = filterAvailableSlots(rawSlots, bookedSessions);

  // Trim past dates and advance today's startTime to the next 30-minute boundary
  // so remaining afternoon windows stay bookable after the morning startTime passes.
  const now = new Date();
  const todayEST = formatInTimeZone(now, "America/New_York", "yyyy-MM-dd");
  const nowMinutesEST = (() => {
    const [h, m] = formatInTimeZone(now, "America/New_York", "HH:mm")
      .split(":")
      .map(Number);
    return h * 60 + m;
  })();
  // Round up to next 30-min increment strictly in the future
  const nextBookableMinutes = Math.ceil((nowMinutesEST + 1) / 30) * 30;
  const toHHMM = (mins: number) =>
    `${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;

  const futureSlots: TimeSlot[] = [];
  for (const slot of filtered) {
    const dateKey =
      typeof slot.date === "string"
        ? slot.date.split("T")[0]
        : formatInTimeZone(slot.date, "America/New_York", "yyyy-MM-dd");

    if (dateKey < todayEST) continue;

    if (dateKey === todayEST) {
      const [sH, sM] = slot.startTime.split(":").map(Number);
      const [eH, eM] = slot.endTime.split(":").map(Number);
      const startMins = sH * 60 + sM;
      const endMins = eH * 60 + eM;

      if (endMins <= nextBookableMinutes) continue;
      const adjustedStart = Math.max(startMins, nextBookableMinutes);
      if (adjustedStart >= endMins) continue;

      futureSlots.push({
        date: dateKey,
        startTime: toHHMM(adjustedStart),
        endTime: slot.endTime,
      });
    } else {
      const endInstant = zonedSlotTimeToUtc(
        dateKey,
        slot.endTime,
        "America/New_York",
      );
      if (endInstant > now) {
        futureSlots.push({
          date: dateKey,
          startTime: slot.startTime,
          endTime: slot.endTime,
        });
      }
    }
  }

  return futureSlots;
}
