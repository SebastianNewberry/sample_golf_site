import "server-only";

import { cache } from "react";
import { db } from "@/db";
import {
  program,
  programSession,
  instructorAvailability,
  adultRegistration,
  juniorProgramRegistration,
  seriesSlotEnrollment,
} from "@/db/schema";
import { eq, or, ilike, and, gt, count, not, sql, inArray, asc } from "drizzle-orm";
import type { ProgramCatalogRecord } from "@/lib/program-catalog-data";
import { parsePricingOptions } from "@/lib/pricing-options";
import {
  hasSessionStarted,
  isUnlimitedCapacity,
  normalizeDateString,
} from "@/lib/session-schedule";
import { isSessionOnOrAfterCutoff } from "@/lib/calendar-cutoff";
import { getCalendarResetCutoffDateKey } from "@/db/queries/site-settings";

export const getProgramVisibility = cache(async () => {
  return db
    .select({
      id: program.id,
      isActive: program.isActive,
      type: program.type,
      name: program.name,
    })
    .from(program);
});

// Get all programs with their sessions (filtered by database-configured annual cutoff)
export async function getProgramsWithSessions(type: "adult" | "junior") {
  const [programs, cutoffDateKey] = await Promise.all([
    db
      .select()
      .from(program)
      .where(and(eq(program.type, type), eq(program.isActive, true))),
    getCalendarResetCutoffDateKey(),
  ]);

  const programsWithSessions = await Promise.all(
    programs.map(async (p) => {
      const rawSessions = await db
        .select()
        .from(programSession)
        .where(
          and(
            eq(programSession.programId, p.id),
            eq(programSession.isActive, true),
          ),
        );

      const sessions = rawSessions
        .filter((s) => isSessionOnOrAfterCutoff(s, cutoffDateKey))
        .map(toPublicSession);

      return {
        ...p,
        sessions,
      };
    }),
  );

  return programsWithSessions;
}

// Get all programs
export async function getAllPrograms() {
  return await db.select().from(program);
}

// Get programs by type (adult or junior)
export async function getProgramsByType(type: "adult" | "junior") {
  return await db.select().from(program).where(eq(program.type, type));
}

// Get a single program by ID
export async function getProgramById(id: string) {
  const results = await db.select().from(program).where(eq(program.id, id));
  return results[0] || null;
}

// Get a program by name (case-insensitive)
export async function getProgramByName(name: string) {
  const results = await db
    .select()
    .from(program)
    .where(ilike(program.name, name));
  return results[0] || null;
}

// Get a program with its active, sanitized sessions on/after the annual cutoff
export async function getProgramWithSessions(programId: string) {
  const programData = await getProgramById(programId);

  if (!programData) {
    return null;
  }

  const sessions = await getProgramSessions(programId);

  return {
    ...programData,
    sessions,
  };
}

export function sanitizePublicSchedule(schedule: unknown): unknown {
  let parsed: unknown = schedule;
  if (typeof schedule === "string") {
    try {
      parsed = JSON.parse(schedule);
    } catch {
      return schedule;
    }
  }
  if (!Array.isArray(parsed)) return parsed;
  return parsed.map((entry) => {
    if (entry && typeof entry === "object" && !Array.isArray(entry)) {
      const {
        googleEventId: _googleEventId,
        instructorComments: _instructorComments,
        ...rest
      } = entry as Record<
        string,
        unknown
      >;
      return rest;
    }
    return entry;
  });
}

function toPublicSession<
  T extends {
    id: string;
    programId: string;
    name: string;
    startDate: Date;
    endDate: Date;
    capacity: number;
    enrolledCount: number;
    isActive: boolean;
    schedule: unknown;
    createdAt: Date;
    updatedAt: Date;
  },
