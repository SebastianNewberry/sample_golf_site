"use client";

import { programPageClientGrid } from "@/app/components/program-page-layout";

import { GolfCampClient } from "./GolfCampClient";
import { JuniorProgramPageWrapper } from "@/app/components/JuniorProgramPageWrapper";
import { ProgramFeaturesAndDetails } from "@/app/components/ProgramFeaturesAndDetails";
import { parseSchedule } from "@/lib/session-schedule";
import type { StaticImageData } from "next/image";
import type { ProgramSession } from "@/lib/program-types";
import type { ProgramDetail } from "@/lib/program-details";

interface GolfCampPageClientProps {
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

export function GolfCampPageClient({
  imageUrl,
  defaultImage,
  title,
  description,
  programId,
  programPrice,
  duration,
  sessions,
  currentPage = "golf-camp",
  features,
  details,
  initialSessionId,
}: GolfCampPageClientProps) {
  // The following state and calculations are now handled by JuniorProgramPageWrapper
  // const [selectedSessionId, setSelectedSessionId] = useState<string>("");
  // const selectedSession = sessions.find((s) => s.id === selectedSessionId);
  // const schedule = selectedSession?.schedule
  //   ? parseSchedule(selectedSession.schedule)
  //   : null;
  // const sessionsList = sessions.map((s) => ({ id: s.id, name: s.name }));

  return (
    <div className={programPageClientGrid}>
      <JuniorProgramPageWrapper
        programName="Junior Golf Camp"
        currentPage="golf-camp"
        sessions={sessions}
        initialSessionId={initialSessionId}
      >
        {({ selectedSessionId, onSessionChange }) => (
          <GolfCampClient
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
      </JuniorProgramPageWrapper>

      {/* Right: Features & Details */}
      <div className="lg:col-span-4 space-y-6">
        <ProgramFeaturesAndDetails features={features} details={details} />
      </div>
    </div>
  );
}
