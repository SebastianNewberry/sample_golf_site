export interface CalendarParticipant {
  name: string;
  parentName?: string | null;
  email?: string | null;
  phone?: string | null;
}

export function isLegacyAutoBookingNotes(notes?: string | null): boolean {
  return (notes?.trim() ?? "").startsWith("Private Lesson Group (");
}

export function buildPurchaseNotes(
  entries: Array<{ name?: string | null; comments?: string | null }>,
): string | null {
  const withComments = entries
    .map((e) => ({
      name: e.name?.trim() || "",
      comments: e.comments?.trim() || "",
    }))
    .filter((e) => e.comments.length > 0);

  if (withComments.length === 0) return null;
  if (withComments.length === 1) return withComments[0].comments;

  return withComments
    .map((e) => (e.name ? `${e.name}: ${e.comments}` : e.comments))
    .join("\n");
}

export function resolveBookingNotes(
  notes: string | null | undefined,
  fallbackParticipants?: Array<{
    name?: string | null;
    comments?: string | null;
  }>,
): string | null {
  const trimmed = notes?.trim() ?? "";
  if (trimmed && !isLegacyAutoBookingNotes(trimmed)) {
    return trimmed;
  }
  return fallbackParticipants ? buildPurchaseNotes(fallbackParticipants) : null;
}

const PLACEHOLDER_EMAIL_RE =
  /^(manual|guest)-\d+@(placeholder\.local|example\.com)$/i;

function cleanEmail(email?: string | null): string | null {
  if (!email) return null;
  const trimmed = email.trim();
  if (
    !trimmed ||
    trimmed.toUpperCase() === "N/A" ||
    PLACEHOLDER_EMAIL_RE.test(trimmed)
  ) {
    return null;
  }
  return trimmed;
}

export function formatPhoneNumber(phone?: string | null): string | null {
  if (!phone) return null;
  const trimmed = phone.trim();
  if (!trimmed || trimmed.toUpperCase() === "N/A") return null;
  const digits = trimmed.replace(/\D/g, "");
  if (digits === "0000000000") return null;
  if (digits.length === 10) {
    return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
  }
  if (digits.length === 11 && digits.startsWith("1")) {
    return `(${digits.slice(1, 4)}) ${digits.slice(4, 7)}-${digits.slice(7)}`;
  }
  return trimmed;
}

export function formatParticipantBlock(
  participants: CalendarParticipant[],
  options?: { isJunior?: boolean },
): string {
  if (participants.length === 0) {
    return "No participants enrolled yet.";
  }

  const entries = participants.map((p, i) => {
    const name = p.name.trim() || "Participant";
    const parent = p.parentName?.trim() || "";
    const isJuniorParticipant = Boolean(options?.isJunior || parent);

    const lines = [
      isJuniorParticipant ? `${i + 1}. ${name} (Junior)` : `${i + 1}. ${name}`,
    ];
    if (isJuniorParticipant && parent) {
      lines.push(`   • Parent/Guardian: ${parent}`);
    }
    const email = cleanEmail(p.email);
    const phone = formatPhoneNumber(p.phone);
    if (isJuniorParticipant) {
      lines.push(`   • Parent Email: ${email || "N/A"}`);
      lines.push(`   • Parent Phone: ${phone || "N/A"}`);
    } else {
      lines.push(`   • Email: ${email || "N/A"}`);
      lines.push(`   • Phone: ${phone || "N/A"}`);
    }
    return lines.join("\n");
  });

  return `Participants (${participants.length}):\n${entries.join("\n\n")}`;
}

function formatProgramTypeLabel(type: string, isSeries?: boolean): string {
  const normalized = type.trim().toLowerCase();
  const base =
    normalized === "adult"
      ? "Adult"
      : normalized === "junior"
        ? "Junior"
        : type.trim() || "Program";
  return isSeries ? `${base} (Series)` : base;
}

export const INSTRUCTOR_COMMENTS_HEADER = "Instructor Comments:";

export interface GroupSessionSlotNumber {
  sessionNumber: number;
  totalSessions: number;
}

