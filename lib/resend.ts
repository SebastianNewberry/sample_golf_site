import "server-only";

import { Resend } from "resend";

let cachedResend: Resend | null = null;

/**
 * Lazily initialize the Resend client so `next build` doesn't crash when
 * EMAIL_API_KEY / RESEND_API_KEY isn't present in the build environment.
 */
export function getResend(): Resend {
  if (!cachedResend) {
    const apiKey = process.env.EMAIL_API_KEY || process.env.RESEND_API_KEY;
    cachedResend = new Resend(apiKey);
  }
  return cachedResend;
}

export const resend = {
  get emails() {
    return getResend().emails;
  },
};

export function hasEmailApiKey(): boolean {
  return Boolean(process.env.EMAIL_API_KEY || process.env.RESEND_API_KEY);
}

// Default sender email address for all outgoing emails
// Set EMAIL_FROM (e.g. "Toski Golf Academy <info@toskigolfacademy.com>") once the
// domain is verified in Resend. Resend's test sender below can ONLY deliver to the
// Resend account owner's own address — customers receive nothing.
export const DEFAULT_FROM_EMAIL =
  process.env.EMAIL_FROM?.trim() || "onboarding@resend.dev";
