"use client";

import { useState, ReactNode, ReactElement, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { motion, AnimatePresence } from "motion/react";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { SessionCalendar } from "@/app/components/SessionCalendar";
import { hasSessionStarted, parseSchedule } from "@/lib/session-schedule";
import { ProgramSidebarHeader } from "@/app/components/ProgramSidebarHeader";
import { ProgramSidebarNav } from "@/app/components/ProgramSidebarNav";
import { useProgramSidebarNav } from "@/lib/use-program-sidebar-nav";
import { SessionSchedulePanel } from "@/app/components/SessionSchedulePanel";
import type { ProgramSession } from "@/lib/program-types";

type RenderProps = {
  selectedSessionId: string;
  onSessionChange: (id: string) => void;
};

type SessionWithEnrollment = ProgramSession & {
  isBooked?: boolean;
  spotsRemaining?: number;
};

interface JuniorProgramPageWrapperProps {
  programName: string;
  currentPage: string;
  sessions: SessionWithEnrollment[];
  children: ReactNode | ((props: RenderProps) => ReactElement);
  initialSessionId?: string | undefined;
}

export function JuniorProgramPageWrapper({
  programName,
  currentPage: _currentPage,
  sessions,
  children,
  initialSessionId,
}: JuniorProgramPageWrapperProps) {
  const isSessionUnavailable = (session: SessionWithEnrollment) => {
    const isStarted = hasSessionStarted(session.schedule, session.startDate);
    return isStarted || (session.isBooked ?? false);
  };

  // Separate state for Accordion expansion and Purchase selection
  const [expandedSessionId, setExpandedSessionId] = useState<string>(
    initialSessionId || "",
  );
  const [purchaseSessionId, setPurchaseSessionId] = useState<string>(() => {
    if (!initialSessionId) return "";
    const session = sessions.find((s) => s.id === initialSessionId);
    if (!session || isSessionUnavailable(session)) return "";
    return initialSessionId;
  });
  const { showNav, toggleNav } = useProgramSidebarNav();

  const router = useRouter();
  const lastRefreshRef = useRef(0);

  // Refresh server-provided session availability on tab refocus / visibility return
  useEffect(() => {
    const refreshIfStale = () => {
      if (document.visibilityState === "hidden") return;
      const now = Date.now();
      if (now - lastRefreshRef.current < 3000) return;
      lastRefreshRef.current = now;
      router.refresh();
    };
    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        refreshIfStale();
      }
    };
    window.addEventListener("focus", refreshIfStale);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      window.removeEventListener("focus", refreshIfStale);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [router]);

  const lastAppliedInitialSessionRef = useRef<string | undefined>(
    initialSessionId,
  );

  // Keep accordion & purchase selection synced if initialSessionId or sessions update
  useEffect(() => {
    if (
      initialSessionId &&
      initialSessionId !== lastAppliedInitialSessionRef.current
    ) {
      lastAppliedInitialSessionRef.current = initialSessionId;
      const matched = sessions.find((s) => s.id === initialSessionId);
      if (matched) {
        setExpandedSessionId(matched.id);
        setPurchaseSessionId(isSessionUnavailable(matched) ? "" : matched.id);
        return;
      }
    }

    if (purchaseSessionId) {
      const selected = sessions.find((s) => s.id === purchaseSessionId);
      if (!selected || isSessionUnavailable(selected)) {
        setPurchaseSessionId("");
      }
    }
  }, [initialSessionId, purchaseSessionId, sessions]);

  const handleAccordionChange = (val: string) => {
    setExpandedSessionId(val);

    // If expanding a section (val is not empty)
    if (val) {
      const session = sessions.find((s) => s.id === val);
      if (session) {
        const isUnavailable = isSessionUnavailable(session);

        if (!isUnavailable) {
          setPurchaseSessionId(val);
        }
        // Unavailable sessions: expand schedule only — keep current purchase selection
      }
    }
  };

  const handlePurchaseChange = (val: string) => {
    setPurchaseSessionId(val);
    // Only auto-expand the sidebar accordion on desktop where it sits side-by-side.
    // On mobile, expanding it above the viewport pushes the dropdowns off-screen.
    if (
      typeof window !== "undefined" &&
      window.matchMedia("(min-width: 1024px)").matches
    ) {
      setExpandedSessionId(val);
    }
  };

  const isRenderFunction = typeof children === "function";

  const sortedSessions = [...sessions].sort((a, b) => {
    const aUnavailable = isSessionUnavailable(a);
    const bUnavailable = isSessionUnavailable(b);
    if (aUnavailable === bUnavailable) return 0;
    return aUnavailable ? 1 : -1;
  });

  return (
    <>
      {/* Left Sidebar - Program Links + Calendar */}
      <div className="lg:col-span-3 min-w-0 space-y-2">
        <ProgramSidebarHeader
          title={programName}
          showNav={showNav}
          onToggle={toggleNav}
        />

        <ProgramSidebarNav variant="junior" mode="desktop" />

        {/* Mobile animated nav */}
        <AnimatePresence initial={false}>
          {showNav && (
            <motion.div
              initial={{ opacity: 0, y: -10, height: 0 }}
              animate={{ opacity: 1, y: 0, height: "auto" }}
              exit={{ opacity: 0, y: -10, height: 0 }}
              transition={{ duration: 0.25, ease: "easeOut" }}
              className="lg:hidden overflow-hidden mb-2"
            >
              <ProgramSidebarNav variant="junior" mode="mobile" />
            </motion.div>
          )}
        </AnimatePresence>

        <SessionSchedulePanel
          footnote={
            sessions.some((s) => isSessionUnavailable(s)) ? (
              <p className="text-xs text-red-500 mt-2 font-medium">
                * Call to inquire about joining past sessions that have already
                started or are sold out
              </p>
            ) : undefined
          }
        >
          {sessions.length > 0 ? (
            <Accordion
              type="single"
              collapsible
              value={expandedSessionId}
              onValueChange={handleAccordionChange}
              className="w-full"
            >
              {sortedSessions.map((session) => {
                const schedule = session.schedule
                  ? parseSchedule(session.schedule)
                  : null;
                const isStarted = hasSessionStarted(
                  session.schedule,
                  session.startDate,
                );

                return (
                  <AccordionItem
                    key={session.id}
                    value={session.id}
                    className="border-b last:border-0 px-4"
                  >
                    <AccordionTrigger className="text-left hover:no-underline py-3">
                      <span className="font-medium text-sm">
                        {session.name ? session.name : "Session Details"}
                        {isStarted && (
                          <span className="text-red-600 ml-1">
                            (Started)
                          </span>
                        )}
                        {!isStarted && session.isBooked && (
                          <span className="text-red-600 ml-1">
                            (Sold Out)
                          </span>
                        )}
                      </span>
                    </AccordionTrigger>
                    <AccordionContent className="pb-4">
                      <SessionCalendar schedule={schedule} />
                    </AccordionContent>
                  </AccordionItem>
                );
              })}
            </Accordion>
          ) : (
            <div className="p-6 text-center text-gray-500 text-sm font-medium">
              No Sessions Yet
            </div>
          )}
        </SessionSchedulePanel>
      </div>

      {/* Main Content */}
      <div className="lg:col-span-6 min-w-0">
        {isRenderFunction
          ? (children as (props: RenderProps) => ReactElement)({
            selectedSessionId: purchaseSessionId,
            onSessionChange: handlePurchaseChange,
          })
          : children}
      </div>
    </>
  );
}