const INSTRUCTOR_COMMENTS_MARKER_RE =
  /(?:^|[\r\n]|<br\s*\/?>|<\/(?:div|p)>|<(?:div|p)[^>]*>)[ \t]*(?:[-─_=*]{2,}[ \t]*(?:\r?\n|<br\s*\/?>)[ \t]*)?(?:<(?:b|strong|u|em|i|span)[^>]*>[ \t]*)*(?:[-─_=*]+[ \t]*)?Instructor[ \t]+Comments[ \t]*:?[ \t]*(?:[-─_=*]+[ \t]*)?(?:<\/(?:b|strong|u|em|i|span)>[ \t]*)*(?:<\/(?:div|p)>)?/i;

/**
 * Extract whatever the instructor wrote underneath "Instructor Comments:" in an
 * existing Google Calendar description (handling both plain text and Google Calendar HTML).
 *
 * Returns:
 * - `null` if no "Instructor Comments" header exists in the description yet
 * - `""` if the header exists with nothing underneath it
 * - trimmed comment text/markup otherwise
 */
export function extractInstructorComments(
  description?: string | null,
): string | null {
  if (!description) return null;
  const match = INSTRUCTOR_COMMENTS_MARKER_RE.exec(description);
  if (!match || match.index === undefined) return null;

  let after = description.slice(match.index + match[0].length);
  // Drop dangling closing </html-blob> if Google wrapped the whole description
  if (/<\/html-blob>\s*$/i.test(after) && !/<html-blob/i.test(after)) {
    after = after.replace(/<\/html-blob>\s*$/i, "");
  }
  // Remove leading line breaks or <br> right after the heading
  after = after.replace(/^(?:[ \t]*(?:\r?\n|<br\s*\/?>))+/, "");
  // Trim trailing whitespace/newlines
  after = after.replace(/[ \t\r\n]+$/, "");

  // Treat empty HTML wrappers (e.g., "<div><br></div>", "<p>&nbsp;</p>") as empty
  const plainTextCheck = after
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .trim();
  if (!plainTextCheck) return "";

  return after;
}

/**
 * Remove any existing trailing "Instructor Comments:" section from a description
 * so re-appending it is strictly idempotent.
 */
export function stripInstructorCommentsSection(description: string): string {
  const match = INSTRUCTOR_COMMENTS_MARKER_RE.exec(description);
  if (!match || match.index === undefined) return description.trimEnd();
  return description.slice(0, match.index).trimEnd();
}

export function formatInstructorCommentsSection(
  instructorComments?: string | null,
): string {
  const cleaned = instructorComments?.trim() ?? "";
  return cleaned
    ? `${INSTRUCTOR_COMMENTS_HEADER}\n${cleaned}`
    : `${INSTRUCTOR_COMMENTS_HEADER}\n`;
}

/**
 * Combine a freshly generated event description with any Instructor Comments
 * preserved from the live Google Calendar event (or an optional DB fallback).
 */
export function withPreservedInstructorComments(
  newDescription: string,
  existingDescription?: string | null,
  fallbackComments?: string | null,
): string {
  const base = stripInstructorCommentsSection(newDescription);
  const liveComments = extractInstructorComments(existingDescription);
  const resolved =
    liveComments !== null ? liveComments : (fallbackComments ?? "");
  return `${base}\n\n${formatInstructorCommentsSection(resolved)}`;
}

/**
 * Chronologically number every class date in a group session (e.g., Mon & Tue
 * for 5 weeks -> Session 1 of 10 .. Session 10 of 10).
 * Keyed by `${YYYY-MM-DD}|${startTime}`.
 */
