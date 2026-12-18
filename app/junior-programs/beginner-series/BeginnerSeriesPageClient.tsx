"use client";

import { BeginnerSeriesClient } from "./BeginnerSeriesClient";
import { JuniorProgramPageWrapper } from "@/app/components/JuniorProgramPageWrapper";
import { ProgramFeaturesAndDetails } from "@/app/components/ProgramFeaturesAndDetails";
import { programPageClientGrid } from "@/app/components/program-page-layout";
import { parseSchedule } from "@/lib/session-schedule";
import type { StaticImageData } from "next/image";
import type { ProgramSession } from "@/lib/program-types";
import type { ProgramDetail } from "@/lib/program-details";

interface BeginnerSeriesPageClientProps {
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

export function BeginnerSeriesPageClient({
  imageUrl,
  defaultImage,
  title,
  description,
  programId,
  programPrice,
  duration,
  sessions,
  currentPage = "beginner-series",
  features,
  details,
  initialSessionId,
}: BeginnerSeriesPageClientProps) {
  const sessionsList = sessions.map((s) => {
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
  });

  return (
    <div className={programPageClientGrid}>
      <JuniorProgramPageWrapper
        programName="Junior Beginner Series"
        currentPage="beginner-series"
        sessions={sessions}
        initialSessionId={initialSessionId}
      >
        {({ selectedSessionId, onSessionChange }) => (
          <BeginnerSeriesClient
            imageUrl={imageUrl}
            defaultImage={defaultImage}
            title={title}
            description={description}
            programId={programId}
            programPrice={programPrice}
            duration={duration}
            sessions={sessionsList}
            selectedSessionId={selectedSessionId}
            onSessionChange={onSessionChange}
          />
        )}
      </JuniorProgramPageWrapper>

      {/* Right: Features & Details */}
      <div className="lg:col-span-4 space-y-6">
        <ProgramFeaturesAndDetails features={features} details={details} />
      </div>
    </div>
  );
}