>(session: T) {
  return {
    id: session.id,
    programId: session.programId,
    name: session.name,
    startDate: session.startDate,
    endDate: session.endDate,
    capacity: session.capacity,
    enrolledCount: session.enrolledCount,
    isActive: session.isActive,
    schedule: sanitizePublicSchedule(session.schedule),
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
  };
}

// Get active sessions for a program on/after the database-configured annual cutoff
export async function getProgramSessions(programId: string) {
  const [rawSessions, cutoffDateKey] = await Promise.all([
    db
      .select({
        id: programSession.id,
        programId: programSession.programId,
        name: programSession.name,
        startDate: programSession.startDate,
        endDate: programSession.endDate,
        capacity: programSession.capacity,
        enrolledCount: programSession.enrolledCount,
        isActive: programSession.isActive,
        schedule: programSession.schedule,
        createdAt: programSession.createdAt,
        updatedAt: programSession.updatedAt,
      })
      .from(programSession)
      .where(
        and(
          eq(programSession.programId, programId),
          eq(programSession.isActive, true),
        ),
      )
      .orderBy(asc(programSession.startDate)),
    getCalendarResetCutoffDateKey(),
  ]);

  return rawSessions
    .filter((s) => isSessionOnOrAfterCutoff(s, cutoffDateKey))
    .map(toPublicSession);
}

// Get sessions with enrollment counts for display (Booked/Available)
export async function getProgramSessionsWithEnrollment(
  programId: string,
  programType: "adult" | "junior",
) {
  const sessions = await getProgramSessions(programId);

  const sessionsWithEnrollment = await Promise.all(
    sessions.map(async (session) => {
      const [[adultResult], [juniorResult]] = await Promise.all([
        db
          .select({ count: count() })
          .from(adultRegistration)
          .where(
            and(
              eq(adultRegistration.programSessionId, session.id),
              eq(adultRegistration.paymentStatus, "paid"),
            ),
          ),
        db
          .select({ count: count() })
          .from(juniorProgramRegistration)
          .where(
            and(
              eq(juniorProgramRegistration.programSessionId, session.id),
              eq(juniorProgramRegistration.paymentStatus, "paid"),
            ),
          ),
      ]);
      const enrollmentCount =
        Number(adultResult?.count ?? 0) + Number(juniorResult?.count ?? 0);
      const unlimited = isUnlimitedCapacity(session.capacity);

      return {
        ...session,
        enrollmentCount,
        spotsRemaining: unlimited ? 999999 : session.capacity - enrollmentCount,
        isBooked: unlimited ? false : enrollmentCount >= session.capacity,
      };
    }),
  );

  return sessionsWithEnrollment;
}

function enrollmentCountFrom(value: unknown): number {
  const countValue = typeof value === "number" || typeof value === "string" ? Number(value) : 0;
  return Number.isFinite(countValue) ? countValue : 0;
}

/**
 * Fresh per-program data for SSR program pages (sessions, enrollment counts,
 * series slot enrollment, and parsed pricing options).
 */
