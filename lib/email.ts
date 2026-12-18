import "server-only";

import fs from "node:fs";
import path from "node:path";
import { resend, DEFAULT_FROM_EMAIL, hasEmailApiKey } from "./resend";

interface SessionDate {
  date: string; // Formatted date string like "Tuesday, December 29, 2026"
  time: string; // Formatted start time or time range like "10:00 AM - 10:30 AM"
  endTime?: string; // Optional separate end time like "10:30 AM"
  dayOfWeek?: string; // e.g. "Tuesday"
  shortDate?: string; // e.g. "Dec 29, 2026"
}

interface RegistrationItem {
  programName: string;
  registrationType: "adult" | "junior";
  imageUrl?: string | null;
  formData: {
    // Adult fields
    firstName?: string;
    lastName?: string;
    email?: string;
    phoneNumber?: string;
    // Junior fields
    primaryContactFirstName?: string;
    primaryContactLastName?: string;
    primaryContactEmail?: string;
    primaryContactPhone?: string;
    childFirstName?: string;
    childLastName?: string;
    childAge?: number;
    childExperienceLevel?: string;
  };
  sessionInfo?: string;
  sessionDates?: SessionDate[]; // Structured session dates for better display
  price: string;
  startDate?: Date; // To help format the "Your class begins on..."
}

interface EmailParams {
  to: string;
  items: RegistrationItem[];
  totalAmount: string;
  paymentId: string;
  /** First name to greet this recipient by (every email on an order gets a copy) */
  greetingName?: string;
  /** Subtotal / discount / tax breakdown shown above the total */
  orderSummary?: OrderSummary;
}

export interface OrderSummary {
  subtotalAmount: string;
  discountAmount: string;
  taxAmount: string;
  totalAmount: string;
  taxInclusive: boolean;
  discountLabel?: string;
  /** Set when a promo code and/or gift card were used: shown as separate lines */
  promoAmount?: string;
  promoLabel?: string;
  giftCardAmount?: string;
  giftCardLabel?: string;
  giftCardLines?: Array<{ label: string; amount: string }>;
  /** Sub-$0.50 remainder that was not charged */
  waivedAmount?: string;
}

function receiptRows(orderSummary: OrderSummary) {
  const money = (v?: string) => (v ? parseFloat(v) : 0);
  const tax = money(orderSummary.taxAmount);
  const gcLines = (orderSummary.giftCardLines ?? []).filter(
    (line) => money(line.amount) > 0,
  );
  const hasSplit = Boolean(
    orderSummary.promoLabel ||
      orderSummary.giftCardLabel ||
      gcLines.length > 0,
  );
  const promo = hasSplit ? money(orderSummary.promoAmount) : 0;
  const giftCard = hasSplit
    ? gcLines.length > 0
      ? gcLines.reduce((sum, line) => sum + money(line.amount), 0)
      : money(orderSummary.giftCardAmount)
    : 0;
  const discount = hasSplit ? 0 : money(orderSummary.discountAmount);
  const waived = money(orderSummary.waivedAmount);
  const rows: Array<{ label: string; value: string; green?: boolean }> = [];

  if (promo > 0 || giftCard > 0 || discount > 0 || waived > 0 || (tax > 0 && !orderSummary.taxInclusive)) {
    rows.push({ label: "Subtotal", value: `$${orderSummary.subtotalAmount}` });
  }
  // A promo code lowers the price before tax
  if (promo > 0) {
    rows.push({ label: orderSummary.promoLabel ?? "Promo", value: `-$${orderSummary.promoAmount}`, green: true });
  }
  if (discount > 0) {
    rows.push({ label: orderSummary.discountLabel ?? "Discount", value: `-$${orderSummary.discountAmount}`, green: true });
  }
  if (tax > 0) {
    rows.push({
      label: orderSummary.taxInclusive ? "Sales tax (included)" : "Sales tax",
      value: `$${orderSummary.taxAmount}`,
    });
  }
  // Gift card(s) pay toward the total after tax — one line per card in typed-in order
  if (gcLines.length > 0) {
    for (const line of gcLines) {
      rows.push({ label: line.label, value: `-$${line.amount}`, green: true });
    }
  } else if (giftCard > 0) {
    rows.push({ label: orderSummary.giftCardLabel ?? "Gift Card", value: `-$${orderSummary.giftCardAmount}`, green: true });
  }
  if (waived > 0) {
    rows.push({ label: "Balance waived", value: `-$${orderSummary.waivedAmount}`, green: true });
  }
  return rows;
}

