import defaultImage from "@/public/adult_short_game.webp";
import { getProgramPageData } from "@/db/queries/programs";
import ProgramComingSoonCard from "@/app/components/ProgramComingSoonCard";
import {
  programPageContent,
  programPageGrid,
} from "@/app/components/program-page-layout";
import { ShortGameSeriesPageClient } from "./ShortGameSeriesPageClient";

export const dynamic = "force-dynamic";

const PROGRAM_ID = "9bc2b2b7-2774-4971-b469-4ce2a8d3a707";

export default async function AdultShortGameSeries({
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
          <ShortGameSeriesPageClient
            imageUrl={record.program.imageUrl || undefined}
            defaultImage={defaultImage}
            title={record.program.name}
            description={record.program.description || ""}
            programId={record.program.id}
            programPrice={parseFloat(record.program.price)}
            duration={record.program.duration}
            sessions={record.sessions}
            currentPage="short-game"
            features={record.program.features || []}
            details={record.program.details || []}
            initialSessionId={sessionId}
          />
        ) : (
          <>
            <div className="lg:col-span-3 space-y-2">
              <h1 className="text-2xl font-bold text-gray-800 mb-4">
                Adult Short Game Series
              </h1>
            </div>
            <div className="lg:col-span-7">
              <ProgramComingSoonCard programName="Adult Short Game Series" />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
