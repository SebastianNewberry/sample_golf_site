import { getProgramPageData } from "@/db/queries/programs";
import { getPrivateInstructionSlots } from "@/db/queries/private-instruction";
import ProgramComingSoonCard from "@/app/components/ProgramComingSoonCard";
import { programPageContent } from "@/app/components/program-page-layout";
import { JuniorPrivateGolfInstructionClient } from "./JuniorPrivateGolfInstructionClient";

export const dynamic = "force-dynamic";

const PROGRAM_ID = "754bf4be-0ef6-4123-b5ff-b107e03c2f10";

export default async function JuniorPrivateGolfInstruction() {
  const [record, slots] = await Promise.all([
    getProgramPageData(PROGRAM_ID),
    getPrivateInstructionSlots("junior"),
  ]);

  if (!record) {
    return (
      <div className={programPageContent}>
        <div className="grid lg:grid-cols-13 gap-6">
          <div className="lg:col-span-3 space-y-2">
            <h1 className="text-2xl font-bold text-gray-800 mb-4">
              Junior Private Golf Instruction
            </h1>
          </div>
          <div className="lg:col-span-7">
            <ProgramComingSoonCard programName="Junior Private Golf Instruction" />
          </div>
        </div>
      </div>
    );
  }

  return (
    <JuniorPrivateGolfInstructionClient
      program={record.program}
      initialAvailableSlots={slots}
    />
  );
}
