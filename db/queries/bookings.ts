import "server-only";

import { db } from "@/db";
import {
  booking,
  NewBooking,
  adultRegistration,
  juniorRegistration,
  program,
  programSession,
  instructorAvailability,
} from "@/db/schema";
import { eq, and, lt, gt, ne, inArray } from "drizzle-orm";
import { fromZonedTime } from "date-fns-tz";
import {
  normalizeDateString,
  parseSchedule,
} from "@/lib/session-schedule";

// Get ALL bookings (including cancelled/expired)
export async function getBookingsByType(type: "adult" | "junior") {
  return await db.select().from(booking).where(eq(booking.type, type));
}

// Get only ACTIVE bookings (Confirmed + Conflict)
export async function getActiveBookingsByType(type: "adult" | "junior") {
  return await db
    .select()
    .from(booking)
    .where(inArray(booking.status, ["confirmed", "conflict"]));
}

export async function getAllBookings() {
  return await db.select().from(booking);
}

// NOTE: neon-http driver does not fully support transactions in all modes.
// We use manual consistency handling here.
export async function createBooking(
  data: NewBooking,
  participants: any[], // Type loose here as we handle specific tables inside
) {
  // 1. Create the booking record
  const [newBooking] = await db.insert(booking).values(data).returning();

  // 2. If no participants, we are done
  if (participants.length === 0) {
    return newBooking;
  }

  // 3. Try to add participants
  try {
    const type = data.type;

    if (type === 'adult') {
      const adultParticipants = participants.map(p => ({
        bookingId: newBooking.id,
        firstName: p.firstName,
        lastName: p.lastName,
        email: p.email,
        phoneNumber: p.phoneNumber,
        phoneType: p.phoneType || null,
        preferredContactMethod: p.preferredContactMethod || null,
        hasOwnClubs: p.hasOwnClubs || false,
        additionalComments: p.additionalComments || null,
        userId: data.userId || p.userId, // fallback
      }));

      const validAdults = adultParticipants.map(p => ({
        ...p,
        userId: p.userId || newBooking.userId, // Use booking owner if no specific user
      })).filter(p => p.userId);

      if (validAdults.length > 0) {
        await db.insert(adultRegistration).values(validAdults as any);
      }
    } else {
      const juniorParticipants = participants.map(p => ({
        bookingId: newBooking.id,
        // Junior fields
        primaryContactFirstName: p.primaryContactFirstName,
        primaryContactLastName: p.primaryContactLastName,
        primaryContactEmail: p.primaryContactEmail,
        primaryContactPhone: p.primaryContactPhone,
        childFirstName: p.childFirstName,
        childLastName: p.childLastName,
        childAge: p.childAge,
        childExperienceLevel: p.childExperienceLevel,
        phoneType: p.phoneType,
        preferredContactMethod: p.preferredContactMethod,
        hasOwnClubs: p.hasOwnClubs,
        friendsToGroupWith: p.friendsToGroupWith || null,
        additionalComments: p.additionalComments || null,
        userId: data.userId || p.userId,
      }));

      const validJuniors = juniorParticipants.map(p => ({
        ...p,
        userId: p.userId || newBooking.userId,
      })).filter(p => p.userId);

      if (validJuniors.length > 0) {
        await db.insert(juniorRegistration).values(validJuniors as any);
      }
    }

  } catch (error) {
    // 4. If participant insertion fails, ROLLBACK manually
    console.error("Failed to add participants, rolling back booking:", error);
    try {
      await db.delete(booking).where(eq(booking.id, newBooking.id));
    } catch (deleteError) {
      console.error(
        "CRITICAL: Failed to rollback booking after participant failure:",
        deleteError,
      );
    }
    throw error; // Rethrow original error
  }

  return newBooking;
}

export async function checkTimeSlotAvailability(
  startTime: Date,
  endTime: Date,
  excludeBookingId?: string,
  _excludeCheckoutId?: string,
) {
  if (
    Number.isNaN(startTime.getTime()) ||
    Number.isNaN(endTime.getTime()) ||
    endTime <= startTime
  ) {
    return {
      available: false,
      reason: "invalid_time" as const,
    };
  }

  // 1. Check confirmed and conflict bookings across ALL types (adult & junior share the instructor)
  // Overlap logic: (StartA < EndB) and (EndA > StartB)
  const overlapConditions = [
    lt(booking.startTime, endTime),
    gt(booking.endTime, startTime),
    inArray(booking.status, ["confirmed", "conflict"]),
  ];
  if (excludeBookingId) {
    overlapConditions.push(ne(booking.id, excludeBookingId));
  }

  const conflictingBookings = await db
    .select({ id: booking.id, status: booking.status })
    .from(booking)
    .where(and(...overlapConditions))
    .limit(1);

  if (conflictingBookings.length > 0) {
    return {
      available: false,
      reason: "fully_booked" as const,
    };
  }

  // 2. Check active group & series program sessions (of active programs) so private lessons cannot overlap scheduled classes
  // Widen endDate pre-filter by 24h so midnight-UTC endDates never miss same-day afternoon/evening slots.
  const dayBufferStart = new Date(startTime.getTime() - 24 * 60 * 60 * 1000);
  const overlappingSessions = await db
    .select({
      id: programSession.id,
      startDate: programSession.startDate,
      endDate: programSession.endDate,
      schedule: programSession.schedule,
    })
    .from(programSession)
    .innerJoin(program, eq(programSession.programId, program.id))
    .where(
      and(
        eq(programSession.isActive, true),
        eq(program.isActive, true),
        lt(programSession.startDate, endTime),
        gt(programSession.endDate, dayBufferStart),
      ),
    );

  for (const session of overlappingSessions) {
    const slots = parseSchedule(session.schedule);
    if (slots && slots.length > 0) {
      for (const slot of slots) {
        const dateStr = normalizeDateString(slot.date);
        const slotStart = fromZonedTime(
          `${dateStr} ${slot.startTime}`,
          "America/New_York",
        );
        const slotEnd = fromZonedTime(
          `${dateStr} ${slot.endTime}`,
          "America/New_York",
        );
        if (slotStart < endTime && slotEnd > startTime) {
          return {
            available: false,
            reason: "session_conflict" as const,
          };
        }
      }
    } else if (session.startDate < endTime && session.endDate > startTime) {
      return {
        available: false,
        reason: "session_conflict" as const,
      };
    }
  }

  return { available: true };
}

