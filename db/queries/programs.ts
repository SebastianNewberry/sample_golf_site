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
import { eq, or, like, and, gt, count, not, sql, inArray } from "drizzle-orm";
import type { ProgramCatalogRecord } from "@/lib/program-catalog-data";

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

// Get all programs with their sessions
export async function getProgramsWithSessions(type: "adult" | "junior") {
  const programs = await db
    .select()
    .from(program)
    .where(and(eq(program.type, type), eq(program.isActive, true)));

  const programsWithSessions = await Promise.all(
    programs.map(async (p) => {
      const sessions = await db
        .select()
        .from(programSession)
        .where(
          and(
            eq(programSession.programId, p.id),
            eq(programSession.isActive, true),
          ),
        );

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
    .where(like(program.name, name));
  return results[0] || null;
}

// Get a program with its sessions
export async function getProgramWithSessions(programId: string) {
  const programData = await getProgramById(programId);

  if (!programData) {
    return null;
  }

  const sessions = await db
    .select()
    .from(programSession)
    .where(eq(programSession.programId, programId));

  return {
    ...programData,
    sessions,
  };
}

// Get active sessions for a program
export async function getProgramSessions(programId: string) {
  return await db
    .select()
    .from(programSession)
    .where(
      and(
        eq(programSession.programId, programId),
        eq(programSession.isActive, true),
      ),
    );
}

// Get sessions with enrollment counts for display (Booked/Available)
export async function getProgramSessionsWithEnrollment(
  programId: string,
  programType: "adult" | "junior",
) {
  const sessions = await db
    .select()
    .from(programSession)
    .where(
      and(
        eq(programSession.programId, programId),
        eq(programSession.isActive, true),
      ),
    );

  const sessionsWithEnrollment = await Promise.all(
    sessions.map(async (session) => {
      let enrollmentCount = 0;

      if (programType === "adult") {
        const [result] = await db
          .select({ count: count() })
          .from(adultRegistration)
          .where(
            and(
              eq(adultRegistration.programSessionId, session.id),
              eq(adultRegistration.paymentStatus, "paid"),
            ),
          );
        enrollmentCount = result.count;
      } else {
        const [result] = await db
          .select({ count: count() })
          .from(juniorProgramRegistration)
          .where(
            and(
              eq(juniorProgramRegistration.programSessionId, session.id),
              eq(juniorProgramRegistration.paymentStatus, "paid"),
            ),
          );
        enrollmentCount = result.count;
      }

      return {
        ...session,
        enrollmentCount,
        spotsRemaining: session.capacity - enrollmentCount,
        isBooked: enrollmentCount >= session.capacity,
      };
    }),
  );

  return sessionsWithEnrollment;
}

function parsePricingOptions(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (typeof value !== "string") return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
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
  const isJunior = programRow.type === "junior";
  const isSeries = programRow.schedulingType === "series";

  const [enrollmentRows, slotRows] = await Promise.all([
    sessionIds.length > 0
      ? isJunior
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
        : db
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
    isSeries && sessionIds.length > 0
      ? db
          .select({
            programSessionId: seriesSlotEnrollment.programSessionId,
            slotDate: seriesSlotEnrollment.slotDate,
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
            seriesSlotEnrollment.slotDate,
            seriesSlotEnrollment.slotStartTime,
            seriesSlotEnrollment.slotEndTime,
          )
      : Promise.resolve([]),
  ]);

  const enrollmentBySession = new Map<string, number>();
  for (const row of enrollmentRows) {
    if (!row.sessionId) continue;
    enrollmentBySession.set(
      row.sessionId,
      enrollmentCountFrom(row.enrollmentCount),
    );
  }

  const sessions: ProgramCatalogRecord["sessions"] = rawSessions.map(
    (session) => {
      const enrollmentCount = enrollmentBySession.get(session.id) ?? 0;
      return {
        ...session,
        enrollmentCount,
        spotsRemaining: session.capacity - enrollmentCount,
        isBooked: enrollmentCount >= session.capacity,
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
  const [programs, sessions, adultEnrollment, juniorEnrollment] = await Promise.all([
    db.select().from(program),
    db.select().from(programSession).where(eq(programSession.isActive, true)),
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
  ]);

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
          slotDate: seriesSlotEnrollment.slotDate,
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
          seriesSlotEnrollment.slotDate,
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
      (programTypeById.get(session.programId) === "junior"
        ? juniorEnrollmentBySession
        : adultEnrollmentBySession
      ).get(session.id) ?? 0;
    const programSessions = sessionsByProgram.get(session.programId) ?? [];
    programSessions.push({
      ...session,
      enrollmentCount,
      spotsRemaining: session.capacity - enrollmentCount,
      isBooked: enrollmentCount >= session.capacity,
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

  let currentCount = 0;

  if (session.program.type === "adult") {
    const [result] = await db
      .select({ count: count() })
      .from(adultRegistration)
      .where(
        and(
          eq(adultRegistration.programSessionId, sessionId),
          eq(adultRegistration.paymentStatus, "paid"),
        ),
      );
    currentCount = result.count;
  } else {
    const [result] = await db
      .select({ count: count() })
      .from(juniorProgramRegistration)
      .where(
        and(
          eq(juniorProgramRegistration.programSessionId, sessionId),
          eq(juniorProgramRegistration.paymentStatus, "paid"),
        ),
      );
    currentCount = result.count;
  }

  const remaining = Math.max(0, session.capacity - currentCount);

  return {
    available: remaining > 0,
    remaining,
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
      slotDate: seriesSlotEnrollment.slotDate,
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
      seriesSlotEnrollment.slotDate,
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
  const [result] = await db
    .select({ count: count() })
    .from(seriesSlotEnrollment)
    .where(
      and(
        eq(seriesSlotEnrollment.programSessionId, programSessionId),
        eq(seriesSlotEnrollment.slotDate, slotDate),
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
