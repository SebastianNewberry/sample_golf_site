"use client";

import type { StaticImageData } from "next/image";
import { ProgramCard } from "@/app/components/ProgramCard";
import type { ProgramPurchaseSession } from "@/app/components/ProgramPurchaseSection";

interface DevelopmentalCampClientProps {
  imageUrl?: string;
  defaultImage: StaticImageData | string;
  title: string;
  description: string;
  programId: string;
  programPrice: number;
  duration: string;
  sessions: ProgramPurchaseSession[];
  selectedSessionId: string;
  onSessionChange: (sessionId: string) => void;
}

export function DevelopmentalCampClient({
  imageUrl,
  defaultImage,
  title,
  description,
  programId,
  programPrice,
  duration,
  sessions,
  selectedSessionId,
  onSessionChange,
}: DevelopmentalCampClientProps) {
  return (
    <ProgramCard
      imageUrl={imageUrl}
      alt={title}
      defaultImage={defaultImage}
      title={title}
      description={description}
      programId={programId}
      programPrice={programPrice}
      duration={duration}
      sessions={sessions}
      registrationType="junior"
      selectedSessionId={selectedSessionId}
      onSessionChange={onSessionChange}
    />
  );
}