export async function getProgramPageData(
  programId: string,
): Promise<ProgramCatalogRecord | null> {
  const [programRow, rawSessions] = await Promise.all([
    getProgramById(programId),
    getProgramSessions(programId),
  ]);

  if (!programRow) return null;

  const sessionIds = rawSessions.map((s) => s.id);
  const isSeries = programRow.schedulingType === "series";

  const [adultEnrollmentRows, juniorEnrollmentRows, slotRows] = await Promise.all([
    sessionIds.length > 0
      ? db
          .select({
            sessionId: adultRegistration.programSessionId,
            enrollmentCount: count(),
          })
          .from(adultRegistration)
          .where(
            and(
              inArray(adultRegistration.programSessionId, sessionIds),
              eq(adultRegistration.paymentStatus, "paid"),
            ),
          )
          .groupBy(adultRegistration.programSessionId)
      : Promise.resolve([]),
    sessionIds.length > 0
      ? db
          .select({
            sessionId: juniorProgramRegistration.programSessionId,
            enrollmentCount: count(),
          })
          .from(juniorProgramRegistration)
          .where(
            and(
              inArray(juniorProgramRegistration.programSessionId, sessionIds),
              eq(juniorProgramRegistration.paymentStatus, "paid"),
            ),
          )
          .groupBy(juniorProgramRegistration.programSessionId)
      : Promise.resolve([]),
    isSeries && sessionIds.length > 0
      ? db
          .select({
            programSessionId: seriesSlotEnrollment.programSessionId,
            slotDate: sql<string>`LEFT(${seriesSlotEnrollment.slotDate}, 10)`,
            slotStartTime: seriesSlotEnrollment.slotStartTime,
            slotEndTime: seriesSlotEnrollment.slotEndTime,
            enrolledCount: count(seriesSlotEnrollment.id),
          })
          .from(seriesSlotEnrollment)
          .where(
            and(
              inArray(seriesSlotEnrollment.programSessionId, sessionIds),
              eq(seriesSlotEnrollment.status, "confirmed"),
            ),
          )
          .groupBy(
            seriesSlotEnrollment.programSessionId,
            sql`LEFT(${seriesSlotEnrollment.slotDate}, 10)`,
            seriesSlotEnrollment.slotStartTime,
            seriesSlotEnrollment.slotEndTime,
          )
      : Promise.resolve([]),
  ]);

  const enrollmentBySession = new Map<string, number>();
  for (const row of [...adultEnrollmentRows, ...juniorEnrollmentRows]) {
    if (!row.sessionId) continue;
    enrollmentBySession.set(
      row.sessionId,
      (enrollmentBySession.get(row.sessionId) ?? 0) +
        enrollmentCountFrom(row.enrollmentCount),
    );
  }

  const sessions: ProgramCatalogRecord["sessions"] = rawSessions.map(
    (session) => {
      const enrollmentCount = enrollmentBySession.get(session.id) ?? 0;
      const unlimited = isUnlimitedCapacity(session.capacity);
      return {
        ...session,
        enrollmentCount,
        spotsRemaining: unlimited ? 999999 : session.capacity - enrollmentCount,
        isBooked: unlimited ? false : enrollmentCount >= session.capacity,
      };
    },
  );

  const slotEnrollment: ProgramCatalogRecord["slotEnrollment"] = {};
  if (isSeries) {
    for (const session of sessions) {
      slotEnrollment[session.id] = [];
    }
    for (const row of slotRows) {
      const existing = slotEnrollment[row.programSessionId] ?? [];
      existing.push({
        slotDate: row.slotDate,
        slotStartTime: row.slotStartTime,
        slotEndTime: row.slotEndTime,
        enrolledCount: enrollmentCountFrom(row.enrolledCount),
      });
      slotEnrollment[row.programSessionId] = existing;
    }
  }

  return {
    program: programRow,
    sessions,
    slotEnrollment,
    pricingOptions: parsePricingOptions(programRow.pricingOptions),
  };
}

/**
 * Everything a program page needs except private-instruction open times.
 * Those stay on the private pages, which load instructor availability themselves.
 */
