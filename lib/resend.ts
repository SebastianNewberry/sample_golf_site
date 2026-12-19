import "server-only";

import { Resend } from "resend";
import { Resource } from "sst";

let cachedResend: Resend | null = null;

/**
 * Lazily initialize the Resend client so `next build` doesn't crash when
 * EMAIL_API_KEY isn't present in the build environment.
 */
export function getResend(): Resend {
  if (!cachedResend) {
    const apiKey = Resource.EMAIL_API_KEY.value;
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
  return Boolean(Resource.EMAIL_API_KEY.value);
}

// Default sender email address for all outgoing emails
// Set EMAIL_FROM (e.g. "Toski Golf Academy <info@toskigolfacademy.com>") once the
// domain is verified in Resend. Resend's test sender below can ONLY deliver to the
// Resend account owner's own address — customers receive nothing.
export const DEFAULT_FROM_EMAIL =
  Resource.EMAIL_FROM.value?.trim() || "onboarding@resend.dev";
