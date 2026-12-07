import { getProgramPageData } from "@/db/queries/programs";
import { getPrivateInstructionSlots } from "@/db/queries/private-instruction";
import ProgramComingSoonCard from "@/app/components/ProgramComingSoonCard";
import { programPageContent } from "@/app/components/program-page-layout";
import { AdultPrivateGolfInstructionClient } from "./AdultPrivateGolfInstructionClient";

export const dynamic = "force-dynamic";

const PROGRAM_ID = "f89b62ee-ffda-421d-a525-8bd2a580f24e";

export default async function AdultPrivateGolfInstruction() {
  const [record, slots] = await Promise.all([
    getProgramPageData(PROGRAM_ID),
    getPrivateInstructionSlots("adult"),
  ]);

  if (!record) {
    return (
      <div className={programPageContent}>
        <div className="grid lg:grid-cols-13 gap-6">
          <div className="lg:col-span-3 space-y-2">
            <h1 className="text-2xl font-bold text-gray-800 mb-4">
              Adult Private Golf Instruction
            </h1>
          </div>
          <div className="lg:col-span-7">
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
    />
  );
}
