"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";

/**
 * Snapshot only the individual skeleton placeholder slots (`[data-skeleton-slot]`)
 * when the skeleton unmounts and fade those snapshots out while the incoming
 * real content slots (`[data-program-reveal]`) fade in.
 * Static chrome (sidebar nav, card shells, headings) is never cloned or faded.
 */
export function ProgramSkeletonHandoff({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    return () => {
      if (!el) return;
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

      const slots = Array.from(
        el.querySelectorAll<HTMLElement>("[data-skeleton-slot]"),
      );
      if (slots.length === 0) return;

      const clones: HTMLElement[] = [];

      for (const slot of slots) {
        const rect = slot.getBoundingClientRect();
        if (rect.width < 8 || rect.height < 8) continue;

        const clone = slot.cloneNode(true) as HTMLElement;
        clone.removeAttribute("data-skeleton-slot");
        clone.style.position = "absolute";
        clone.style.top = `${rect.top + window.scrollY}px`;
        clone.style.left = `${rect.left + window.scrollX}px`;
        clone.style.width = `${rect.width}px`;
        clone.style.height = `${rect.height}px`;
        clone.style.margin = "0";
        clone.style.zIndex = "30";
        clone.style.pointerEvents = "none";
        clone.style.overflow = "hidden";
        clones.push(clone);
      }

      if (clones.length === 0) return;

      window.requestAnimationFrame(() => {
        if (document.querySelector("[data-program-skeleton]")) return;
        for (const clone of clones) {
          const remove = () => clone.remove();
          document.body.appendChild(clone);
          clone.classList.add("program-page-leave");
          clone.addEventListener("animationend", remove, { once: true });
          window.setTimeout(remove, 250);
        }
      });
    };
  }, []);

  return (
    <div ref={ref} data-program-skeleton>
      {children}
    </div>
  );
}
