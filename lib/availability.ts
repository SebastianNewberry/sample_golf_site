
export interface AvailabilityRule {
  dayOfWeek: number; // 0-6
  startTime: string; // HH:mm
  endTime: string; // HH:mm
}

export interface Interval {
  info: unknown;
  start: string;
  end: string;
}

export function mergeSlotsToIntervals(slots: TimeSlot[]): Record<string, string[]> {
  const slotsByDate: Record<string, TimeSlot[]> = {};

  // Group by date
  slots.forEach((slot) => {
    // Determine date key (using the date object's local date string or ISO string if handled carefully)
    // We used `toESTDateString` logic effectively in filterAvailableSlots, 
    // but here we have TimeSlot objects with a Date property.
    // Let's assume the Date object is correct corresponding to the slot.
    const dateKey = typeof slot.date === "string" 
      ? slot.date 
      : slot.date.toLocaleDateString("en-CA", {
          timeZone: "America/New_York",
        });
    if (!slotsByDate[dateKey]) {
      slotsByDate[dateKey] = [];
    }
    slotsByDate[dateKey].push(slot);
  });

  const result: Record<string, string[]> = {};

  Object.keys(slotsByDate).forEach((dateKey) => {
    const daySlots = slotsByDate[dateKey];
    // Sort just in case
    daySlots.sort((a, b) => a.startTime.localeCompare(b.startTime));

    const intervals: string[] = [];
    if (daySlots.length === 0) return;

    let currentStart = daySlots[0].startTime;
    let currentEnd = daySlots[0].endTime;

    for (let i = 1; i < daySlots.length; i++) {
      const next = daySlots[i];

      // Merge adjacent or overlapping intervals
      if (next.startTime <= currentEnd) {
        if (next.endTime > currentEnd) {
          currentEnd = next.endTime;
        }
      } else {
        // Gap found, push current and start new
        // Format: H:mm - H:mm (or AM/PM conversion later? The prompt asked for "10:30 to 11:30")
        // The prompt asked for: "from the start time to 10:30 and then from 11:30 to the end time"
        // Let's stick to 24h here for internal representation or convert? 
        // The prompt example implies AM/PM. Let's do formatting in the page so this function remains generic
        // OR we can do it here. Let's return Generic "HH:mm-HH:mm" strings and format in the View.
        intervals.push(`${currentStart}-${currentEnd}`);
        currentStart = next.startTime;
        currentEnd = next.endTime;
      }
    }
    intervals.push(`${currentStart}-${currentEnd}`);
    result[dateKey] = intervals;
  });

  return result;
}

export interface BookedSession {
  date: Date;
  startTime: string;
  endTime: string;
}

export interface TimeSlot {
  date: Date | string;
  startTime: string; // HH:mm
  endTime: string; // HH:mm
}

export interface RawSlot {
  date: string; // ISO date string or YYYY-MM-DD
  startTime: string; // HH:mm
  endTime: string; // HH:mm
}

// Helper to get EST HH:mm time string from a Date object
export const toESTTimeString = (date: Date) => {
  const timeStr = date.toLocaleTimeString("en-US", {
    timeZone: "America/New_York",
    hourCycle: "h23",
  });
  const parts = timeStr.split(":");
  const h = parts[0].padStart(2, "0");
  const m = parts[1].padStart(2, "0");
  return `${h}:${m}`;
};

interface RawBookedSessionInput {
  schedule?: unknown;
  startDate: Date | string;
  endDate: Date | string;
}

interface RawScheduleSlot {
  date?: unknown;
  startTime: string;
  endTime: string;
}

export function extractBookedSessions(
  sessions: RawBookedSessionInput[],
): BookedSession[] {
  return sessions.flatMap((s) => {
    let sched = s.schedule;
    if (typeof sched === "string") {
      try {
        sched = JSON.parse(sched);
      } catch {
        sched = null;
      }
    }

    if (Array.isArray(sched) && sched.length > 0) {
      return (sched as RawScheduleSlot[]).map((slot) => {
        // Anchor YYYY-MM-DD at noon UTC so it always resolves to the same calendar day in America/New_York
        const datePart =
          typeof slot.date === "string" ? slot.date.split("T")[0] : "";
        return {
          date: new Date(`${datePart}T12:00:00Z`),
          startTime: slot.startTime,
          endTime: slot.endTime,
        };
      });
    } else {
      // If no schedule JSON, expand across every NY calendar day spanned by [startDate, endDate]
      const startDt = new Date(s.startDate);
      const endDt = new Date(s.endDate);
      const startDay = startDt.toLocaleDateString("en-CA", {
        timeZone: "America/New_York",
      });
      const endDay = endDt.toLocaleDateString("en-CA", {
        timeZone: "America/New_York",
      });
      const startHHMM = toESTTimeString(startDt);
      const endHHMM = toESTTimeString(endDt);

      if (startDay === endDay) {
        return [{ date: startDt, startTime: startHHMM, endTime: endHHMM }];
      }

      const spans: BookedSession[] = [];
      let cursor = new Date(`${startDay}T12:00:00Z`);
      const last = new Date(`${endDay}T12:00:00Z`);
      let safety = 0;
      while (cursor <= last && safety < 366) {
        const curDay = cursor.toISOString().split("T")[0];
        // Ending exactly at midnight leaves nothing on the final day
        if (curDay === endDay && endHHMM === "00:00") break;
        spans.push({
          date: new Date(`${curDay}T12:00:00Z`),
          startTime: curDay === startDay ? startHHMM : "00:00",
          endTime: curDay === endDay ? endHHMM : "24:00",
        });
        // Plain UTC day steps: addDays() uses the runtime's local time and can
        // drift an hour across a DST change, ending the loop a day early.
        cursor = new Date(cursor.getTime() + 24 * 60 * 60 * 1000);
        safety++;
      }
      return spans;
    }
  });
}

