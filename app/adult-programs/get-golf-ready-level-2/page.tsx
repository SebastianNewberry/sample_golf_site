import defaultImage from "@/public/golf_ready_level2.webp";
import { getProgramPageData } from "@/db/queries/programs";
import ProgramComingSoonCard from "@/app/components/ProgramComingSoonCard";
import {
  programPageContent,
  programPageGrid,
} from "@/app/components/program-page-layout";
import { GetGolfReadyLevel2PageClient } from "./GetGolfReadyLevel2PageClient";

export const dynamic = "force-dynamic";

const PROGRAM_ID = "eb15499e-b573-4027-a2dc-1335bc7613b1";

export default async function GetGolfReadyLevel2({
  searchParams,
}: {
  searchParams: Promise<{ sessionId?: string }>;
}) {
  const [{ sessionId }, record] = await Promise.all([
    searchParams,
    getProgramPageData(PROGRAM_ID),
  ]);

  return (
    <div className={programPageContent}>
      <div className={programPageGrid}>
        {record ? (
          <GetGolfReadyLevel2PageClient
            imageUrl={record.program.imageUrl || undefined}
            defaultImage={defaultImage}
            title={record.program.name}
            description={record.program.description || ""}
            programId={record.program.id}
            programPrice={parseFloat(record.program.price)}
            duration={record.program.duration}
            sessions={record.sessions}
            currentPage="get-golf-ready-level-2"
            features={record.program.features || []}
            details={record.program.details || []}
            initialSessionId={sessionId}
          />
        ) : (
          <>
            <div className="lg:col-span-3 space-y-2">
              <h1 className="text-2xl font-bold text-gray-800 mb-4">
                Get Golf Ready Level II
              </h1>
            </div>
            <div className="lg:col-span-7">
              <ProgramComingSoonCard programName="Get Golf Ready (Level II)" />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
