"use client";

import { programPageClientGrid } from "@/app/components/program-page-layout";
import { ShortGameSeriesClient } from "./ShortGameSeriesClient";
import { AdultProgramPageWrapper } from "@/app/components/AdultProgramPageWrapper";
import { ProgramFeaturesAndDetails } from "@/app/components/ProgramFeaturesAndDetails";
import { parseSchedule } from "@/lib/session-schedule";
import type { StaticImageData } from "next/image";
import type { ProgramSession } from "@/lib/program-types";
import type { ProgramDetail } from "@/lib/program-details";

interface ShortGameSeriesPageClientProps {
  imageUrl?: string | undefined;
  defaultImage: StaticImageData | string;
  title: string;
  description: string;
  programId: string;
  programPrice: number;
  duration: string;
  sessions: ProgramSession[];
  currentPage?: string;
  features: string[] | null;
  details: string | ProgramDetail[] | null;
  initialSessionId?: string;
}

export function ShortGameSeriesPageClient({
  imageUrl,
  defaultImage,
  title,
  description,
  programId,
  programPrice,
  duration,
  sessions,
  currentPage = "short-game",
  features,
  details,
  initialSessionId,
}: ShortGameSeriesPageClientProps) {
  return (
    <div className={programPageClientGrid}>
      <AdultProgramPageWrapper
        programName="Adult Short Game Series"
        currentPage="short-game"
        sessions={sessions}
        initialSessionId={initialSessionId}
      >
        {({ selectedSessionId, onSessionChange }) => (
          <ShortGameSeriesClient
            imageUrl={imageUrl}
            defaultImage={defaultImage}
            title={title}
            description={description}
            programId={programId}
            programPrice={programPrice}
            duration={duration}
            sessions={sessions.map((s) => {
              const schedule = s.schedule ? parseSchedule(s.schedule) : null;
              const startDate =
                schedule && schedule.length > 0 ? schedule[0].date : s.startDate;
              return {
                id: s.id,
                name: s.name,
                startDate,
                isBooked: s.isBooked,
                spotsRemaining:
                  s.spotsRemaining ?? Math.max(0, s.capacity - s.enrolledCount),
                schedule,
              };
            })}
            selectedSessionId={selectedSessionId}
            onSessionChange={onSessionChange}
          />
        )}
      </AdultProgramPageWrapper>

      {/* Right: Features & Details */}
      <div className="lg:col-span-4 space-y-6">
        <ProgramFeaturesAndDetails features={features} details={details} />
      </div>
    </div>
  );
}
