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

export function buildSessionEventDescription(params: {
  programType: string;
  isSeries?: boolean;
  enrolledCount: number;
  capacity: number;
  participants: CalendarParticipant[];
  footnote?: string;
}): string {
  const isJunior = params.programType.trim().toLowerCase().includes("junior");
  const sections = [
    `Type: ${formatProgramTypeLabel(params.programType, params.isSeries)}\nCapacity: ${params.enrolledCount}/${params.capacity}`,
    formatParticipantBlock(params.participants, { isJunior }),
  ];
  if (params.footnote) {
    sections.push(params.footnote);
  }
  return sections.join("\n\n");
}

export function buildPrivateBookingEventDescription(params: {
  type: string;
  notes?: string | null;
  participants: CalendarParticipant[];
  extraDetails?: string[];
  footnote?: string;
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

  return sections.join("\n\n");
}
