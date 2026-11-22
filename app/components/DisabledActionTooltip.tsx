"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export function DisabledActionTooltip({
  reason,
  children,
  className,
}: {
  reason: string | null;
  children: ReactNode;
  className?: string;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [tapped, setTapped] = useState(false);

  const isOpen = Boolean(reason) && (hovered || focused || tapped);

  useEffect(() => {
    if (!reason) {
      setHovered(false);
      setFocused(false);
      setTapped(false);
    }
  }, [reason]);

  useEffect(() => {
    if (!tapped) return;
    const handleOutsidePointerDown = (e: PointerEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setTapped(false);
      }
    };
    document.addEventListener("pointerdown", handleOutsidePointerDown);
    return () => {
      document.removeEventListener("pointerdown", handleOutsidePointerDown);
    };
  }, [tapped]);

  return (
    <TooltipProvider delayDuration={0}>
      <Tooltip disableHoverableContent open={isOpen}>
        <TooltipTrigger asChild>
          <div
            ref={containerRef}
            className={cn(
              "w-full",
              reason && "cursor-not-allowed",
              className,
            )}
            onPointerEnter={(e) => {
              if (e.pointerType !== "touch") setHovered(true);
            }}
            onPointerLeave={(e) => {
              if (e.pointerType !== "touch") {
                setHovered(false);
                setTapped(false);
              }
            }}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onPointerDown={(e) => {
              if (reason) {
                if (e.pointerType === "touch") {
                  setTapped(true);
                } else {
                  setHovered(true);
                }
              }
            }}
            onClick={(e) => {
              if (reason) {
                e.preventDefault();
              }
            }}
          >
            {children}
          </div>
        </TooltipTrigger>
        {reason && (
          <TooltipContent side="bottom" className="pointer-events-none">
            <p>{reason}</p>
          </TooltipContent>
        )}
      </Tooltip>
    </TooltipProvider>
  );
}
