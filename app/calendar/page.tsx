import React from "react";
import Link from "next/link";
import { count, eq, sql } from "drizzle-orm";
import { fromZonedTime, formatInTimeZone } from "date-fns-tz";
import { db } from "@/db";
import {
  adultRegistration,
  juniorProgramRegistration,
  seriesSlotEnrollment,
} from "@/db/schema";
import {
  ProgramCalendar,
  CalendarEvent,
} from "@/app/components/ProgramCalendar";
import {
  formatTime12h,
  hasSessionStarted,
  normalizeDateString,
  parseSchedule,
  parseLocalDate,
} from "@/lib/session-schedule";
import {
  getProgramById,
  getProgramsWithSessions,
  getProgramVisibility,
} from "@/db/queries/programs";
import { parsePricingOptions } from "@/lib/pricing-options";
import { getPrivateInstructionSlots } from "@/db/queries/private-instruction";
import { getBookablePrivateWindows } from "@/lib/purchase-availability";
import {
  ADULT_PRIVATE_INSTRUCTION_DESCRIPTION,
  JUNIOR_PRIVATE_INSTRUCTION_DESCRIPTION,
} from "@/lib/private-instruction-descriptions";
import {
  PROGRAM_CATALOG,
  buildVisibilityIndex,
  getCatalogEntryByHref,
  getCatalogEntryById,
  getProgramUrlFromName,
  type ProgramAudience,
  type ProgramCatalogEntry,
} from "@/lib/program-catalog";

export const dynamic = "force-dynamic";

function isPrivateCatalogEntry(entry: ProgramCatalogEntry) {
  return entry.slug === "private" || entry.slug === "private-instruction";
}

function CalendarLegendList({
  type,
  items,
}: {
  type: ProgramAudience;
  items: ProgramCatalogEntry[];
}) {
  const isAdult = type === "adult";
  const groupDot = isAdult ? "bg-orange-500" : "bg-green-500";
  const privateDot = isAdult ? "bg-[#ea580c]" : "bg-[#15803d]";
  const groupHover = isAdult
    ? "hover:text-orange-600"
    : "hover:text-green-600";
  const privateHover = isAdult
    ? "hover:text-[#ea580c]"
    : "hover:text-[#15803d]";

  const regular = items.filter((entry) => !isPrivateCatalogEntry(entry));
  const privates = items.filter(isPrivateCatalogEntry);

  return (
    <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1 text-sm text-gray-700 [scrollbar-gutter:stable]">
      {regular.map((entry) => (
        <li key={entry.id} className="flex items-center gap-2">
          <div className={`w-3 h-3 rounded-full ${groupDot} shrink-0`} />
          <Link
            href={entry.href}
            className={`${groupHover} transition-colors`}
          >
            {entry.navTitle}
          </Link>
        </li>
      ))}
      {privates.map((entry) => (
        <li key={entry.id} className="pt-2 border-t border-gray-100 mt-2">
          <div className="flex items-center gap-2">
            <div className={`w-3 h-3 rounded-full ${privateDot} shrink-0`} />
            <Link
              href={entry.href}
              className={`${privateHover} transition-colors`}
            >
              {entry.navTitle}
            </Link>
          </div>
        </li>
      ))}
    </ul>
  );
}

