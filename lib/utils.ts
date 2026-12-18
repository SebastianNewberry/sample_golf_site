import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { z } from "zod";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const PHONE_PARTIAL_PATTERNS = [
  /^$/,
  /^\($/,
  /^\(\d{1,3}$/,
  /^\(\d{3}\)$/,
  /^\(\d{3}\) $/,
  /^\(\d{3}\) \d{1,3}$/,
  /^\(\d{3}\) \d{3}$/,
  /^\(\d{3}\) \d{3}-$/,
  /^\(\d{3}\) \d{3}-\d{1,4}$/,
] as const;

export function formatPhoneNumberFromDigits(value: string): string {
  const digits = value.replace(/\D/g, "").slice(0, 10);

  if (digits.length === 0) return "";
  if (digits.length <= 3) return `(${digits}`;
  if (digits.length <= 6) return `(${digits.slice(0, 3)}) ${digits.slice(3)}`;
  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
}

/** Formats a phone value from digits (used when loading saved values). */
export function formatPhoneNumber(value: string) {
  return formatPhoneNumberFromDigits(value);
}

/**
 * Formats phone input while typing. Auto-inserts symbols when entering digits,
 * but allows manual "(", ")", "-", and spaces when digits haven't changed.
 */
export function formatPhoneNumberInput(
  newValue: string,
  previousValue = "",
): string {
  const rawDigits = newValue.replace(/\D/g, "");
  // Strip leading US country code "1" when pasting/autofilling "+1 (248) 563-3561" or "12485633561"
  const normalizedDigits =
    rawDigits.length === 11 && rawDigits.startsWith("1")
      ? rawDigits.slice(1)
      : rawDigits.slice(0, 10);
  const oldDigits = previousValue.replace(/\D/g, "");

  if (normalizedDigits !== oldDigits) {
    return formatPhoneNumberFromDigits(normalizedDigits);
  }

  const sanitized = newValue.replace(/[^\d()\- \s]/g, "").slice(0, 14);
  if (PHONE_PARTIAL_PATTERNS.some((pattern) => pattern.test(sanitized))) {
    return sanitized;
  }

  return formatPhoneNumberFromDigits(normalizedDigits);
}

export function countPhoneDigits(value: string): number {
  return value.replace(/\D/g, "").length;
}

/**
 * US numbers are 10 digits. Area code and exchange cannot start with 0 or 1.
 * Formatting characters are ignored, so a partial mask like `(248) 563-` fails.
 */
export const usPhoneNumberSchema = z.string().refine(
  (value) => /^[2-9]\d{2}[2-9]\d{6}$/.test(value.replace(/\D/g, "")),
  { message: "Enter a valid phone number" },
);

/**
 * Formats a number or string into a standard price format "1,000.00"
 */
export function formatPrice(value: string | number): string {
  if (!value && value !== 0) return "0.00";
  const num = typeof value === "string" ? parseFloat(value) : value;
  if (isNaN(num)) return "0.00";
  
  return num.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/**
 * Formats a raw 12-character gift card code as XXXX-XXXX-XXXX for display.
 */
export function formatGiftCardCode(raw: string): string {
  const clean = raw.replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 12);
  const parts = [
    clean.slice(0, 4),
    clean.slice(4, 8),
    clean.slice(8, 12),
  ].filter(Boolean);
  return parts.join("-");
}
