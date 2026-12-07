"use client";

import { useEffect, useState } from "react";

export type PrivateInstructionSlot = {
  date: string;
  startTime: string;
  endTime: string;
};

type Audience = "adult" | "junior";

const cachedSlots = new Map<Audience, PrivateInstructionSlot[]>();
const inflight = new Map<Audience, Promise<PrivateInstructionSlot[]>>();

/** Clear cached private instruction availability (e.g. after checkout completes). */
export function invalidatePrivateInstructionSlots(type?: Audience) {
  if (type) {
    cachedSlots.delete(type);
    inflight.delete(type);
  } else {
    cachedSlots.clear();
    inflight.clear();
  }
}

function isSlot(value: unknown): value is PrivateInstructionSlot {
  if (typeof value !== "object" || value === null) return false;
  const slot = value as Record<string, unknown>;
  return (
    typeof slot.date === "string" &&
    typeof slot.startTime === "string" &&
    typeof slot.endTime === "string"
  );
}

function loadSlots(type: Audience): Promise<PrivateInstructionSlot[]> {
  const pending = inflight.get(type);
  if (pending) return pending;

  const request = fetch(`/api/programs/private-availability?type=${type}`, {
    cache: "no-store",
  })
    .then(async (response) => {
      if (!response.ok) throw new Error("Failed to load times");
      const body: unknown = await response.json();
      if (
        typeof body !== "object" ||
        body === null ||
        !Array.isArray((body as { slots?: unknown }).slots)
      ) {
        throw new Error("Failed to load times");
      }
      const slots = (body as { slots: unknown[] }).slots.filter(isSlot);
      cachedSlots.set(type, slots);
      return slots;
    })
    .finally(() => {
      inflight.delete(type);
    });

  inflight.set(type, request);
  return request;
}

/** Loads open times for the private page that is open. Always revalidates on visit (no TTL). */
export function usePrivateInstructionSlots(type: Audience) {
  const [slots, setSlots] = useState<PrivateInstructionSlot[]>(
    () => cachedSlots.get(type) ?? [],
  );
  const [loading, setLoading] = useState(() => !cachedSlots.has(type));

  useEffect(() => {
    const cached = cachedSlots.get(type);
    let cancelled = false;

    if (cached) {
      // Render last-fetched slots immediately to avoid a skeleton flash,
      // and always fetch fresh availability from the server right away (no TTL).
      setSlots(cached);
      setLoading(false);
      loadSlots(type)
        .then((nextSlots) => {
          if (!cancelled) setSlots(nextSlots);
        })
        .catch(() => {
          // Keep existing slots if background refresh fails
        });
      return () => {
        cancelled = true;
      };
    }

    setLoading(true);
    loadSlots(type)
      .then((nextSlots) => {
        if (!cancelled) {
          setSlots(nextSlots);
          setLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSlots([]);
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [type]);

  return { slots, loading };
}
