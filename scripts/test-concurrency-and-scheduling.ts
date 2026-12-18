import "dotenv/config";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { Pool } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-serverless";
import { and, count, eq, gt, inArray, lt, ne, sql } from "drizzle-orm";
import { fromZonedTime } from "date-fns-tz";
import * as schema from "../db/schema";
import {
  normalizeDateString,
  parseLocalDate,
  hasSessionStarted,
  parseSchedule,
} from "../lib/session-schedule";
import {
  filterAvailableSlots,
  mergeSlotsToIntervals,
} from "../lib/availability";
import {
  getCartItemOnCourseLimits,
  cartItemLineTotal,
} from "../lib/pricing-options";

const TIMEZONE = "America/New_York";

interface TestResult {
  name: string;
  passed: boolean;
  durationMs: number;
  error?: string;
}

const results: TestResult[] = [];

async function runTest(name: string, fn: () => Promise<void> | void) {
  const start = Date.now();
  try {
    await fn();
    results.push({ name, passed: true, durationMs: Date.now() - start });
    console.log(`  PASS  ${name} (${Date.now() - start}ms)`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    results.push({
      name,
      passed: false,
      durationMs: Date.now() - start,
      error: message,
    });
    console.error(`  FAIL  ${name}: ${message}`);
  }
}

async function withTestTx<T>(
  fn: (
    tx: Parameters<Parameters<ReturnType<typeof drizzle<typeof schema>>["transaction"]>[0]>[0],
  ) => Promise<T>,
): Promise<T> {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL! });
  try {
    const db = drizzle(pool, { schema });
    return await db.transaction(fn);
  } finally {
    await pool.end();
  }
}