// Helper function to generate calendar events from database with real-time capacity
async function generateCalendarEvents(): Promise<CalendarEvent[]> {
  const events: CalendarEvent[] = [];
  const now = new Date();

  const [
    adultPrograms,
    juniorPrograms,
    adultCounts,
    juniorCounts,
    seriesSlotCounts,
  ] = await Promise.all([
    getProgramsWithSessions("adult"),
    getProgramsWithSessions("junior"),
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

  const adultEnrolledMap = new Map<string, number>();
  for (const row of adultCounts) {
    if (row.sessionId) adultEnrolledMap.set(row.sessionId, Number(row.enrolled));
  }

  const juniorEnrolledMap = new Map<string, number>();
  for (const row of juniorCounts) {
    if (row.sessionId) juniorEnrolledMap.set(row.sessionId, Number(row.enrolled));
  }

  const seriesSlotMap = new Map<string, number>();
  for (const row of seriesSlotCounts) {
    const key = `${row.sessionId}|${normalizeDateString(row.slotDate)}|${row.slotStartTime}`;
    seriesSlotMap.set(key, (seriesSlotMap.get(key) ?? 0) + Number(row.enrolled));
  }

  const processAudience = (
    programs: Awaited<ReturnType<typeof getProgramsWithSessions>>,
    audience: "adult" | "junior",
  ) => {
    const color = audience === "adult" ? "#f97316" : "#22c55e";
    // Seats taken = paid adult + paid junior registrations (matches checkout capacity checks)
    const enrolledMap = {
      get: (sessionId: string): number | undefined => {
        const a = adultEnrolledMap.get(sessionId);
        const j = juniorEnrolledMap.get(sessionId);
        return a === undefined && j === undefined ? undefined : (a ?? 0) + (j ?? 0);
      },
    };

    for (const prog of programs) {
      // Skip appointment/private programs here — their availability is rendered cleanly below
      if (
        prog.schedulingType === "appointment" ||
        prog.id === "f89b62ee-ffda-421d-a525-8bd2a580f24e" ||
        prog.id === "754bf4be-0ef6-4123-b5ff-b107e03c2f10"
      )
        continue;

      const isSeries = prog.schedulingType === "series";
      const catalogEntry = getCatalogEntryById(prog.id);

      for (const session of prog.sessions || []) {
        if (!session.isActive) continue;

        const schedule = parseSchedule(session.schedule);
        const baseUrl = catalogEntry
          ? `${catalogEntry.href}?sessionId=${session.id}`
          : getProgramUrlFromName(prog.name, session.id);
        const groupSessionStarted =
          !isSeries && hasSessionStarted(session.schedule, session.startDate, now);

        if (schedule && schedule.length > 0) {
          schedule.forEach((sessionDate, index) => {
            const normDate = normalizeDateString(sessionDate.date);
            const slotStartDt = fromZonedTime(
              `${normDate} ${sessionDate.startTime}`,
              "America/New_York",
            );
            const slotEndDt = fromZonedTime(
              `${normDate} ${sessionDate.endTime}`,
              "America/New_York",
            );
            if (
              Number.isNaN(slotStartDt.getTime()) ||
              Number.isNaN(slotEndDt.getTime())
            ) {
              return;
            }
            // Cut off series slots at startTime (matching booking validation) and group slots at endTime
            if (isSeries ? slotStartDt <= now : slotEndDt <= now) return;

            let capacityLabel = "";
            if (isSeries) {
              const slotCap =
                prog.seriesCapacityPerSlot != null
                  ? prog.seriesCapacityPerSlot
                  : session.capacity;
              const enrolled =
                seriesSlotMap.get(
                  `${session.id}|${normDate}|${sessionDate.startTime}`,
                ) ?? 0;
              const remaining = Math.max(0, slotCap - enrolled);
              capacityLabel =
                remaining === 0
                  ? "Full"
                  : `${remaining}/${slotCap} ${remaining === 1 ? "spot" : "spots"} left`;
            } else if (groupSessionStarted) {
              capacityLabel = "Started";
            } else {
              const enrolled = enrolledMap.get(session.id) ?? 0;
              const remaining = Math.max(0, session.capacity - enrolled);
              capacityLabel =
                remaining === 0
                  ? "Full"
                  : `${remaining}/${session.capacity} ${remaining === 1 ? "spot" : "spots"} left`;
            }

            events.push({
              id: `${session.id}-${index}`,
              title: prog.name,
              date: parseLocalDate(normDate),
              programType: audience,
              color,
              startTime: formatTime12h(sessionDate.startTime),
              endTime: formatTime12h(sessionDate.endTime),
              sessionName: `${session.name} (${capacityLabel})`,
              programDescription: prog.description,
              url: baseUrl,
            });
          });
        } else {
          const endDt = new Date(session.endDate);
          const startDt = new Date(session.startDate);
          if (Number.isNaN(endDt.getTime()) || Number.isNaN(startDt.getTime())) {
            continue;
          }
          const todayEst = formatInTimeZone(now, "America/New_York", "yyyy-MM-dd");
          const endIsoDate = endDt.toISOString().endsWith("T00:00:00.000Z")
            ? endDt.toISOString().slice(0, 10)
            : formatInTimeZone(endDt, "America/New_York", "yyyy-MM-dd");
          if (endIsoDate < todayEst) continue;
          const startIsoDate = startDt.toISOString().endsWith("T00:00:00.000Z")
            ? startDt.toISOString().slice(0, 10)
            : formatInTimeZone(startDt, "America/New_York", "yyyy-MM-dd");

          const enrolled = enrolledMap.get(session.id) ?? 0;
          const remaining = Math.max(0, session.capacity - enrolled);
          const capacityLabel = groupSessionStarted
            ? "Started"
            : remaining === 0
              ? "Full"
              : `${remaining}/${session.capacity} ${remaining === 1 ? "spot" : "spots"} left`;

          events.push({
            id: session.id,
            title: prog.name,
            date: parseLocalDate(startIsoDate),
            programType: audience,
            color,
            startTime: "TBD",
            endTime: "",
            sessionName: `${session.name} (${capacityLabel})`,
            programDescription: prog.description,
            url: baseUrl,
          });
        }
      }
    }
  };

  processAudience(adultPrograms, "adult");
  processAudience(juniorPrograms, "junior");

  return events;
}

// Helper function to add private instruction availability using the unified loader
async function addPrivateInstructionEvents(
  events: CalendarEvent[],
  isIdActive: (id: string) => boolean,
) {
  const adultPrivate = getCatalogEntryByHref("/adult-programs/private");
  const juniorPrivate = getCatalogEntryByHref(
    "/junior-programs/private-instruction",
  );

  const getMinDurationMinutes = (pricingOptionsRaw: unknown): number => {
    const options = parsePricingOptions(pricingOptionsRaw);
    const durations = options
      .map((opt) => Number(opt.durationMinutes))
      .filter((n) => Number.isFinite(n) && n > 0);
    return durations.length > 0 ? Math.min(...durations) : 60;
  };

  if (adultPrivate && isIdActive(adultPrivate.id)) {
    const [adultAvailableSlots, adultProgram] = await Promise.all([
      getPrivateInstructionSlots("adult"),
      getProgramById(adultPrivate.id),
    ]);
    const minAdultMinutes = getMinDurationMinutes(adultProgram?.pricingOptions);
    const adultWindows = getBookablePrivateWindows(
      adultAvailableSlots,
      minAdultMinutes,
    );
    const adultByDate = new Map<string, string[]>();
    for (const w of adultWindows) {
      const list = adultByDate.get(w.date) ?? [];
      list.push(`${formatTime12h(w.startTime)} - ${formatTime12h(w.endTime)}`);
      adultByDate.set(w.date, list);
    }

    adultByDate.forEach((formattedList, dateKey) => {
      events.push({
        id: `adult-private-${dateKey}`,
        title: `Adult Private Instruction`,
        date: parseLocalDate(dateKey),
        programType: "adult",
        color: "#ea580c", // Dark Orange
        startTime: formattedList.join(", "),
        endTime: "",
        sessionName: "",
        programDescription: ADULT_PRIVATE_INSTRUCTION_DESCRIPTION,
        url: "/adult-programs/private",
      });
    });
  }

  if (juniorPrivate && isIdActive(juniorPrivate.id)) {
    const [juniorAvailableSlots, juniorProgram] = await Promise.all([
      getPrivateInstructionSlots("junior"),
      getProgramById(juniorPrivate.id),
    ]);
    const minJuniorMinutes = getMinDurationMinutes(juniorProgram?.pricingOptions);
    const juniorWindows = getBookablePrivateWindows(
      juniorAvailableSlots,
      minJuniorMinutes,
    );
    const juniorByDate = new Map<string, string[]>();
    for (const w of juniorWindows) {
      const list = juniorByDate.get(w.date) ?? [];
      list.push(`${formatTime12h(w.startTime)} - ${formatTime12h(w.endTime)}`);
      juniorByDate.set(w.date, list);
    }

    juniorByDate.forEach((formattedList, dateKey) => {
      events.push({
        id: `junior-private-${dateKey}`,
        title: `Junior Private Instruction`,
        date: parseLocalDate(dateKey),
        programType: "junior",
        color: "#15803d", // Darker green
        startTime: formattedList.join(", "),
        endTime: "",
        sessionName: "",
        programDescription: JUNIOR_PRIVATE_INSTRUCTION_DESCRIPTION,
        url: "/junior-programs/private-instruction",
      });
    });
  }
}

export default async function CalendarPage() {
  const visibility = await getProgramVisibility();
  const { isIdActive } = buildVisibilityIndex(visibility);
  const events = await generateCalendarEvents();
  await addPrivateInstructionEvents(events, isIdActive);

  const adultLegend = PROGRAM_CATALOG.filter(
    (entry) =>
      entry.type === "adult" && entry.showInNav !== false && isIdActive(entry.id),
  );
  const juniorLegend = PROGRAM_CATALOG.filter(
    (entry) =>
      entry.type === "junior" && entry.showInNav !== false && isIdActive(entry.id),
  );

  return (
    <div className="min-h-screen bg-gray-100">
      <div className="container mx-auto px-4 py-8">
        <div className="max-w-6xl mx-auto">
          <div className="mb-8">
            <h1 className="text-[clamp(1.35rem,5.5vw,2.25rem)] font-bold text-gray-800 mb-2">
              Program Schedule Calendar
            </h1>
            <p className="text-gray-600">
              View all upcoming program and private instruction sessions
            </p>
          </div>

          <div className="bg-white rounded-xl shadow-lg p-3 sm:p-6">
            <ProgramCalendar events={events} maxHeight="650px" />
          </div>

          <div className="mt-8 grid md:grid-cols-2 gap-6">
            <div className="flex max-h-[min(320px,55vh)] flex-col rounded-xl bg-white p-6 shadow-sm md:max-h-[360px]">
              <h2 className="mb-3 shrink-0 text-xl font-bold text-gray-800">
                Adult Programs
              </h2>
              <CalendarLegendList type="adult" items={adultLegend} />
            </div>

            <div className="flex max-h-[min(320px,55vh)] flex-col rounded-xl bg-white p-6 shadow-sm md:max-h-[360px]">
              <h2 className="mb-3 shrink-0 text-xl font-bold text-gray-800">
                Junior Programs
              </h2>
              <CalendarLegendList type="junior" items={juniorLegend} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