export function computeGroupSessionSlotNumbers(
  schedule: Array<{ date: string; startTime: string; endTime?: string }>,
): Map<string, GroupSessionSlotNumber> {
  const normalized = schedule.map((slot) => ({
    date: String(slot.date).includes("T")
      ? String(slot.date).split("T")[0]
      : String(slot.date),
    startTime: slot.startTime,
    endTime: slot.endTime ?? "",
  }));

  normalized.sort((a, b) => {
    const dateCmp = a.date.localeCompare(b.date);
    if (dateCmp !== 0) return dateCmp;
    const startCmp = a.startTime.localeCompare(b.startTime);
    if (startCmp !== 0) return startCmp;
    return a.endTime.localeCompare(b.endTime);
  });

  const totalSessions = normalized.length;
  const result = new Map<string, GroupSessionSlotNumber>();
  normalized.forEach((slot, idx) => {
    result.set(`${slot.date}|${slot.startTime}`, {
      sessionNumber: idx + 1,
      totalSessions,
    });
  });
  return result;
}

function formatCapToken(capacity: number): string {
  return capacity === 0 ? "∞" : String(capacity);
}

export function buildSessionEventSummary(params: {
  programName: string;
  sessionName: string;
  isSeries?: boolean;
  enrolledCount: number;
  capacity: number;
  sessionNumber?: number;
  totalSessions?: number;
}): string {
  const sessionPart =
    !params.isSeries &&
    params.sessionNumber != null &&
    params.totalSessions != null &&
    params.totalSessions > 0
      ? ` - Session ${params.sessionNumber} of ${params.totalSessions}`
      : "";
  return `${params.programName} - ${params.sessionName}${sessionPart} (${params.enrolledCount}/${formatCapToken(params.capacity)} Enrolled)`;
}

export function buildSessionEventDescription(params: {
  programType: string;
  isSeries?: boolean;
  enrolledCount: number;
  capacity: number;
  participants: CalendarParticipant[];
  sessionNumber?: number;
  totalSessions?: number;
  footnote?: string;
  instructorComments?: string | null;
}): string {
  const isJunior = params.programType.trim().toLowerCase().includes("junior");
  const headerLines = [
    `Type: ${formatProgramTypeLabel(params.programType, params.isSeries)}`,
  ];
  if (
    !params.isSeries &&
    params.sessionNumber != null &&
    params.totalSessions != null &&
    params.totalSessions > 0
  ) {
    headerLines.push(
      `Session: ${params.sessionNumber} of ${params.totalSessions}`,
    );
  }
  headerLines.push(
    `Capacity: ${params.enrolledCount}/${formatCapToken(params.capacity)}`,
  );

  const sections = [
    headerLines.join("\n"),
    formatParticipantBlock(params.participants, { isJunior }),
  ];
  if (params.footnote) {
    sections.push(params.footnote);
  }
  sections.push(formatInstructorCommentsSection(params.instructorComments));
  return sections.join("\n\n");
}

export function buildPrivateBookingEventDescription(params: {
  type: string;
  notes?: string | null;
  participants: CalendarParticipant[];
  extraDetails?: string[];
  footnote?: string;
  instructorComments?: string | null;
}): string {
  const normalized = params.type.trim().toLowerCase();
  const isJunior = normalized.includes("junior");
  const typeLabel =
    normalized === "adult"
      ? "Adult Private Lesson"
      : normalized === "junior"
        ? "Junior Private Lesson"
        : `${params.type} Private Lesson`;

  const headerLines = [`Type: ${typeLabel}`];

  // Omit legacy auto-generated notes ("Private Lesson Group (...)") since
  // participants are listed cleanly below; preserve custom admin notes.
  const trimmedNotes = params.notes?.trim() ?? "";
  if (
    trimmedNotes &&
    trimmedNotes.toLowerCase() !== "none" &&
    !trimmedNotes.startsWith("Private Lesson Group (")
  ) {
    headerLines.push(`Notes: ${trimmedNotes}`);
  }

  const sections = [headerLines.join("\n")];

  if (params.participants.length > 0) {
    sections.push(formatParticipantBlock(params.participants, { isJunior }));
  }

  if (params.extraDetails && params.extraDetails.length > 0) {
    sections.push(params.extraDetails.join("\n"));
  }

  if (params.footnote) {
    sections.push(params.footnote);
  }

  sections.push(formatInstructorCommentsSection(params.instructorComments));

  return sections.join("\n\n");
}