export function filterAvailableSlots(
  rawSlots: RawSlot[],
  bookedSessions: BookedSession[],
): TimeSlot[] {
  // Helper to convert time string to minutes
  const toMinutes = (time: string) => {
    const [h, m] = time.split(":").map(Number);
    return h * 60 + m;
  };

  // Helper to convert minutes to time string
  const toTimeStr = (minutes: number) => {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return `${h.toString().padStart(2, "0")}:${m.toString().padStart(2, "0")}`;
  };

  // Helper to get EST YYYY-MM-DD string from a Date object
  const toESTDateString = (date: Date): string => {
    return date.toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  };

  // Helper to ensure we treat the raw slot date string as a local date (prevent UTC shift)
  // If slot.date is "2025-05-15", we want "2025-05-15".
  const getRawSlotDateString = (dateStr: string): string => {
    // If it has 'T', split it. If not, use as is.
    return dateStr.split("T")[0];
  };

  const fragmentedSlots: TimeSlot[] = [];

  // Process each raw availability slot
  for (const slot of rawSlots) {
    // The slot.date is the target "Wall Clock" date (e.g., "2025-05-15").
    // We construct a Date object for it, but be careful with timezones.
    // For the output TimeSlot, we want to return a Date object?
    // The previous code returned `new Date(slot.date)`.
    // Let's stick to that for the *object* we return, but use string comparison for filtering.

    // HOWEVER, `new Date("2025-05-15")` is UTC.
    // If the frontend interprets it as local, it might shift.
    // But let's assume `slot.date` string is the source of truth.
    const slotDateKey = getRawSlotDateString(slot.date);

    // We will return the slotDateKey string directly instead of a Date object
    // to avoid UTC timezone shifts when serialized to the client.

    const slotStart = toMinutes(slot.startTime);
    const slotEnd = toMinutes(slot.endTime);

    // Find bookings for this day (Converting booking date to EST)
    const dayBookings = bookedSessions
      .filter((b) => toESTDateString(b.date) === slotDateKey)
      .map((b) => {
        const start = toMinutes(b.startTime);
        let end = toMinutes(b.endTime);
        // A block ending at midnight ("00:00") runs to the end of the day
        // (a zero-length block, e.g. 00:00-00:00, blocks nothing)
        if (end < start) end = 24 * 60;
        return { start, end };
      })
      .filter((b) => b.end > b.start)
      .sort((a, b) => a.start - b.start);

    // Subtract bookings from this slot
    let currentStart = slotStart;

    for (const booking of dayBookings) {
      // If booking is completely before current pointer, ignore
      if (booking.end <= currentStart) continue;

      // If booking starts after current pointer, we have a free chunk
      if (booking.start > currentStart) {
        // Add chunk from currentStart to booking.start
        const chunkEnd = Math.min(booking.start, slotEnd);
        if (chunkEnd > currentStart) {
          fragmentedSlots.push({
            date: slotDateKey,
            startTime: toTimeStr(currentStart),
            endTime: toTimeStr(chunkEnd),
          });
        }
      }

      // Move pointer to end of booking
      currentStart = Math.max(currentStart, booking.end);

      // If pointer exceeds slot end, we are done with this slot
      if (currentStart >= slotEnd) break;
    }

    // Capture any remaining time after the last booking
    if (currentStart < slotEnd) {
      fragmentedSlots.push({
        date: slotDateKey,
        startTime: toTimeStr(currentStart),
        endTime: toTimeStr(slotEnd),
      });
    }
  }

  return fragmentedSlots.sort((a, b) => {
    const aTime = typeof a.date === "string" ? new Date(a.date).getTime() : a.date.getTime();
    const bTime = typeof b.date === "string" ? new Date(b.date).getTime() : b.date.getTime();
    if (aTime !== bTime) {
      return aTime - bTime;
    }
    return a.startTime.localeCompare(b.startTime);
  });
}
