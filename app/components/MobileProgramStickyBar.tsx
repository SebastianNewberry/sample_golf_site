"use client";

import { useEffect, useState, type RefObject } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowDown, ArrowUp } from "lucide-react";

interface MobileProgramStickyBarProps {
  targetRef: RefObject<HTMLElement | null>;
  priceLabel: string;
  sublabel?: string;
  ctaLabel: string;
  enabled?: boolean;
  showBeforeScroll?: boolean;
}

export function MobileProgramStickyBar({
  targetRef,
  priceLabel,
  sublabel,
  ctaLabel,
  enabled = true,
  showBeforeScroll = false,
}: MobileProgramStickyBarProps) {
  const [hasScrolled, setHasScrolled] = useState(false);
  const [targetInView, setTargetInView] = useState(false);
  const [footerInView, setFooterInView] = useState(false);
  const [targetAbove, setTargetAbove] = useState(false);

  useEffect(() => {
    if (!enabled) return;

    const updateScrollState = () => {
      setHasScrolled(window.scrollY > 80);
      const el = targetRef.current;
      if (el) {
        const rect = el.getBoundingClientRect();
        setTargetAbove(rect.bottom < 80);
      }
    };

    updateScrollState();
    window.addEventListener("scroll", updateScrollState, { passive: true });
    return () => window.removeEventListener("scroll", updateScrollState);
  }, [enabled, targetRef]);

  useEffect(() => {
    if (!enabled) return;
    const targetEl = targetRef.current;
    if (!targetEl) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        setTargetInView(entry.isIntersecting);
      },
      { threshold: 0.12 },
    );

    observer.observe(targetEl);
    return () => observer.disconnect();
  }, [enabled, targetRef]);

  useEffect(() => {
    if (!enabled) return;
    const footerEl = document.querySelector("footer");
    if (!footerEl) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        setFooterInView(entry.isIntersecting);
      },
      { threshold: 0.05 },
    );

    observer.observe(footerEl);
    return () => observer.disconnect();
  }, [enabled]);

  const isVisible =
    enabled && (hasScrolled || showBeforeScroll) && !targetInView && !footerInView;

  const handleJump = () => {
    targetRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <AnimatePresence>
      {isVisible && (
        <motion.div
          initial={{ y: "100%", opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: "100%", opacity: 0 }}
          transition={{ duration: 0.22, ease: "easeOut" }}
          className="fixed bottom-0 inset-x-0 z-40 border-t border-gray-200 bg-white/95 backdrop-blur-sm shadow-[0_-6px_20px_rgba(0,0,0,0.08)] lg:hidden"
          style={{ paddingBottom: "env(safe-area-inset-bottom, 0px)" }}
        >
          <div className="mx-auto flex w-[92%] max-w-2xl items-center justify-between gap-3 py-2.5">
            <div className="min-w-0">
              <p className="text-lg font-bold text-green-700 leading-tight tabular-nums truncate">
                {priceLabel}
              </p>
              {sublabel && (
                <p className="text-[11px] font-medium text-gray-500 leading-tight truncate mt-0.5">
                  {sublabel}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={handleJump}
              className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-orange-500 px-4 text-sm font-semibold text-white shadow-sm transition-colors active:bg-orange-600 cursor-pointer"
            >
              <span>{ctaLabel}</span>
              {targetAbove ? (
                <ArrowUp className="h-4 w-4 shrink-0" />
              ) : (
                <ArrowDown className="h-4 w-4 shrink-0" />
              )}
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
