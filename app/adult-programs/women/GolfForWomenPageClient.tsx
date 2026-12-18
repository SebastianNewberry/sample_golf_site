"use client";

import { programPageClientGrid } from "@/app/components/program-page-layout";
import { GolfForWomenClient } from "./GolfForWomenClient";
import { AdultProgramPageWrapper } from "@/app/components/AdultProgramPageWrapper";
import { ProgramFeaturesAndDetails } from "@/app/components/ProgramFeaturesAndDetails";
import { parseSchedule } from "@/lib/session-schedule";
import type { StaticImageData } from "next/image";
import type { ProgramSession } from "@/lib/program-types";
import type { ProgramDetail } from "@/lib/program-details";

interface GolfForWomenPageClientProps {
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

export function GolfForWomenPageClient({
  imageUrl,
  defaultImage,
  title,
  description,
  programId,
  programPrice,
  duration,
  sessions,
  currentPage = "women",
  features,
  details,
  initialSessionId,
}: GolfForWomenPageClientProps) {
  return (
    <div className={programPageClientGrid}>
      <AdultProgramPageWrapper
        programName="Golf For Women"
        currentPage="women"
        sessions={sessions}
        initialSessionId={initialSessionId}
      >
        {({ selectedSessionId, onSessionChange }) => (
          <GolfForWomenClient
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