function escapeHtml(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatReceiptSummaryHtml(orderSummary?: OrderSummary): string {
  if (!orderSummary) return "";
  return receiptRows(orderSummary)
    .map((row) => {
      const color = row.green ? "#166534" : "#6b7280";
      return `
      <tr>
        <td style="padding: 6px 0; color: ${color}; font-size: 13px; border-bottom: 1px solid #f3f4f6;">
          ${escapeHtml(row.label)}
        </td>
        <td style="padding: 6px 0; color: ${color}; font-size: 13px; text-align: right; border-bottom: 1px solid #f3f4f6;">
          ${escapeHtml(row.value)}
        </td>
      </tr>
    `;
    })
    .join("");
}

function formatReceiptSummaryText(orderSummary?: OrderSummary): string {
  if (!orderSummary) return "";
  const lines = receiptRows(orderSummary).map((row) => `  ${row.label}: ${row.value}`);
  return lines.length > 0 ? `${lines.join("\n")}\n` : "";
}

const DEFAULT_PUBLIC_SITE_URL = "https://toskigolfacademy.com";

function getPublicBaseUrl(): string {
  const raw = (
    process.env.NEXT_PUBLIC_SITE_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    ""
  )
    .trim()
    .replace(/\/+$/, "");
  if (!raw || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(raw)) {
    return DEFAULT_PUBLIC_SITE_URL;
  }
  return raw;
}

const LOGO_CID = "toski-logo";
const LOGO_URL = `${getPublicBaseUrl()}/logo.png`;

function getLogoAttachment(): Array<{
  filename: string;
  content: Buffer;
  contentId: string;
}> {
  try {
    const logoPath = path.join(process.cwd(), "public", "logo.png");
    if (fs.existsSync(logoPath)) {
      return [
        {
          filename: "logo.png",
          content: fs.readFileSync(logoPath),
          contentId: LOGO_CID,
        },
      ];
    }
  } catch {
    // Fall back to hosted URL
  }
  return [];
}

function formatSessionDateCartStyle(sd: SessionDate): string {
  const timeRange =
    sd.endTime && !sd.time.includes("-") && !sd.time.includes("–")
      ? `${sd.time} - ${sd.endTime}`
      : sd.time;
  if (sd.dayOfWeek && sd.shortDate) {
    return `${sd.dayOfWeek}, ${sd.shortDate} · ${timeRange}`;
  }
  return `${sd.date} · ${timeRange}`;
}

/**
 * Returns the location name + city for confirmation emails.
 * Currently configured to always use the Summer location (Sanctuary Lake Golf Course in Troy).
 */
function getLocationByDate(_date?: Date): { name: string; full: string } {
  return {
    name: "Sanctuary Lake Golf Course",
    full: "the Sanctuary Lake Golf Course in Troy",
  };
}

/**
 * Formats session dates as a consistent bulleted list — one bold line per session
 * (Day of week, Date · Start - End) across sessions, series, and private instruction.
 */
function formatSessionDatesHtml(sessionDates?: SessionDate[]): string {
  if (!sessionDates || sessionDates.length === 0) return "";

  const listItems = sessionDates
    .map(
      (sd) =>
        `<li style="margin: 4px 0; color: #111827; font-size: 14px; font-weight: 600; line-height: 1.5;">${escapeHtml(formatSessionDateCartStyle(sd))}</li>`,
    )
    .join("");

  return `<ul style="margin: 6px 0 0 0; padding-left: 18px; list-style-type: disc;">${listItems}</ul>`;
}


interface CoalescedRegistrationGroup {
  programName: string;
  registrationType: "adult" | "junior";
  sessionInfo?: string;
  sessionDates?: SessionDate[];
  startDate?: Date;
  items: RegistrationItem[];
  totalPrice: string;
}

function getRegistrationGroupKey(item: RegistrationItem): string {
  const datesKey =
    item.sessionDates && item.sessionDates.length > 0
      ? item.sessionDates.map(formatSessionDateCartStyle).join("||")
      : "";
  return [
    item.programName.trim(),
    item.registrationType,
    (item.sessionInfo ?? "").trim(),
    datesKey,
  ].join("##");
}

function coalesceRegistrationItems(
  items: RegistrationItem[],
): CoalescedRegistrationGroup[] {
  const groups: CoalescedRegistrationGroup[] = [];
  const byKey = new Map<string, CoalescedRegistrationGroup>();

  for (const item of items) {
    const key = getRegistrationGroupKey(item);
    const existing = byKey.get(key);
    const itemCents = Math.round((parseFloat(item.price) || 0) * 100);
    if (existing) {
      existing.items.push(item);
      const prevCents = Math.round((parseFloat(existing.totalPrice) || 0) * 100);
      existing.totalPrice = ((prevCents + itemCents) / 100).toFixed(2);
    } else {
      const group: CoalescedRegistrationGroup = {
        programName: item.programName,
        registrationType: item.registrationType,
        sessionInfo: item.sessionInfo,
        sessionDates: item.sessionDates,
        startDate: item.startDate,
        items: [item],
        totalPrice: (itemCents / 100).toFixed(2),
      };
      byKey.set(key, group);
      groups.push(group);
    }
  }

  return groups;
}

function formatEmailPhone(value: string | null | undefined): string {
  if (!value) return "";
  const trimmed = value.trim();
  const rawDigits = trimmed.replace(/\D/g, "");
  const normalized =
    rawDigits.length === 11 && rawDigits.startsWith("1")
      ? rawDigits.slice(1)
      : rawDigits;
  if (normalized.length === 10) {
    return `(${normalized.slice(0, 3)}) ${normalized.slice(3, 6)}-${normalized.slice(6)}`;
  }
  return trimmed;
}

function getItemContactSignature(item: RegistrationItem): string {
  const fd = item.formData ?? {};
  if (item.registrationType === "junior") {
    return [
      `${fd.primaryContactFirstName ?? ""} ${fd.primaryContactLastName ?? ""}`.trim().toLowerCase(),
      (fd.primaryContactEmail ?? "").trim().toLowerCase(),
      formatEmailPhone(fd.primaryContactPhone),
    ].join("|");
  }
  return [
    (fd.email ?? "").trim().toLowerCase(),
    formatEmailPhone(fd.phoneNumber),
  ].join("|");
}

/**
 * Generate professional HTML email template for registration confirmation
 */
function generateConfirmationEmailHtml(
  params: EmailParams,
  logoSrc: string = LOGO_URL,
): string {
  const { items, totalAmount } = params;

  if (!items || items.length === 0) {
    console.error("[Email] No items provided for email generation");
    return "";
  }

  const firstItem = items[0];
  if (!firstItem.formData) {
    console.warn("[Email] Missing formData for first item");
  }

  const primaryFirstName =
    firstItem.registrationType === "adult"
      ? (firstItem.formData as { firstName?: string })?.firstName
      : (firstItem.formData as { primaryContactFirstName?: string })
          ?.primaryContactFirstName;
  const greetingName = params.greetingName || primaryFirstName || "there";

  const groupedItems = coalesceRegistrationItems(items);

  const itemsHtml = groupedItems
    .map((group, index) => {
      const isJunior = group.registrationType === "junior";
      const quantity = group.items.length;

      let sessionHtml = "";
      if (group.sessionDates && group.sessionDates.length > 0) {
        const formattedDates = formatSessionDatesHtml(group.sessionDates);
        sessionHtml = `
          <div style="margin: 8px 0;">
            <p style="margin: 0 0 2px 0; color: #374151; font-size: 14px; font-weight: 500;">Scheduled Session${group.sessionDates.length > 1 ? "s" : ""}:</p>
            ${formattedDates}
          </div>
        `;
      } else if (group.sessionInfo) {
        sessionHtml = `<p style="margin: 4px 0; color: #4b5563; font-size: 14px;">Session: ${escapeHtml(group.sessionInfo)}</p>`;
      }

      const location = getLocationByDate(group.startDate);

      if (quantity === 1) {
        const item = group.items[0];
        const fd = item.formData ?? {};
        const participantName = isJunior
          ? `${escapeHtml(fd.childFirstName)} ${escapeHtml(fd.childLastName)}`.trim()
          : `${escapeHtml(fd.firstName)} ${escapeHtml(fd.lastName)}`.trim();

        const contactLines: string[] = [];
        if (isJunior) {
          const parentName = `${escapeHtml(fd.primaryContactFirstName)} ${escapeHtml(fd.primaryContactLastName)}`.trim();
          if (parentName) {
            contactLines.push(`<p style="margin: 4px 0; color: #4b5563; font-size: 14px;">Parent/Guardian: ${parentName}</p>`);
          }
          if (fd.primaryContactEmail) {
            contactLines.push(`<p style="margin: 4px 0; color: #4b5563; font-size: 14px;">Email: ${escapeHtml(fd.primaryContactEmail)}</p>`);
          }
          if (fd.primaryContactPhone) {
            contactLines.push(`<p style="margin: 4px 0; color: #4b5563; font-size: 14px;">Phone: ${escapeHtml(formatEmailPhone(fd.primaryContactPhone))}</p>`);
          }
          if (fd.childAge !== undefined && fd.childAge !== null && String(fd.childAge).trim() !== "") {
            contactLines.push(`<p style="margin: 4px 0; color: #4b5563; font-size: 14px;">Child's Age: ${escapeHtml(fd.childAge)}</p>`);
          }
        } else {
          if (fd.email) {
            contactLines.push(`<p style="margin: 4px 0; color: #4b5563; font-size: 14px;">Email: ${escapeHtml(fd.email)}</p>`);
          }
          if (fd.phoneNumber) {
            contactLines.push(`<p style="margin: 4px 0; color: #4b5563; font-size: 14px;">Phone: ${escapeHtml(formatEmailPhone(fd.phoneNumber))}</p>`);
          }
        }

        return `
          <div style="padding: ${index === 0 ? "0 0 16px 0" : "16px 0"};${index > 0 ? " border-top: 1px solid #e5e7eb;" : ""}">
            <h3 style="margin: 0 0 10px 0; color: #166534; font-size: 18px; font-weight: 700;">
              ${escapeHtml(group.programName)}
            </h3>
            <p style="margin: 4px 0; color: #374151; font-size: 14px; font-weight: 500;">
              Golfer: ${participantName}
            </p>
            ${sessionHtml}
            <p style="margin: 4px 0; color: #4b5563; font-size: 14px;">
              Location: <strong>${location.name}</strong>
            </p>
            ${contactLines.join("\n           ")}
          </div>
        `;
      }

      // Multiple registrations coalesced for the same session/schedule
      const contactSignatures = new Set(
        group.items.map(getItemContactSignature),
      );
      const hasSharedContact = contactSignatures.size === 1;

      const seenParticipantNames = new Set<string>();
      const uniqueParticipants = group.items.filter((item) => {
        const fd = item.formData ?? {};
        const rawName = (
          isJunior
            ? `${fd.childFirstName ?? ""} ${fd.childLastName ?? ""}`
            : `${fd.firstName ?? ""} ${fd.lastName ?? ""}`
        )
          .replace(/\s+/g, " ")
          .trim();
        const nameKey = rawName.toLowerCase();
        if (!nameKey) return true;
        if (seenParticipantNames.has(nameKey)) return false;
        seenParticipantNames.add(nameKey);
        return true;
      });

      const participantListItems = uniqueParticipants
        .map((item) => {
          const fd = item.formData ?? {};
          const name = isJunior
            ? `${escapeHtml(fd.childFirstName)} ${escapeHtml(fd.childLastName)}`.trim()
            : `${escapeHtml(fd.firstName)} ${escapeHtml(fd.lastName)}`.trim();
          const ageSuffix =
            isJunior &&
            fd.childAge !== undefined &&
            fd.childAge !== null &&
            String(fd.childAge).trim() !== ""
              ? ` <span style="color: #6b7280; font-weight: 400;">(Age ${escapeHtml(fd.childAge)})</span>`
              : "";

          if (hasSharedContact) {
            return `<li style="margin: 3px 0; color: #111827; font-size: 14px; font-weight: 500; line-height: 1.5;">${name || "Golfer"}${ageSuffix}</li>`;
          }

          const detailParts: string[] = [];
          if (isJunior) {
            const parentName = `${escapeHtml(fd.primaryContactFirstName)} ${escapeHtml(fd.primaryContactLastName)}`.trim();
            if (parentName) detailParts.push(`Parent: ${parentName}`);
            if (fd.primaryContactEmail) detailParts.push(escapeHtml(fd.primaryContactEmail));
            if (fd.primaryContactPhone) detailParts.push(escapeHtml(formatEmailPhone(fd.primaryContactPhone)));
          } else {
            if (fd.email) detailParts.push(escapeHtml(fd.email));
            if (fd.phoneNumber) detailParts.push(escapeHtml(formatEmailPhone(fd.phoneNumber)));
          }
          const detailSuffix =
            detailParts.length > 0
              ? `<br /><span style="color: #6b7280; font-size: 13px; font-weight: 400;">${detailParts.join(" · ")}</span>`
              : "";
          return `<li style="margin: 4px 0; color: #111827; font-size: 14px; font-weight: 500; line-height: 1.5;">${name || "Golfer"}${ageSuffix}${detailSuffix}</li>`;
        })
        .join("");

      const sharedContactLines: string[] = [];
      if (hasSharedContact) {
        const fd = group.items[0].formData ?? {};
        if (isJunior) {
          const parentName = `${escapeHtml(fd.primaryContactFirstName)} ${escapeHtml(fd.primaryContactLastName)}`.trim();
          if (parentName) {
            sharedContactLines.push(`<p style="margin: 4px 0; color: #4b5563; font-size: 14px;">Parent/Guardian: ${parentName}</p>`);
          }
          if (fd.primaryContactEmail) {
            sharedContactLines.push(`<p style="margin: 4px 0; color: #4b5563; font-size: 14px;">Email: ${escapeHtml(fd.primaryContactEmail)}</p>`);
          }
          if (fd.primaryContactPhone) {
            sharedContactLines.push(`<p style="margin: 4px 0; color: #4b5563; font-size: 14px;">Phone: ${escapeHtml(formatEmailPhone(fd.primaryContactPhone))}</p>`);
          }
        } else {
          if (fd.email) {
            sharedContactLines.push(`<p style="margin: 4px 0; color: #4b5563; font-size: 14px;">Email: ${escapeHtml(fd.email)}</p>`);
          }
          if (fd.phoneNumber) {
            sharedContactLines.push(`<p style="margin: 4px 0; color: #4b5563; font-size: 14px;">Phone: ${escapeHtml(formatEmailPhone(fd.phoneNumber))}</p>`);
          }
        }
      }

      return `
        <div style="padding: ${index === 0 ? "0 0 16px 0" : "16px 0"};${index > 0 ? " border-top: 1px solid #e5e7eb;" : ""}">
          <h3 style="margin: 0 0 10px 0; color: #166534; font-size: 18px; font-weight: 700;">
            ${escapeHtml(group.programName)}
          </h3>
          <div style="margin: 4px 0 8px 0;">
            <p style="margin: 0 0 2px 0; color: #374151; font-size: 14px; font-weight: 500;">Golfer${uniqueParticipants.length > 1 ? "s" : ""}:</p>
            <ul style="margin: 4px 0 0 0; padding-left: 18px; list-style-type: disc;">${participantListItems}</ul>
          </div>
          <p style="margin: 4px 0; color: #374151; font-size: 14px; font-weight: 500;">
            Quantity: ${quantity}
          </p>
          ${sessionHtml}
          <p style="margin: 4px 0; color: #4b5563; font-size: 14px;">
            Location: <strong>${location.name}</strong>
          </p>
          ${sharedContactLines.join("\n           ")}
        </div>
      `;
    })
    .join("");

  const receiptItemsHtml = groupedItems
    .map(
      (group) => `
      <tr>
        <td style="padding: 8px 0; color: #374151; font-size: 14px; border-bottom: 1px solid #f3f4f6;">
          ${escapeHtml(group.programName)}${group.items.length > 1 ? ` <span style="color: #6b7280; font-weight: 500;">&times;${group.items.length}</span>` : ""}
        </td>
        <td style="padding: 8px 0; color: #111827; font-size: 14px; font-weight: 500; text-align: right; border-bottom: 1px solid #f3f4f6;">
          $${escapeHtml(group.totalPrice)}
        </td>
      </tr>
    `,
    )
    .join("");

  return `
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>Registration Confirmation - Toski Golf Academy</title>
    </head>
    <body style="margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; background-color: #f3f4f6;">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color: #f3f4f6; padding: 32px 16px;">
        <tr>
          <td align="center">
            <table role="presentation" width="680" cellspacing="0" cellpadding="0" style="max-width: 680px; width: 100%; background-color: #ffffff; border-radius: 12px; overflow: hidden; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.1), 0 2px 4px -1px rgba(0, 0, 0, 0.06);">

              <!-- Header -->
              <tr>
                <td style="background-color: #ffffff; padding: 24px 40px 18px 40px; text-align: center; border-bottom: 1px solid #e5e7eb;">
                  <img src="${logoSrc}" alt="Toski Golf Academy" width="180" style="width: 180px; max-width: 100%; height: auto; display: block; margin: 0 auto;" />
                </td>
              </tr>
              <tr>
                <td style="background: linear-gradient(135deg, #166534 0%, #15803d 100%); padding: 20px 40px; text-align: center;">
                  <h1 style="margin: 0; color: #ffffff; font-size: 24px; font-weight: 700;">Registration Confirmation</h1>
                </td>
              </tr>

              <!-- Main Content -->
              <tr>
                <td style="padding: 30px 40px 16px 40px;">
                  <p style="margin: 0 0 14px 0; color: #374151; font-size: 16px; line-height: 1.6;">
                    Hi ${escapeHtml(greetingName)},
                  </p>
                  <p style="margin: 0 0 22px 0; color: #374151; font-size: 15px; line-height: 1.6;">
                    Thank you for your registration with Toski Golf Academy! Please review the important academy information below, followed by the details of your registration and order summary.
                  </p>

                  <!-- Important Academy Information -->
                  <div style="background-color: #f0fdf4; border-radius: 10px; padding: 20px 22px; margin-bottom: 24px; border: 1px solid #bbf7d0;">
                    <h3 style="margin: 0 0 12px 0; color: #166534; font-size: 16px; font-weight: 700;">Important Student Information</h3>
                    <p style="margin: 0 0 10px 0; color: #374151; font-size: 14px; line-height: 1.6;">
                      <strong>Where to Meet:</strong> We meet on the practice tee, located behind the clubhouse. Look for the black and white Titleist tent.
                    </p>
                    <p style="margin: 0 0 10px 0; color: #374151; font-size: 14px; line-height: 1.6;">
                      <strong>Equipment:</strong> If you have clubs, bring them with you. If not, clubs are provided at no cost — we prefer you wait to purchase clubs until after starting your class so we can recommend the right fit.
                    </p>
                    <p style="margin: 0 0 10px 0; color: #374151; font-size: 14px; line-height: 1.6;">
                      <strong>Weather Policy:</strong> Classes are held outdoors; please dress for the forecast. In the event of inclement weather, we will reschedule and notify you by email or text.
                    </p>
                    <p style="margin: 0; color: #374151; font-size: 14px; line-height: 1.6;">
                      <strong>Attendance:</strong> If you need to miss a session, contact Academy staff and we will do our best to arrange a make-up session.
                    </p>
                  </div>

                  <!-- Registration Items -->
                  <h2 style="margin: 0 0 14px 0; color: #111827; font-size: 18px; font-weight: 700; border-bottom: 2px solid #e5e7eb; padding-bottom: 8px;">
                    Registration Details
                  </h2>
                  <div style="background-color: #f9fafb; border-radius: 10px; padding: 20px 20px 4px 20px; margin-bottom: 16px; border: 1px solid #e5e7eb;">
                    ${itemsHtml}
                  </div>

                  <!-- Order Summary -->
                  <div style="background-color: #ffffff; border: 1px solid #e5e7eb; border-radius: 10px; padding: 18px 20px; margin: 20px 0 24px 0;">
                    <p style="margin: 0 0 10px 0; color: #6b7280; font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.6px;">Order Summary</p>
                    <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                      ${receiptItemsHtml}
                      ${formatReceiptSummaryHtml(params.orderSummary)}
                      <tr>
                        <td style="padding: 12px 0 0 0; color: #111827; font-size: 16px; font-weight: 700; border-top: 2px solid #e5e7eb;">
                          Total
                        </td>
                        <td style="padding: 12px 0 0 0; color: #166534; font-size: 18px; font-weight: 700; text-align: right; border-top: 2px solid #e5e7eb;">
                          $${escapeHtml(params.orderSummary?.totalAmount ?? totalAmount)}
                        </td>
                      </tr>
                    </table>
                  </div>
                </td>
              </tr>

              <!-- Contact Us -->
              <tr>
                <td style="padding: 0 40px 28px 40px;">
                  <div style="border-top: 1px solid #e5e7eb; padding-top: 22px; text-align: center;">
                    <h3 style="margin: 0 0 8px 0; color: #111827; font-size: 16px; font-weight: 700;">Questions? Contact Us</h3>
                    <p style="margin: 0 0 4px 0; color: #6b7280; font-size: 14px;">
                      Email: <a href="mailto:toskigolfacademy@gmail.com" style="color: #166534; text-decoration: none; font-weight: 500;">toskigolfacademy@gmail.com</a>
                    </p>
                    <p style="margin: 0; color: #6b7280; font-size: 14px;">
                      Phone: <a href="tel:+12485633561" style="color: #166534; text-decoration: none; font-weight: 500;">(248) 563-3561</a>
                    </p>
                  </div>
                </td>
              </tr>

              <!-- Footer -->
              <tr>
                <td style="background-color: #f9fafb; padding: 20px 40px; border-top: 1px solid #e5e7eb;">
                  <p style="margin: 0; color: #9ca3af; font-size: 12px; text-align: center;">
                    &copy; ${new Intl.DateTimeFormat("en-US", { year: "numeric", timeZone: "America/New_York" }).format(new Date())} Toski Golf Academy. All rights reserved.
                  </p>
                </td>
              </tr>

            </table>
          </td>
        </tr>
      </table>
    </body>
    </html>
  `;
}

/**
 * Generate plain text version of the confirmation email
 */
function generateConfirmationEmailText(params: EmailParams): string {
  const { items, totalAmount } = params;

  const firstItem = items[0];
  const primaryFirstName =
    firstItem?.registrationType === "adult"
      ? firstItem?.formData?.firstName
      : firstItem?.formData?.primaryContactFirstName;
  const greetingName = params.greetingName || primaryFirstName || "there";

  const groupedItems = coalesceRegistrationItems(items);

  const itemsText = groupedItems
    .map((group, index) => {
      const isJunior = group.registrationType === "junior";
      const quantity = group.items.length;

      const sessionLines: string[] = [];
      if (group.sessionDates && group.sessionDates.length > 0) {
        sessionLines.push(
          `   Scheduled Session${group.sessionDates.length > 1 ? "s" : ""}:`,
        );
        for (const sd of group.sessionDates) {
          sessionLines.push(`     - ${formatSessionDateCartStyle(sd)}`);
        }
      } else if (group.sessionInfo) {
        sessionLines.push(`   Session: ${group.sessionInfo}`);
      }

      const location = getLocationByDate(group.startDate);

      if (quantity === 1) {
        const item = group.items[0];
        const fd = item.formData ?? {};
        const participantName = isJunior
          ? `${fd.childFirstName ?? ""} ${fd.childLastName ?? ""}`.trim()
          : `${fd.firstName ?? ""} ${fd.lastName ?? ""}`.trim();

        const contactLines = isJunior
          ? [
              fd.primaryContactFirstName || fd.primaryContactLastName
                ? `   Parent/Guardian: ${`${fd.primaryContactFirstName ?? ""} ${fd.primaryContactLastName ?? ""}`.trim()}`
                : null,
              fd.primaryContactEmail ? `   Email: ${fd.primaryContactEmail}` : null,
              fd.primaryContactPhone ? `   Phone: ${formatEmailPhone(fd.primaryContactPhone)}` : null,
              fd.childAge != null ? `   Child's Age: ${fd.childAge}` : null,
            ]
          : [
              fd.email ? `   Email: ${fd.email}` : null,
              fd.phoneNumber ? `   Phone: ${formatEmailPhone(fd.phoneNumber)}` : null,
            ];

        return [
          `${index + 1}. ${group.programName}`,
          participantName ? `   Golfer: ${participantName}` : null,
          ...sessionLines,
          `   Location: ${location.name}`,
          ...contactLines,
        ]
          .filter((line): line is string => Boolean(line))
          .join("\n");
      }

      const contactSignatures = new Set(
        group.items.map(getItemContactSignature),
      );
      const hasSharedContact = contactSignatures.size === 1;

      const seenParticipantNames = new Set<string>();
      const uniqueParticipants = group.items.filter((item) => {
        const fd = item.formData ?? {};
        const rawName = (
          isJunior
            ? `${fd.childFirstName ?? ""} ${fd.childLastName ?? ""}`
            : `${fd.firstName ?? ""} ${fd.lastName ?? ""}`
        )
          .replace(/\s+/g, " ")
          .trim();
        const nameKey = rawName.toLowerCase();
        if (!nameKey) return true;
        if (seenParticipantNames.has(nameKey)) return false;
        seenParticipantNames.add(nameKey);
        return true;
      });

      const participantLines: string[] = [
        `   Golfer${uniqueParticipants.length > 1 ? "s" : ""}:`,
      ];
      for (const item of uniqueParticipants) {
        const fd = item.formData ?? {};
        const name = isJunior
          ? `${fd.childFirstName ?? ""} ${fd.childLastName ?? ""}`.trim()
          : `${fd.firstName ?? ""} ${fd.lastName ?? ""}`.trim();
        const ageSuffix =
          isJunior &&
          fd.childAge !== undefined &&
          fd.childAge !== null &&
          String(fd.childAge).trim() !== ""
            ? ` (Age ${fd.childAge})`
            : "";

        if (hasSharedContact) {
          participantLines.push(`     - ${name || "Golfer"}${ageSuffix}`);
        } else {
          const detailParts: string[] = [];
          if (isJunior) {
            const parentName = `${fd.primaryContactFirstName ?? ""} ${fd.primaryContactLastName ?? ""}`.trim();
            if (parentName) detailParts.push(`Parent: ${parentName}`);
            if (fd.primaryContactEmail) detailParts.push(fd.primaryContactEmail);
            if (fd.primaryContactPhone) detailParts.push(formatEmailPhone(fd.primaryContactPhone));
          } else {
            if (fd.email) detailParts.push(fd.email);
            if (fd.phoneNumber) detailParts.push(formatEmailPhone(fd.phoneNumber));
          }
          const detailSuffix =
            detailParts.length > 0 ? ` — ${detailParts.join(" · ")}` : "";
          participantLines.push(
            `     - ${name || "Golfer"}${ageSuffix}${detailSuffix}`,
          );
        }
      }

      const sharedContactLines: Array<string | null> = [];
      if (hasSharedContact) {
        const fd = group.items[0].formData ?? {};
        if (isJunior) {
          if (fd.primaryContactFirstName || fd.primaryContactLastName) {
            sharedContactLines.push(
              `   Parent/Guardian: ${`${fd.primaryContactFirstName ?? ""} ${fd.primaryContactLastName ?? ""}`.trim()}`,
            );
          }
          if (fd.primaryContactEmail) {
            sharedContactLines.push(`   Email: ${fd.primaryContactEmail}`);
          }
          if (fd.primaryContactPhone) {
            sharedContactLines.push(`   Phone: ${formatEmailPhone(fd.primaryContactPhone)}`);
          }
        } else {
          if (fd.email) sharedContactLines.push(`   Email: ${fd.email}`);
          if (fd.phoneNumber) sharedContactLines.push(`   Phone: ${formatEmailPhone(fd.phoneNumber)}`);
        }
      }

      return [
        `${index + 1}. ${group.programName}`,
        ...participantLines,
        `   Quantity: ${quantity}`,
        ...sessionLines,
        `   Location: ${location.name}`,
        ...sharedContactLines,
      ]
        .filter((line): line is string => Boolean(line))
        .join("\n");
    })
    .join("\n\n");

  const receiptText = groupedItems
    .map(
      (group) =>
        `  ${group.programName}${group.items.length > 1 ? ` x${group.items.length}` : ""} — $${group.totalPrice}`,
    )
    .join("\n");

  return `
TOSKI GOLF ACADEMY
Registration Confirmation
========================

Hi ${greetingName},

Thank you for your registration with Toski Golf Academy!

IMPORTANT STUDENT INFORMATION
-----------------------------
- Where to Meet: We meet on the practice tee, located behind the clubhouse. Look for the black and white Titleist tent.
- Equipment: If you have clubs, bring them with you. If not, clubs are provided at no cost — we prefer you wait to purchase clubs until after starting your class so we can recommend the right fit.
- Weather Policy: Classes are held outdoors; please dress for the forecast. In the event of inclement weather, we will reschedule and notify you by email or text.
- Attendance: If you need to miss a session, contact Academy staff and we will do our best to arrange a make-up session.

REGISTRATION DETAILS
--------------------
${itemsText}

Again, thank you for selecting our Academy and we look forward to seeing you on the golf course this season.

QUESTIONS? CONTACT US
---------------------
Email: toskigolfacademy@gmail.com
Phone: (248) 563-3561

ORDER SUMMARY
-------------
${receiptText}
${formatReceiptSummaryText(params.orderSummary)}  Total: $${params.orderSummary?.totalAmount ?? totalAmount}

© ${new Intl.DateTimeFormat("en-US", { year: "numeric", timeZone: "America/New_York" }).format(new Date())} Toski Golf Academy. All rights reserved.
`.trim();
}

/**
 * Send registration confirmation email to the customer
 */
export async function sendRegistrationConfirmationEmail(
  params: EmailParams,
): Promise<{ success: boolean; error?: string }> {
  try {
    const { to, items, totalAmount, paymentId } = params;

    if (!hasEmailApiKey()) {
      console.error("EMAIL_API_KEY / RESEND_API_KEY is not configured");
      return { success: false, error: "Email service not configured" };
    }

    const logoAttachments = getLogoAttachment();
    const logoSrc = logoAttachments.length > 0 ? `cid:${LOGO_CID}` : LOGO_URL;
    const html = generateConfirmationEmailHtml(params, logoSrc);
    const text = generateConfirmationEmailText(params);

    const { data, error } = await resend.emails.send({
      from: DEFAULT_FROM_EMAIL,
      to: [to],
      subject: `Registration Confirmation - Toski Golf Academy`,
      html,
      text,
      ...(logoAttachments.length > 0 ? { attachments: logoAttachments } : {}),
    });

    if (error) {
      console.error("Failed to send confirmation email:", error);
      return { success: false, error: error.message };
    }

    console.log(
      `Confirmation email sent successfully to ${to}. Email ID: ${data?.id}`,
    );
    return { success: true };
  } catch (error) {
    console.error("Error sending confirmation email:", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Unknown error",
    };
  }
}

export interface ScheduleConflictEmailParams {
  bookingTitle: string;
  date: string;
  startTime: string;
  endTime: string;
  conflictingEvents: Array<{
    summary: string;
    startTime: string;
    endTime: string;
  }>;
  source?: string;
}

/**
 * Send a plain-text schedule conflict alert email to SITE_OWNER_EMAIL when a
 * booked lesson/session overlaps an external busy event on Google Calendar.
 */
export async function sendScheduleConflictEmail(
  params: ScheduleConflictEmailParams,
): Promise<{ success: boolean; error?: string }> {
  try {
    const ownerEmail = process.env.SITE_OWNER_EMAIL?.trim();
    if (!ownerEmail) {
      console.warn(
        "[Email] SITE_OWNER_EMAIL is not configured; skipping schedule conflict alert.",
      );
      return { success: false, error: "SITE_OWNER_EMAIL not configured" };
    }

    if (!hasEmailApiKey()) {
      console.error("EMAIL_API_KEY / RESEND_API_KEY is not configured");
      return { success: false, error: "Email service not configured" };
    }

    const conflictsList = params.conflictingEvents
      .map(
        (ev, idx) =>
          `${idx + 1}. ${ev.summary} (${ev.startTime} - ${ev.endTime})`,
      )
      .join("\n");

    const text = [
      "Schedule Conflict Alert - Toski Golf Academy",
      "============================================",
      "",
      `A new booking overlaps with an existing busy event on your Google Calendar:`,
      "",
      `Booked Session: ${params.bookingTitle}`,
      `Date: ${params.date}`,
      `Start Time: ${params.startTime}`,
      `End Time: ${params.endTime}`,
      ...(params.source ? [`Source: ${params.source}`] : []),
      "",
      "Conflicting Google Calendar Event(s):",
      conflictsList,
      "",
      "Please review your Google Calendar and CRM schedule to resolve this conflict.",
    ].join("\n");

    const { error } = await resend.emails.send({
      from: DEFAULT_FROM_EMAIL,
      to: [ownerEmail],
      subject: `Schedule Conflict Detected: ${params.date} (${params.startTime} - ${params.endTime})`,
      text,
    });

    if (error) {
      console.error("Failed to send schedule conflict email:", error);
      return { success: false, error: error.message };
    }

    return { success: true };
  } catch (error) {
    console.error("Error sending schedule conflict email:", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Unknown error",
    };
  }
}

export async function sendOrderRefundedConflictEmail(params: {
  to: string;
  customerName: string;
  reason: string;
  refundAmount?: string;
}): Promise<{ success: boolean; error?: string }> {
  try {
    if (!hasEmailApiKey()) {
      console.error("EMAIL_API_KEY / RESEND_API_KEY is not configured");
      return { success: false, error: "Email service not configured" };
    }

    const amountLine = params.refundAmount
      ? `A full refund of $${params.refundAmount} has been automatically issued back to your original payment method. Please allow 5-10 business days for your bank to post the refund.`
      : `No charge was completed for this order.`;

    const text = [
      `Hi ${params.customerName || "there"},`,
      "",
      "We're sorry — while your checkout was processing, one or more items in your order became unavailable because another customer completed booking just moments before:",
      "",
      params.reason,
      "",
      amountLine,
      "",
      "Please visit toskigolfacademy.com to select another available time or session, or contact us at toskigolfacademy@gmail.com / (248) 563-3561 if you need assistance.",
      "",
      "Toski Golf Academy",
    ].join("\n");

    const { error } = await resend.emails.send({
      from: DEFAULT_FROM_EMAIL,
      to: [params.to],
      subject: "Order Unavailable & Refunded - Toski Golf Academy",
      text,
    });

    if (error) {
      console.error("Failed to send conflict refund email:", error);
      return { success: false, error: error.message };
    }

    return { success: true };
  } catch (error) {
    console.error("Error sending conflict refund email:", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Unknown error",
    };
  }
}

/**
 * Tell academy staff (SITE_OWNER_EMAIL, or CONTACT_NOTIFICATION_EMAIL if set)
 * that someone sent the website contact form. Replying goes to the customer.
 */
export async function sendContactFormNotification(params: {
  firstName: string;
  lastName: string;
  email: string;
  phoneNumber: string;
  subject: string;
  message: string;
}): Promise<{ success: boolean; error?: string }> {
  try {
    const staffEmail = (
      process.env.CONTACT_NOTIFICATION_EMAIL || process.env.SITE_OWNER_EMAIL
    )?.trim();
    if (!staffEmail) {
      console.warn("[Email] No staff email configured; skipping contact form notification.");
      return { success: false, error: "Staff email not configured" };
    }
    if (!hasEmailApiKey()) {
      console.error("EMAIL_API_KEY / RESEND_API_KEY is not configured");
      return { success: false, error: "Email service not configured" };
    }

    const text = [
      "New Contact Form Message - Toski Golf Academy",
      "=============================================",
      "",
      `From: ${params.firstName} ${params.lastName}`,
      `Email: ${params.email}`,
      `Phone: ${formatEmailPhone(params.phoneNumber)}`,
      `Subject: ${params.subject}`,
      "",
      params.message,
      "",
      "Reply to this email to respond to the customer directly.",
    ].join("\n");

    const { error } = await resend.emails.send({
      from: DEFAULT_FROM_EMAIL,
      to: [staffEmail],
      replyTo: params.email,
      subject: `Website message: ${params.subject.replace(/[\r\n]+/g, " ").trim()}`.slice(0, 150),
      text,
    });
    if (error) {
      console.error("Failed to send contact form notification:", error);
      return { success: false, error: error.message };
    }
    return { success: true };
  } catch (error) {
    console.error("Error sending contact form notification:", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Unknown error",
    };
  }
}