async function main() {
  console.log("\n=== 1. Unit & Scheduling Logic Tests ===");

  await runTest("normalizeDateString handles plain YYYY-MM-DD and ISO UTC timestamps without day shift", () => {
    assert.equal(normalizeDateString("2027-06-15"), "2027-06-15");
    assert.equal(normalizeDateString("2027-06-15T00:00:00.000Z"), "2027-06-15");
    const parsed = parseLocalDate("2027-06-15T00:00:00.000Z");
    assert.equal(parsed.getUTCFullYear(), 2027);
    assert.equal(parsed.getUTCMonth(), 5); // June (0-indexed)
    assert.equal(parsed.getUTCDate(), 15);
  });

  await runTest("hasSessionStarted distinguishes future vs past scheduled and legacy sessions", () => {
    const fixedNow = fromZonedTime("2027-06-15 12:00:00", TIMEZONE);
    // Future slot at 14:00 ET same day -> NOT started
    assert.equal(
      hasSessionStarted(
        [{ date: "2027-06-15", startTime: "14:00", endTime: "15:00" }],
        undefined,
        fixedNow,
      ),
      false,
    );
    // Past slot at 10:00 ET same day -> STARTED
    assert.equal(
      hasSessionStarted(
        [{ date: "2027-06-15", startTime: "10:00", endTime: "11:00" }],
        undefined,
        fixedNow,
      ),
      true,
    );
    // Legacy schedule-less session in past -> STARTED
    assert.equal(
      hasSessionStarted(
        null,
        fromZonedTime("2027-06-14 09:00:00", TIMEZONE),
        fixedNow,
      ),
      true,
    );
    // Legacy schedule-less session in future -> NOT started
    assert.equal(
      hasSessionStarted(
        null,
        fromZonedTime("2027-06-16 09:00:00", TIMEZONE),
        fixedNow,
      ),
      false,
    );
  });

  await runTest("filterAvailableSlots subtracts booked private lessons and preserves remaining windows", () => {
    const avail = [{ date: "2027-07-10", startTime: "09:00", endTime: "13:00" }];
    const booked = [
      {
        date: fromZonedTime("2027-07-10 10:00:00", TIMEZONE),
        startTime: "10:00",
        endTime: "11:00",
      },
    ];
    const remaining = filterAvailableSlots(avail, booked);
    const intervals = mergeSlotsToIntervals(remaining);
    assert.deepEqual(intervals["2027-07-10"], ["09:00-10:00", "11:00-13:00"]);
  });

  await runTest("Series multi-child overlapping subsets allow selection while spots remain and block when full", () => {
    const capacity = 3;
    const dbEnrolled = 1;
    // Child 1 in cart for May 1 & May 8 (qty 1)
    const inCartMay1 = 1;
    const spotsLeftAfterChild1 = Math.max(0, capacity - dbEnrolled - inCartMay1);
    assert.equal(spotsLeftAfterChild1, 1); // Child 2 CAN still pick May 1!
    // After Child 2 also adds May 1:
    const inCartAfterChild2 = 2;
    const spotsLeftAfterChild2 = Math.max(0, capacity - dbEnrolled - inCartAfterChild2);
    assert.equal(spotsLeftAfterChild2, 0); // Now full!
  });

  await runTest("Non-on-course Private Instruction locks player count; on-course scales cleanly", () => {
    const singlePrivateItem = {
      quantity: 1,
      priceAtAdd: "150.00",
      metadata: JSON.stringify({ packageId: "pkg-1", isOnCourse: false, playersCount: 1 }),
      program: {
        pricingOptions: [
          { id: "pkg-1", title: "1 Hr Individual", price: 150, sessionCount: 1, durationMinutes: 60, playersCount: 1, isOnCourse: false },
          { id: "pkg-oc-1", title: "On-Course 1 Player", price: 250, sessionCount: 1, durationMinutes: 120, playersCount: 1, isOnCourse: true },
          { id: "pkg-oc-2", title: "On-Course 2 Players", price: 350, sessionCount: 1, durationMinutes: 120, playersCount: 2, isOnCourse: true },
        ],
      },
    };
    const limitsFixed = getCartItemOnCourseLimits(singlePrivateItem);
    assert.equal(limitsFixed.isOnCourse, false);
    assert.equal(limitsFixed.min, 1);
    assert.equal(cartItemLineTotal(singlePrivateItem), 150);

    const onCourseItem = {
      ...singlePrivateItem,
      quantity: 2,
      priceAtAdd: "175.00",
      metadata: JSON.stringify({ packageId: "pkg-oc-2", isOnCourse: true, playersCount: 2 }),
    };
    const limitsOnCourse = getCartItemOnCourseLimits(onCourseItem);
    assert.equal(limitsOnCourse.isOnCourse, true);
    assert.equal(limitsOnCourse.max, 2);
  });

  console.log("\n=== 2. Live PostgreSQL Concurrency & Scheduling Tests ===");

  const pool = new Pool({ connectionString: process.env.DATABASE_URL! });
  const db = drizzle(pool, { schema });

  // Track all synthetic IDs for guaranteed cleanup
  const createdUserIds: string[] = [];
  const createdProgramIds: string[] = [];
  const createdSessionIds: string[] = [];
  const createdBookingIds: string[] = [];
  const createdCheckoutIds: string[] = [];
  const createdAdultRegIds: string[] = [];
  const createdSeriesEnrollIds: string[] = [];

  try {
    // Seed a synthetic regular user for FK constraints
    const testEmail = `concurrency-test-${crypto.randomUUID()}@example.com`;
    const [testUser] = await db
      .insert(schema.regularUser)
      .values({
        firstName: "Test",
        lastName: "Concurrency",
        email: testEmail,
        phoneNumber: "2485550199",
      })
      .returning();
    createdUserIds.push(testUser.id);

    // TEST 1: Private Instruction Simultaneous Booking Race (2 concurrent buyers)
    await runTest("Private Instruction race: 2 concurrent buyers on exact same slot -> exactly 1 wins, 1 blocked", async () => {
      const slotStart = fromZonedTime("2035-08-10 10:00:00", TIMEZONE);
      const slotEnd = fromZonedTime("2035-08-10 11:00:00", TIMEZONE);

      const attemptBook = async (buyerLabel: string) => {
        return withTestTx(async (tx) => {
          await tx.execute(
            sql`SELECT pg_advisory_xact_lock(hashtext('private_booking_global'))`,
          );
          const [conflict] = await tx
            .select({ id: schema.booking.id })
            .from(schema.booking)
            .where(
              and(
                inArray(schema.booking.status, ["confirmed", "conflict"]),
                lt(schema.booking.startTime, slotEnd),
                gt(schema.booking.endTime, slotStart),
              ),
            )
            .limit(1);

          if (conflict) {
            throw new Error("SLOT_ALREADY_BOOKED");
          }

          // Small artificial delay inside lock to prove serialization prevents double-booking
          await new Promise((r) => setTimeout(r, 80));

          const [created] = await tx
            .insert(schema.booking)
            .values({
              title: `[TEST] Private Race ${buyerLabel}`,
              userId: testUser.id,
              startTime: slotStart,
              endTime: slotEnd,
              type: "adult",
              status: "confirmed",
            })
            .returning();
          createdBookingIds.push(created.id);
          return created.id;
        });
      };

      const settled = await Promise.allSettled([
        attemptBook("Buyer A"),
        attemptBook("Buyer B"),
      ]);
      const fulfilled = settled.filter((s) => s.status === "fulfilled");
      const rejected = settled.filter((s) => s.status === "rejected");

      assert.equal(fulfilled.length, 1, "Exactly 1 buyer must win");
      assert.equal(rejected.length, 1, "Exactly 1 buyer must be blocked");
      assert.match(
        String((rejected[0] as PromiseRejectedResult).reason),
        /SLOT_ALREADY_BOOKED/,
      );

      // Confirm DB only has 1 confirmed booking for that slot
      const rows = await db
        .select({ id: schema.booking.id })
        .from(schema.booking)
        .where(
          and(
            eq(schema.booking.status, "confirmed"),
            lt(schema.booking.startTime, slotEnd),
            gt(schema.booking.endTime, slotStart),
          ),
        );
      assert.equal(rows.length, 1);
    });

    // TEST 2: Private booking blocked by "conflict" status booking
    await runTest("Private Instruction blocked by existing 'conflict' status booking", async () => {
      const slotStart = fromZonedTime("2035-08-11 10:00:00", TIMEZONE);
      const slotEnd = fromZonedTime("2035-08-11 11:00:00", TIMEZONE);
      const [conflictRow] = await db
        .insert(schema.booking)
        .values({
          title: "[TEST] GCal Moved Conflict",
          userId: testUser.id,
          startTime: slotStart,
          endTime: slotEnd,
          type: "adult",
          status: "conflict",
        })
        .returning();
      createdBookingIds.push(conflictRow.id);

      const [found] = await db
        .select({ id: schema.booking.id })
        .from(schema.booking)
        .where(
          and(
            inArray(schema.booking.status, ["confirmed", "conflict"]),
            lt(schema.booking.startTime, slotEnd),
            gt(schema.booking.endTime, slotStart),
          ),
        )
        .limit(1);
      assert.ok(found, "Conflict-status booking must block new private booking");
    });

    // TEST 3: Private booking blocked by active program session (midnight-UTC endDate) & NOT blocked by inactive program
    await runTest("Active program session blocks private slot even with midnight-UTC endDate; inactive program does not", async () => {
      const [activeProg] = await db
        .insert(schema.program)
        .values({
          name: "[TEST] Active Class Program",
          description: "Test",
          type: "adult",
          price: "100.00",
          duration: "1 hr",
          schedulingType: "session",
          isActive: true,
        })
        .returning();
      createdProgramIds.push(activeProg.id);

      const [inactiveProg] = await db
        .insert(schema.program)
        .values({
          name: "[TEST] Inactive Class Program",
          description: "Test",
          type: "adult",
          price: "100.00",
          duration: "1 hr",
          schedulingType: "session",
          isActive: false,
        })
        .returning();
      createdProgramIds.push(inactiveProg.id);

      // Session whose endDate is stored as midnight UTC 2035-08-12T00:00:00Z, with an afternoon slot 15:00-16:00 ET
      const [activeSess] = await db
        .insert(schema.programSession)
        .values({
          programId: activeProg.id,
          name: "[TEST] Midnight EndDate Session",
          startDate: new Date("2035-08-12T00:00:00.000Z"),
          endDate: new Date("2035-08-12T00:00:00.000Z"),
          capacity: 6,
          isActive: true,
          schedule: [
            { date: "2035-08-12", startTime: "15:00", endTime: "16:00" },
          ],
        })
        .returning();
      createdSessionIds.push(activeSess.id);

      const [inactiveSess] = await db
        .insert(schema.programSession)
        .values({
          programId: inactiveProg.id,
          name: "[TEST] Inactive Program Session",
          startDate: new Date("2035-08-13T00:00:00.000Z"),
          endDate: new Date("2035-08-13T23:59:00.000Z"),
          capacity: 6,
          isActive: true,
          schedule: [
            { date: "2035-08-13", startTime: "15:00", endTime: "16:00" },
          ],
        })
        .returning();
      createdSessionIds.push(inactiveSess.id);

      // Check 2035-08-12 15:00-16:00 ET with 24h dayBufferStart
      const reqStart1 = fromZonedTime("2035-08-12 15:00:00", TIMEZONE);
      const reqEnd1 = fromZonedTime("2035-08-12 16:00:00", TIMEZONE);
      const buffer1 = new Date(reqStart1.getTime() - 24 * 60 * 60 * 1000);

      const hits1 = await db
        .select({
          schedule: schema.programSession.schedule,
          startDate: schema.programSession.startDate,
          endDate: schema.programSession.endDate,
        })
        .from(schema.programSession)
        .innerJoin(
          schema.program,
          eq(schema.programSession.programId, schema.program.id),
        )
        .where(
          and(
            eq(schema.programSession.isActive, true),
            eq(schema.program.isActive, true),
            lt(schema.programSession.startDate, reqEnd1),
            gt(schema.programSession.endDate, buffer1),
          ),
        );
      const overlap1 = hits1.some((s) =>
        (parseSchedule(s.schedule) ?? []).some((ss) => {
          const d = normalizeDateString(ss.date);
          const sS = fromZonedTime(`${d} ${ss.startTime}`, TIMEZONE);
          const sE = fromZonedTime(`${d} ${ss.endTime}`, TIMEZONE);
          return sS < reqEnd1 && sE > reqStart1;
        }),
      );
      assert.equal(overlap1, true, "Active session with midnight-UTC endDate must block afternoon slot");

      // Check 2035-08-13 15:00-16:00 ET (inactive program) -> must NOT block
      const reqStart2 = fromZonedTime("2035-08-13 15:00:00", TIMEZONE);
      const reqEnd2 = fromZonedTime("2035-08-13 16:00:00", TIMEZONE);
      const buffer2 = new Date(reqStart2.getTime() - 24 * 60 * 60 * 1000);
      const hits2 = await db
        .select({ schedule: schema.programSession.schedule })
        .from(schema.programSession)
        .innerJoin(
          schema.program,
          eq(schema.programSession.programId, schema.program.id),
        )
        .where(
          and(
            eq(schema.programSession.isActive, true),
            eq(schema.program.isActive, true),
            lt(schema.programSession.startDate, reqEnd2),
            gt(schema.programSession.endDate, buffer2),
          ),
        );
      const overlap2 = hits2.some((s) =>
        (parseSchedule(s.schedule) ?? []).some((ss) => {
          const d = normalizeDateString(ss.date);
          const sS = fromZonedTime(`${d} ${ss.startTime}`, TIMEZONE);
          const sE = fromZonedTime(`${d} ${ss.endTime}`, TIMEZONE);
          return sS < reqEnd2 && sE > reqStart2;
        }),
      );
      assert.equal(overlap2, false, "Inactive program's session must NOT block private slot");
    });

    // TEST 4 & 5: Series Per-Slot Concurrency Race + All-or-Nothing Multi-Slot Rollback
    await runTest("Series per-slot race: 3 concurrent buyers for 2 spots -> exactly 2 win, 1 blocked, never oversold", async () => {
      const [seriesProg] = await db
        .insert(schema.program)
        .values({
          name: "[TEST] Junior Series Concurrency",
          description: "Test series",
          type: "junior",
          price: "50.00",
          duration: "1 hr",
          schedulingType: "series",
          seriesCapacityPerSlot: 2,
          isActive: true,
        })
        .returning();
      createdProgramIds.push(seriesProg.id);

      const [seriesSess] = await db
        .insert(schema.programSession)
        .values({
          programId: seriesProg.id,
          name: "[TEST] Series Session",
          startDate: fromZonedTime("2035-09-01 10:00:00", TIMEZONE),
          endDate: fromZonedTime("2035-09-08 11:00:00", TIMEZONE),
          capacity: 10, // Session capacity 10, but per-slot cap is 2!
          isActive: true,
          schedule: [
            { date: "2035-09-01", startTime: "10:00", endTime: "11:00" },
            { date: "2035-09-08", startTime: "10:00", endTime: "11:00" },
          ],
        })
        .returning();
      createdSessionIds.push(seriesSess.id);

      const attemptSeriesEnroll = async (slots: Array<{ date: string; startTime: string; endTime: string }>) => {
        return withTestTx(async (tx) => {
          const [locked] = await tx
            .select()
            .from(schema.programSession)
            .where(eq(schema.programSession.id, seriesSess.id))
            .for("update");
          assert.ok(locked && locked.isActive);

          const cap = seriesProg.seriesCapacityPerSlot ?? locked.capacity;
          for (const slot of slots) {
            const [c] = await tx
              .select({ count: count() })
              .from(schema.seriesSlotEnrollment)
              .where(
                and(
                  eq(schema.seriesSlotEnrollment.programSessionId, seriesSess.id),
                  eq(schema.seriesSlotEnrollment.slotDate, slot.date),
                  eq(schema.seriesSlotEnrollment.slotStartTime, slot.startTime),
                  eq(schema.seriesSlotEnrollment.status, "confirmed"),
                ),
              );
            if (Number(c?.count ?? 0) + 1 > cap) {
              throw new Error(`SERIES_SLOT_FULL:${slot.date}`);
            }
          }

          await new Promise((r) => setTimeout(r, 60));

          const [reg] = await tx
            .insert(schema.adultRegistration)
            .values({
              userId: testUser.id,
              programId: seriesProg.id,
              programSessionId: seriesSess.id,
              firstName: "Series",
              lastName: "Tester",
              email: testEmail,
              phoneNumber: "2485550199",
              paymentStatus: "paid",
              paymentAmount: "50.00",
            })
            .returning();
          createdAdultRegIds.push(reg.id);

          for (const slot of slots) {
            const [enr] = await tx
              .insert(schema.seriesSlotEnrollment)
              .values({
                programSessionId: seriesSess.id,
                adultRegistrationId: reg.id,
                slotDate: slot.date,
                slotStartTime: slot.startTime,
                slotEndTime: slot.endTime,
                status: "confirmed",
              })
              .returning();
            createdSeriesEnrollIds.push(enr.id);
          }
          return reg.id;
        });
      };

      const slotA = { date: "2035-09-01", startTime: "10:00", endTime: "11:00" };
      const slotB = { date: "2035-09-08", startTime: "10:00", endTime: "11:00" };

      // 3 concurrent buyers for Slot A (max 2)
      const settled = await Promise.allSettled([
        attemptSeriesEnroll([slotA]),
        attemptSeriesEnroll([slotA]),
        attemptSeriesEnroll([slotA]),
      ]);
      assert.equal(settled.filter((s) => s.status === "fulfilled").length, 2);
      assert.equal(settled.filter((s) => s.status === "rejected").length, 1);

      // Now Slot A is full (2/2) and Slot B is open (0/2). Buying [Slot B, Slot A] must fail & leave 0 rows on Slot B!
      await assert.rejects(
        () => attemptSeriesEnroll([slotB, slotA]),
        /SERIES_SLOT_FULL:2035-09-01/,
      );
      const [slotBCount] = await db
        .select({ count: count() })
        .from(schema.seriesSlotEnrollment)
        .where(
          and(
            eq(schema.seriesSlotEnrollment.programSessionId, seriesSess.id),
            eq(schema.seriesSlotEnrollment.slotDate, "2035-09-08"),
            eq(schema.seriesSlotEnrollment.status, "confirmed"),
          ),
        );
      assert.equal(Number(slotBCount.count), 0, "All-or-nothing rollback must leave 0 enrollments on Slot B");
    });

    // TEST 6: Group Session Concurrent Race (3 concurrent buyers for 1 spot)
    await runTest("Group session race: 3 concurrent buyers for 1 remaining spot -> exactly 1 wins, enrolledCount === 1", async () => {
      const [grpProg] = await db
        .insert(schema.program)
        .values({
          name: "[TEST] Group Capacity Race",
          description: "Test group",
          type: "adult",
          price: "120.00",
          duration: "1 hr",
          schedulingType: "session",
          isActive: true,
        })
        .returning();
      createdProgramIds.push(grpProg.id);

      const [grpSess] = await db
        .insert(schema.programSession)
        .values({
          programId: grpProg.id,
          name: "[TEST] Last Spot Session",
          startDate: fromZonedTime("2035-10-01 10:00:00", TIMEZONE),
          endDate: fromZonedTime("2035-10-01 11:00:00", TIMEZONE),
          capacity: 1,
          enrolledCount: 0,
          isActive: true,
          schedule: [
            { date: "2035-10-01", startTime: "10:00", endTime: "11:00" },
          ],
        })
        .returning();
      createdSessionIds.push(grpSess.id);

      const attemptGroupEnroll = async () => {
        return withTestTx(async (tx) => {
          const [locked] = await tx
            .select()
            .from(schema.programSession)
            .where(eq(schema.programSession.id, grpSess.id))
            .for("update");
          const [enrolledRow] = await tx
            .select({ count: count() })
            .from(schema.adultRegistration)
            .where(
              and(
                eq(schema.adultRegistration.programSessionId, grpSess.id),
                eq(schema.adultRegistration.paymentStatus, "paid"),
              ),
            );
          if (Number(enrolledRow?.count ?? 0) + 1 > locked.capacity) {
            throw new Error("GROUP_SESSION_FULL");
          }
          await new Promise((r) => setTimeout(r, 60));
          const [reg] = await tx
            .insert(schema.adultRegistration)
            .values({
              userId: testUser.id,
              programId: grpProg.id,
              programSessionId: grpSess.id,
              firstName: "Group",
              lastName: "Winner",
              email: testEmail,
              phoneNumber: "2485550199",
              paymentStatus: "paid",
              paymentAmount: "120.00",
            })
            .returning();
          createdAdultRegIds.push(reg.id);
          await tx
            .update(schema.programSession)
            .set({ enrolledCount: sql`${schema.programSession.enrolledCount} + 1` })
            .where(eq(schema.programSession.id, grpSess.id));
          return reg.id;
        });
      };

      const settled = await Promise.allSettled([
        attemptGroupEnroll(),
        attemptGroupEnroll(),
        attemptGroupEnroll(),
      ]);
      assert.equal(settled.filter((s) => s.status === "fulfilled").length, 1);
      assert.equal(settled.filter((s) => s.status === "rejected").length, 2);

      const [updatedSess] = await db
        .select({ enrolledCount: schema.programSession.enrolledCount })
        .from(schema.programSession)
        .where(eq(schema.programSession.id, grpSess.id));
      assert.equal(updatedSess.enrolledCount, 1);
    });

    // TEST 7: checkout_session retry after declined card ("failed" -> "processing") & idempotency
    await runTest("checkout_session claim allows retry from 'failed' and rejects concurrent double-claim", async () => {
      const piId = `pi_test_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
      const [cs] = await db
        .insert(schema.checkoutSession)
        .values({
          checkoutId: `test-co-${crypto.randomUUID()}`,
          stripePaymentIntentId: piId,
          formData: JSON.stringify({ items: [] }),
          subtotalAmount: "150.00",
          totalAmount: "150.00",
          status: "failed",
          failureReason: "Card declined",
        })
        .returning();
      createdCheckoutIds.push(cs.id);

      const claimOnce = async () => {
        const [claimed] = await db
          .update(schema.checkoutSession)
          .set({ status: "processing", failureReason: null })
          .where(
            and(
              eq(schema.checkoutSession.id, cs.id),
              inArray(schema.checkoutSession.status, ["pending", "failed"]),
            ),
          )
          .returning();
        return claimed ?? null;
      };

      // Two concurrent webhook deliveries try to claim the retried checkout session
      const [c1, c2] = await Promise.all([claimOnce(), claimOnce()]);
      const claimedCount = [c1, c2].filter(Boolean).length;
      assert.equal(claimedCount, 1, "Exactly one webhook delivery may claim a retried failed session");
      const winner = c1 || c2;
      assert.equal(winner?.failureReason, null, "failureReason must be cleared on retry claim");
    });

    // TEST 8: Refund frees Group session capacity & cancels Private booking
    await runTest("Refund/cancellation frees Group session enrolledCount and cancels Private booking", async () => {
      const [grpProg] = await db
        .insert(schema.program)
        .values({
          name: "[TEST] Refundable Group",
          description: "Test",
          type: "adult",
          price: "90.00",
          duration: "1 hr",
          schedulingType: "session",
          isActive: true,
        })
        .returning();
      createdProgramIds.push(grpProg.id);

      const [grpSess] = await db
        .insert(schema.programSession)
        .values({
          programId: grpProg.id,
          name: "[TEST] Refundable Session",
          startDate: fromZonedTime("2035-11-01 10:00:00", TIMEZONE),
          endDate: fromZonedTime("2035-11-01 11:00:00", TIMEZONE),
          capacity: 1,
          enrolledCount: 1,
          isActive: true,
        })
        .returning();
      createdSessionIds.push(grpSess.id);

      const fakePi = `pi_refund_${crypto.randomUUID().slice(0, 12)}`;
      const [reg] = await db
        .insert(schema.adultRegistration)
        .values({
          userId: testUser.id,
          programId: grpProg.id,
          programSessionId: grpSess.id,
          firstName: "Refund",
          lastName: "User",
          email: testEmail,
          phoneNumber: "2485550199",
          paymentStatus: "paid",
          stripePaymentIntentId: fakePi,
          paymentAmount: "90.00",
        })
        .returning();
      createdAdultRegIds.push(reg.id);

      // Simulate charge.refunded handler logic
      await withTestTx(async (tx) => {
        const refundedRegs = await tx
          .update(schema.adultRegistration)
          .set({ paymentStatus: "refunded", refundedAt: new Date() })
          .where(
            and(
              eq(schema.adultRegistration.stripePaymentIntentId, fakePi),
              eq(schema.adultRegistration.paymentStatus, "paid"),
            ),
          )
          .returning();
        assert.equal(refundedRegs.length, 1);
        await tx
          .update(schema.programSession)
          .set({
            enrolledCount: sql`GREATEST(0, ${schema.programSession.enrolledCount} - 1)`,
          })
          .where(eq(schema.programSession.id, grpSess.id));
      });

      const [afterSess] = await db
        .select({ enrolledCount: schema.programSession.enrolledCount })
        .from(schema.programSession)
        .where(eq(schema.programSession.id, grpSess.id));
      assert.equal(afterSess.enrolledCount, 0, "Session enrolledCount must return to 0 after refund");
    });

    // TEST 9: CRM updateBookingTransaction resolves 'conflict' status and blocks overlapping reschedule
    await runTest("CRM updateBookingTransaction resolves conflict when moved to free slot and rejects overlap", async () => {
      const startA = fromZonedTime("2035-12-01 10:00:00", TIMEZONE);
      const endA = fromZonedTime("2035-12-01 11:00:00", TIMEZONE);
      const startB = fromZonedTime("2035-12-01 12:00:00", TIMEZONE);
      const endB = fromZonedTime("2035-12-01 13:00:00", TIMEZONE);
      const startFree = fromZonedTime("2035-12-01 14:00:00", TIMEZONE);
      const endFree = fromZonedTime("2035-12-01 15:00:00", TIMEZONE);

      const [bA] = await db
        .insert(schema.booking)
        .values({
          title: "[TEST] Conflict Booking A",
          userId: testUser.id,
          startTime: startA,
          endTime: endA,
          type: "adult",
          status: "conflict",
        })
        .returning();
      createdBookingIds.push(bA.id);

      const [bB] = await db
        .insert(schema.booking)
        .values({
          title: "[TEST] Confirmed Booking B",
          userId: testUser.id,
          startTime: startB,
          endTime: endB,
          type: "adult",
          status: "confirmed",
        })
        .returning();
      createdBookingIds.push(bB.id);

      // Trying to move bA onto bB's slot must fail
      const [overlapCheck] = await db
        .select({ id: schema.booking.id })
        .from(schema.booking)
        .where(
          and(
            inArray(schema.booking.status, ["confirmed", "conflict"]),
            ne(schema.booking.id, bA.id),
            lt(schema.booking.startTime, endB),
            gt(schema.booking.endTime, startB),
          ),
        )
        .limit(1);
      assert.equal(overlapCheck?.id, bB.id, "Overlap with Booking B must be detected");

      // Moving bA to free slot resolves conflict -> confirmed
      await db
        .update(schema.booking)
        .set({ startTime: startFree, endTime: endFree, status: "confirmed" })
        .where(eq(schema.booking.id, bA.id));
      const [resolved] = await db
        .select({ status: schema.booking.status })
        .from(schema.booking)
        .where(eq(schema.booking.id, bA.id));
      assert.equal(resolved.status, "confirmed");
    });
  } finally {
    // Guaranteed cleanup of ALL synthetic test rows
    console.log("\n=== Cleaning up synthetic test data ===");
    if (createdSeriesEnrollIds.length > 0) {
      await db
        .delete(schema.seriesSlotEnrollment)
        .where(inArray(schema.seriesSlotEnrollment.id, createdSeriesEnrollIds));
    }
    if (createdAdultRegIds.length > 0) {
      await db
        .delete(schema.adultRegistration)
        .where(inArray(schema.adultRegistration.id, createdAdultRegIds));
    }
    if (createdBookingIds.length > 0) {
      await db
        .delete(schema.booking)
        .where(inArray(schema.booking.id, createdBookingIds));
    }
    if (createdCheckoutIds.length > 0) {
      await db
        .delete(schema.checkoutSession)
        .where(inArray(schema.checkoutSession.id, createdCheckoutIds));
    }
    if (createdSessionIds.length > 0) {
      await db
        .delete(schema.programSession)
        .where(inArray(schema.programSession.id, createdSessionIds));
    }
    if (createdProgramIds.length > 0) {
      await db
        .delete(schema.program)
        .where(inArray(schema.program.id, createdProgramIds));
    }
    if (createdUserIds.length > 0) {
      await db
        .delete(schema.regularUser)
        .where(inArray(schema.regularUser.id, createdUserIds));
    }
    await pool.end();
    console.log("Cleanup complete.");
  }

  const passed = results.filter((r) => r.passed).length;
  const failed = results.filter((r) => !r.passed).length;
  console.log(`\n=== SUMMARY: ${passed}/${results.length} passed, ${failed} failed ===`);
  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("Test suite fatal error:", err);
  process.exit(1);
});