/**
 * Verify that a requested private slot [startTime, endTime] on `dateStr` ("YYYY-MM-DD")
 * falls completely within an instructor availability window for the given type.
 */
export async function isWithinInstructorAvailability(
  type: "adult" | "junior",
  dateStr: string,
  startTime: string,
  endTime: string,
): Promise<boolean> {
  const normalizedDate = normalizeDateString(dateStr);
  const rows = await db
    .select({ schedule: instructorAvailability.schedule })
    .from(instructorAvailability)
    .where(eq(instructorAvailability.type, type));

  const toMinutes = (hhmm: string) => {
    const [h, m] = hhmm.split(":").map(Number);
    return h * 60 + m;
  };

  const reqStart = toMinutes(startTime);
  const reqEnd = toMinutes(endTime);
  if (Number.isNaN(reqStart) || Number.isNaN(reqEnd) || reqEnd <= reqStart) {
    return false;
  }

  // Merge adjacent/overlapping availability intervals for that date
  const intervals: Array<{ start: number; end: number }> = [];
  for (const row of rows) {
    const slots = parseSchedule(row.schedule);
    if (!slots) continue;
    for (const slot of slots) {
      if (normalizeDateString(slot.date) !== normalizedDate) continue;
      const s = toMinutes(slot.startTime);
      const e = toMinutes(slot.endTime);
      if (!Number.isNaN(s) && !Number.isNaN(e) && e > s) {
        intervals.push({ start: s, end: e });
      }
    }
  }

  if (intervals.length === 0) return false;

  intervals.sort((a, b) => a.start - b.start);
  const merged: Array<{ start: number; end: number }> = [intervals[0]];
  for (let i = 1; i < intervals.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = intervals[i];
    if (curr.start <= prev.end) {
      prev.end = Math.max(prev.end, curr.end);
    } else {
      merged.push({ ...curr });
    }
  }

  return merged.some((win) => reqStart >= win.start && reqEnd <= win.end);
}

export async function updateBookingStatus(
  bookingId: string,
  status: "confirmed" | "cancelled" | "pending_payment",
  updates: { notes?: string } = {},
) {
  await db
    .update(booking)
    .set({ status, ...updates })
    .where(eq(booking.id, bookingId));
}

export async function updateBooking(
  id: string,
  data: Partial<typeof booking.$inferInsert>,
) {
  return await db
    .update(booking)
    .set(data)
    .where(eq(booking.id, id));
}

export async function getBookingById(id: string) {
  return await db.query.booking.findFirst({
    where: eq(booking.id, id),
    with: {
      adultRegistrations: true,
      juniorRegistrations: true,
    },
  });
}

export async function addBookingParticipants(
  bookingId: string,
  participants: any[],
) {
  if (participants.length === 0) return;

  // We need to know the type for sure.
  // Assuming callers might pass mixed array or we check first element?
  // But safest is to key off 'type' prop if present.

  const adults = participants.filter(p => p.type === 'adult').map(p => ({
    bookingId,
    firstName: p.firstName,
    lastName: p.lastName,
    email: p.email,
    phoneNumber: p.phoneNumber,
    phoneType: p.phoneType || null,
    preferredContactMethod: p.preferredContactMethod || null,
    hasOwnClubs: p.hasOwnClubs || false,
    additionalComments: p.additionalComments || null,
    userId: p.userId,
  })).filter(p => p.userId); // userId required

  const juniors = participants.filter(p => p.type === 'junior').map(p => ({
    bookingId,
    // Junior fields
    primaryContactFirstName: p.primaryContactFirstName,
    primaryContactLastName: p.primaryContactLastName,
    primaryContactEmail: p.primaryContactEmail,
    primaryContactPhone: p.primaryContactPhone,
    childFirstName: p.childFirstName,
    childLastName: p.childLastName,
    childAge: p.childAge,
    childExperienceLevel: p.childExperienceLevel,
    phoneType: p.phoneType,
    preferredContactMethod: p.preferredContactMethod,
    hasOwnClubs: p.hasOwnClubs,
    friendsToGroupWith: p.friendsToGroupWith || null,
    additionalComments: p.additionalComments || null,
    userId: p.userId,
  })).filter(p => p.userId);

  if (adults.length > 0) {
    await db.insert(adultRegistration).values(adults as any);
  }

  if (juniors.length > 0) {
    await db.insert(juniorRegistration).values(juniors as any);
  }
}

export async function deleteBooking(id: string) {
  await db.delete(booking).where(eq(booking.id, id));
}
