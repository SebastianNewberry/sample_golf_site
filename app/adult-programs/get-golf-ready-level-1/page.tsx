import defaultImage from "@/public/golf_ready_level1.webp";
import { getProgramPageData } from "@/db/queries/programs";
import ProgramComingSoonCard from "@/app/components/ProgramComingSoonCard";
import {
  programPageContent,
  programPageGrid,
} from "@/app/components/program-page-layout";
import { GetGolfReadyLevel1PageClient } from "./GetGolfReadyLevel1PageClient";

export const dynamic = "force-dynamic";

const PROGRAM_ID = "583078c5-6e1f-40fc-a1a0-8c1cc88a6d7b";

export default async function GetGolfReadyLevel1({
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
          <GetGolfReadyLevel1PageClient
            imageUrl={record.program.imageUrl || undefined}
            defaultImage={defaultImage}
            title={record.program.name}
            description={record.program.description || ""}
            programId={record.program.id}
            programPrice={parseFloat(record.program.price)}
            duration={record.program.duration}
            sessions={record.sessions}
            currentPage="get-golf-ready-level-1"
            features={record.program.features || []}
            details={record.program.details || []}
            initialSessionId={sessionId}
          />
        ) : (
          <>
            <div className="lg:col-span-3 space-y-2">
              <h1 className="text-2xl font-bold text-gray-800 mb-4">
                Get Golf Ready Level I
              </h1>
            </div>
            <div className="lg:col-span-7">
              <ProgramComingSoonCard programName="Get Golf Ready (Level I)" />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
