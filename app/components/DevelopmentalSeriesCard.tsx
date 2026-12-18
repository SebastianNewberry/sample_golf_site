"use client";

import { useState } from "react";
import Image from "next/image";
import { ProgramPurchaseSection } from "@/app/components/ProgramPurchaseSection";
import { ProgramPageTitle } from "@/app/components/ProgramPageTitle";
import {
  programCardImageClass,
  programCardImageContainer,
  programCardImageFrame,
} from "@/app/components/program-page-layout";
import type { ProgramSession } from "@/lib/program-types";
import { PROGRAM_IMAGES, resolveProgramImage } from "@/lib/program-images";
import { SafeHTML } from "@/app/components/SafeHTML";
import { parseSchedule } from "@/lib/session-schedule";

interface DevelopmentalSeriesCardProps {
  programId: string;
  programName: string;
  programPrice: number;
  duration: string;
  description?: string | null;
  imageUrl?: string | null;
  sessions: ProgramSession[];
  selectedSessionId?: string;
  onSessionChange?: (sessionId: string) => void;
}

export function DevelopmentalSeriesCard({
  programId,
  programName,
  programPrice,
  duration,
  description,
  imageUrl,
  sessions,
  selectedSessionId,
  onSessionChange,
}: DevelopmentalSeriesCardProps) {
  const [internalSessionId, setInternalSessionId] = useState<string>("");

  const currentSessionId = selectedSessionId ?? internalSessionId;
  const handleSessionChange = (sessionId: string) => {
    setInternalSessionId(sessionId);
    if (onSessionChange) {
      onSessionChange(sessionId);
    }
  };

  return (
    <div className="bg-white rounded-xl shadow-lg overflow-hidden">
      <div className={programCardImageContainer}>
        <div className={programCardImageFrame}>
          <div data-program-reveal className="h-full w-full">
            <Image
              src={
                resolveProgramImage(imageUrl, programId) ||
                PROGRAM_IMAGES.juniorDevelopmentSeries
              }
              alt={programName || "Junior Developmental Series"}
              fill
              sizes="(max-width: 1024px) 100vw, 600px"
              unoptimized={
                (resolveProgramImage(imageUrl, programId) ||
                  PROGRAM_IMAGES.juniorDevelopmentSeries) ===
                PROGRAM_IMAGES.juniorDevelopmentSeries
              }
              className={programCardImageClass}
            />
          </div>
        </div>
      </div>

      <div className="p-6">
        <ProgramPageTitle
          variant="junior"
          fallback="Junior Developmental Series"
          className="text-lg font-bold text-gray-900 mb-2"
        />
        <div data-program-reveal>
        {description && description.trim() !== "" ? (
          <SafeHTML
            html={description}
            className="text-gray-700 text-sm leading-relaxed space-y-2 mb-4"
          />
        ) : (
          <>
            <p className="text-gray-700 text-sm leading-relaxed mb-2">
              Our <strong>Junior Developmental Series</strong> is designed for
              intermediate to advanced junior golfers looking to expand their golf
              skills and improve on-course play, and for those golfers who aspire to
              play or are already playing competitive golf.
            </p>
            <p className="text-gray-600 text-sm leading-relaxed mb-4">
              The <strong>Junior Developmental Series</strong> builds on principles
              learned in <strong>Junior Beginner Series</strong> with a personalized
              improvement plan based on each student&apos;s goals, ability, and
              commitment level.
            </p>
          </>
        )}

        <ProgramPurchaseSection
          programId={programId}
          programName={programName}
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
          registrationType="junior"
          selectedSessionId={currentSessionId}
          onSessionChange={handleSessionChange}
        />
        </div>
      </div>
    </div>
  );
}
