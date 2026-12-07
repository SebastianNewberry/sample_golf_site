"use client";

import { useEffect, useRef } from "react";
import ProgramComingSoonCard from "@/app/components/ProgramComingSoonCard";
import { PrivateInstructionSkeleton } from "@/app/components/PrivateInstructionSkeleton";
import { useProgramCatalog } from "@/app/components/ProgramCatalogContext";
import { usePrivateInstructionSlots } from "@/app/components/usePrivateInstructionSlots";
import {
  programPageContent,
  programPageReveal,
} from "@/app/components/program-page-layout";
import { AdultPrivateGolfInstructionClient } from "./AdultPrivateGolfInstructionClient";

const PROGRAM_ID = "f89b62ee-ffda-421d-a525-8bd2a580f24e";

export default function AdultPrivateGolfInstruction() {
  const { status, error, getProgram, ensureLoaded } = useProgramCatalog();
  const { slots, loading } = usePrivateInstructionSlots("adult");
  const isReady = status === "ready" && !loading;
  const revealOnReady = useRef(!isReady);

  useEffect(() => {
    ensureLoaded();
  }, [ensureLoaded]);

  if (status === "error") {
    return (
      <div className={programPageContent}>
        <p className="py-16 text-center text-sm text-red-600">
          {error ?? "Could not load programs."}{" "}
          <button type="button" className="underline" onClick={ensureLoaded}>
            Try again
          </button>
        </p>
      </div>
    );
  }

  if (!isReady) {
    return <PrivateInstructionSkeleton layout="adult" />;
  }

  const record = getProgram(PROGRAM_ID);
  const contentClassName = revealOnReady.current
    ? programPageReveal
    : programPageContent;

  if (!record) {
    return (
      <div className={contentClassName}>
        <div className="grid lg:grid-cols-13 gap-6">
          <div className="lg:col-span-3 space-y-2">
            <h1 className="text-2xl font-bold text-gray-800 mb-4">
              Adult Private Golf Instruction
            </h1>
          </div>
          <div data-program-reveal className="lg:col-span-7">
            <ProgramComingSoonCard programName="Adult Private Golf Instruction" />
          </div>
        </div>
      </div>
    );
  }

  return (
    <AdultPrivateGolfInstructionClient
      program={record.program}
      initialAvailableSlots={slots}
      slotsLoading={loading}
      reveal={revealOnReady.current}
    />
  );
}