export async function getProgramPageCatalog(): Promise<ProgramCatalogRecord[]> {
  const [programs, rawSessions, adultEnrollment, juniorEnrollment, cutoffDateKey] =
    await Promise.all([
      db.select().from(program),
      db
        .select()
        .from(programSession)
        .where(eq(programSession.isActive, true))
        .orderBy(asc(programSession.startDate)),
      db
        .select({
          sessionId: adultRegistration.programSessionId,
          enrollmentCount: count(),
        })
        .from(adultRegistration)
        .where(eq(adultRegistration.paymentStatus, "paid"))
        .groupBy(adultRegistration.programSessionId),
      db
        .select({
          sessionId: juniorProgramRegistration.programSessionId,
          enrollmentCount: count(),
        })
        .from(juniorProgramRegistration)
        .where(eq(juniorProgramRegistration.paymentStatus, "paid"))
        .groupBy(juniorProgramRegistration.programSessionId),
      getCalendarResetCutoffDateKey(),
    ]);

  const sessions = rawSessions.filter((s) =>
    isSessionOnOrAfterCutoff(s, cutoffDateKey),
  );

  const adultEnrollmentBySession = new Map<string, number>();
  for (const row of adultEnrollment) {
    if (!row.sessionId) continue;
    adultEnrollmentBySession.set(row.sessionId, enrollmentCountFrom(row.enrollmentCount));
  }
  const juniorEnrollmentBySession = new Map<string, number>();
  for (const row of juniorEnrollment) {
    if (!row.sessionId) continue;
    juniorEnrollmentBySession.set(
      row.sessionId,
      enrollmentCountFrom(row.enrollmentCount),
    );
  }
  const programTypeById = new Map(programs.map((item) => [item.id, item.type]));

  const seriesProgramIds = new Set(
    programs.filter((item) => item.schedulingType === "series").map((item) => item.id),
  );
  const seriesSessionIds = sessions
    .filter((session) => seriesProgramIds.has(session.programId))
    .map((session) => session.id);

  const slotRows = seriesSessionIds.length
    ? await db
        .select({
          programSessionId: seriesSlotEnrollment.programSessionId,
          slotDate: sql<string>`LEFT(${seriesSlotEnrollment.slotDate}, 10)`,
          slotStartTime: seriesSlotEnrollment.slotStartTime,
          slotEndTime: seriesSlotEnrollment.slotEndTime,
          enrolledCount: count(seriesSlotEnrollment.id),
        })
        .from(seriesSlotEnrollment)
        .where(
          and(
            inArray(seriesSlotEnrollment.programSessionId, seriesSessionIds),
            eq(seriesSlotEnrollment.status, "confirmed"),
          ),
        )
        .groupBy(
          seriesSlotEnrollment.programSessionId,
          sql`LEFT(${seriesSlotEnrollment.slotDate}, 10)`,
          seriesSlotEnrollment.slotStartTime,
          seriesSlotEnrollment.slotEndTime,
        )
    : [];

  const slotsBySession = new Map<string, ProgramCatalogRecord["slotEnrollment"][string]>();
  for (const row of slotRows) {
    const slots = slotsBySession.get(row.programSessionId) ?? [];
    slots.push({
      slotDate: row.slotDate,
      slotStartTime: row.slotStartTime,
      slotEndTime: row.slotEndTime,
      enrolledCount: enrollmentCountFrom(row.enrolledCount),
    });
    slotsBySession.set(row.programSessionId, slots);
  }

  const sessionsByProgram = new Map<string, ProgramCatalogRecord["sessions"]>();
  for (const session of sessions) {
    const enrollmentCount =
      (adultEnrollmentBySession.get(session.id) ?? 0) +
      (juniorEnrollmentBySession.get(session.id) ?? 0);
    const programSessions = sessionsByProgram.get(session.programId) ?? [];
    const unlimited = isUnlimitedCapacity(session.capacity);
    programSessions.push({
      ...toPublicSession(session),
      enrollmentCount,
      spotsRemaining: unlimited ? 999999 : session.capacity - enrollmentCount,
      isBooked: unlimited ? false : enrollmentCount >= session.capacity,
    });
    sessionsByProgram.set(session.programId, programSessions);
  }

  return programs.map((item) => {
    const programSessions = sessionsByProgram.get(item.id) ?? [];
    const slotEnrollment: ProgramCatalogRecord["slotEnrollment"] = {};
    if (item.schedulingType === "series") {
      for (const session of programSessions) {
        slotEnrollment[session.id] = slotsBySession.get(session.id) ?? [];
      }
    }

    return {
      program: item,
      sessions: programSessions,
      slotEnrollment,
      pricingOptions: parsePricingOptions(item.pricingOptions),
    };
  });
}

