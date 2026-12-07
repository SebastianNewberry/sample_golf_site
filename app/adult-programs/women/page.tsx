import defaultImage from "@/public/golf_for_women.webp";
import { getProgramPageData } from "@/db/queries/programs";
import ProgramComingSoonCard from "@/app/components/ProgramComingSoonCard";
import {
  programPageContent,
  programPageGrid,
} from "@/app/components/program-page-layout";
import { GolfForWomenPageClient } from "./GolfForWomenPageClient";

export const dynamic = "force-dynamic";

const PROGRAM_ID = "9160a3a8-a652-4ddf-a13f-298336168e04";

export default async function GolfForWomenProgram({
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
          <GolfForWomenPageClient
            imageUrl={record.program.imageUrl || undefined}
            defaultImage={defaultImage}
            title={record.program.name}
            description={record.program.description || ""}
            programId={record.program.id}
            programPrice={parseFloat(record.program.price)}
            duration={record.program.duration}
            sessions={record.sessions}
            currentPage="women"
            features={record.program.features || []}
            details={record.program.details || []}
            initialSessionId={sessionId}
          />
        ) : (
          <>
            <div className="lg:col-span-3 space-y-2">
              <h1 className="text-2xl font-bold text-gray-800 mb-4">
                Golf For Women
              </h1>
            </div>
            <div className="lg:col-span-7">
              <ProgramComingSoonCard programName="Golf For Women" />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
