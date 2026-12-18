"use client";

import { programPageClientGrid } from "@/app/components/program-page-layout";
import { DevelopmentalSeriesCard } from "@/app/components/DevelopmentalSeriesCard";
import { JuniorProgramPageWrapper } from "@/app/components/JuniorProgramPageWrapper";
import { ProgramFeaturesAndDetails } from "@/app/components/ProgramFeaturesAndDetails";
import type { ProgramSession } from "@/lib/program-types";
import type { ProgramDetail } from "@/lib/program-details";

interface DevelopmentalSeriesPageWrapperProps {
  programId: string;
  programName: string;
  programPrice: number;
  duration: string;
  description?: string | null;
  imageUrl?: string | null;
  sessions: ProgramSession[];
  features: string[] | null;
  details: string | ProgramDetail[] | null;
  initialSessionId?: string;
}

export function DevelopmentalSeriesPageWrapper({
  programId,
  programName,
  programPrice,
  duration,
  description,
  imageUrl,
  sessions,
  features,
  details,
  initialSessionId,
}: DevelopmentalSeriesPageWrapperProps) {
  return (
    <div className={programPageClientGrid}>
      <JuniorProgramPageWrapper
        programName="Junior Developmental Series"
        currentPage="developmental-series"
        sessions={sessions}
        initialSessionId={initialSessionId}
      >
        {({ selectedSessionId, onSessionChange }) => (
          <DevelopmentalSeriesCard
            programId={programId}
            programName={programName}
            programPrice={programPrice}
            duration={duration}
            description={description}
            imageUrl={imageUrl}
            sessions={sessions}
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