// Create a new program
export async function createProgram(data: {
  name: string;
  description: string;
  type: "adult" | "junior";
  price: string;
  duration: string;
  imageUrl?: string | null;
  features?: string[];
  details?: string; // JSON string of ProgramDetail[]
}) {
  const result = await db
    .insert(program)
    .values({
      name: data.name,
      description: data.description,
      type: data.type,
      price: data.price,
      duration: data.duration,
      imageUrl: data.imageUrl,
      features: data.features,
      details: data.details,
    })
    .returning();

  return result[0];
}

// Create a program session
export async function createProgramSession(data: {
  programId: string;
  name: string;
  startDate: Date;
  endDate: Date;
  schedule?: string; // JSON string of SessionSchedule
  capacity: number;
  isActive?: boolean;
}) {
  const result = await db
    .insert(programSession)
    .values({
      programId: data.programId,
      name: data.name,
      startDate: data.startDate,
      endDate: data.endDate,
      schedule: data.schedule,
      capacity: data.capacity,
      isActive: data.isActive ?? true,
    })
    .returning();

  return result[0];
}

// Update a program
export async function updateProgram(
  id: string,
  data: Partial<{
    name: string;
    description: string;
    type: "adult" | "junior";
    price: string;
    duration: string;
    imageUrl: string | null;
    features: string[];
    details: string; // JSON string of ProgramDetail[]
  }>,
) {
  const result = await db
    .update(program)
    .set(data)
    .where(eq(program.id, id))
    .returning();

  return result[0];
}

// Delete a program
export async function deleteProgram(id: string) {
  await db.delete(program).where(eq(program.id, id));
}

// Get active instructor availability rules by type
export async function getInstructorAvailability(type: "adult" | "junior") {
  return await db
    .select()
    .from(instructorAvailability)
    .where(eq(instructorAvailability.type, type));
}
// Check availability for a program session including pending holds
export async function checkProgramSessionCapacity(
  sessionId: string,
  excludeCheckoutId?: string,
) {
  const session = await db.query.programSession.findFirst({
    where: eq(programSession.id, sessionId),
    with: {
      program: true,
    },
  });

  if (!session) {
    return { available: false, remaining: 0, error: "Session not found" };
  }

  if (!session.isActive || !session.program.isActive) {
    return {
      available: false,
      remaining: 0,
      error: "This session is no longer available",
    };
  }

  if (
    session.program.schedulingType !== "series" &&
    hasSessionStarted(session.schedule, session.startDate)
  ) {
    return {
      available: false,
      remaining: 0,
      error: "This session has already started",
    };
  }

  // Count paid seats in BOTH registration tables so the result never depends on program.type
  // (must match the Stripe webhook and $0 checkout capacity checks exactly).
  const [[adultResult], [juniorResult]] = await Promise.all([
    db
      .select({ count: count() })
      .from(adultRegistration)
      .where(
        and(
          eq(adultRegistration.programSessionId, sessionId),
          eq(adultRegistration.paymentStatus, "paid"),
        ),
      ),
    db
      .select({ count: count() })
      .from(juniorProgramRegistration)
      .where(
        and(
          eq(juniorProgramRegistration.programSessionId, sessionId),
          eq(juniorProgramRegistration.paymentStatus, "paid"),
        ),
      ),
  ]);
  const currentCount =
    Number(adultResult?.count ?? 0) + Number(juniorResult?.count ?? 0);

  if (isUnlimitedCapacity(session.capacity)) {
    return {
      available: true,
      remaining: 999999,
      isUnlimited: true,
      breakdown: {
        confirmed: currentCount,
        pending: 0,
      },
    };
  }

  const remaining = Math.max(0, session.capacity - currentCount);

  return {
    available: remaining > 0,
    remaining,
    isUnlimited: false,
    breakdown: {
      confirmed: currentCount,
      pending: 0,
    },
  };
}

// Get a program session by ID
export async function getProgramSessionById(id: string) {
  const result = await db
    .select()
    .from(programSession)
    .where(eq(programSession.id, id));
  return result[0] || null;
}

// ============================================
// SERIES SLOT ENROLLMENT QUERIES
// ============================================

/**
 * Get enrollment counts per slot for a series program session.
 * Returns an array of { slotDate, slotStartTime, slotEndTime, enrolledCount }.
 */
export async function getSeriesSlotEnrollment(programSessionId: string) {
  const result = await db
    .select({
      slotDate: sql<string>`LEFT(${seriesSlotEnrollment.slotDate}, 10)`,
      slotStartTime: seriesSlotEnrollment.slotStartTime,
      slotEndTime: seriesSlotEnrollment.slotEndTime,
      enrolledCount: count(seriesSlotEnrollment.id),
    })
    .from(seriesSlotEnrollment)
    .where(
      and(
        eq(seriesSlotEnrollment.programSessionId, programSessionId),
        eq(seriesSlotEnrollment.status, "confirmed"),
      ),
    )
    .groupBy(
      sql`LEFT(${seriesSlotEnrollment.slotDate}, 10)`,
      seriesSlotEnrollment.slotStartTime,
      seriesSlotEnrollment.slotEndTime,
    );

  return result;
}

/**
 * Get enrollment count for a specific slot in a series session.
 * Used for per-slot capacity validation when adding to cart.
 */
export async function getSlotEnrollmentCount(
  programSessionId: string,
  slotDate: string,
  slotStartTime: string,
) {
  const normalizedDate = normalizeDateString(slotDate);
  const [result] = await db
    .select({ count: count() })
    .from(seriesSlotEnrollment)
    .where(
      and(
        eq(seriesSlotEnrollment.programSessionId, programSessionId),
        sql`LEFT(${seriesSlotEnrollment.slotDate}, 10) = ${normalizedDate}`,
        eq(seriesSlotEnrollment.slotStartTime, slotStartTime),
        eq(seriesSlotEnrollment.status, "confirmed"),
      ),
    );

  return result.count;
}

/**
 * Create a series slot enrollment row.
 */
export async function createSeriesSlotEnrollment(
  data: typeof seriesSlotEnrollment.$inferInsert,
) {
  const [created] = await db
    .insert(seriesSlotEnrollment)
    .values(data)
    .returning();
  return created;
}

/**
 * Aggregate paid enrollment counts for adult sessions, junior sessions,
 * and confirmed series slots for the public calendar view.
 */
export async function getCalendarEnrollmentCounts() {
  const [adultCounts, juniorCounts, seriesSlotCounts] = await Promise.all([
    db
      .select({
        sessionId: adultRegistration.programSessionId,
        enrolled: count(),
      })
      .from(adultRegistration)
      .where(eq(adultRegistration.paymentStatus, "paid"))
      .groupBy(adultRegistration.programSessionId),
    db
      .select({
        sessionId: juniorProgramRegistration.programSessionId,
        enrolled: count(),
      })
      .from(juniorProgramRegistration)
      .where(eq(juniorProgramRegistration.paymentStatus, "paid"))
      .groupBy(juniorProgramRegistration.programSessionId),
    db
      .select({
        sessionId: seriesSlotEnrollment.programSessionId,
        slotDate: sql<string>`LEFT(${seriesSlotEnrollment.slotDate}, 10)`,
        slotStartTime: seriesSlotEnrollment.slotStartTime,
        enrolled: count(),
      })
      .from(seriesSlotEnrollment)
      .where(eq(seriesSlotEnrollment.status, "confirmed"))
      .groupBy(
        seriesSlotEnrollment.programSessionId,
        sql`LEFT(${seriesSlotEnrollment.slotDate}, 10)`,
        seriesSlotEnrollment.slotStartTime,
      ),
  ]);

  return { adultCounts, juniorCounts, seriesSlotCounts };
}
