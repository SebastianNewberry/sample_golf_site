import defaultImage from "@/public/junior_beginner_series.webp";
import { getProgramPageData } from "@/db/queries/programs";
import ProgramComingSoonCard from "@/app/components/ProgramComingSoonCard";
import {
  programPageContent,
  programPageGrid,
} from "@/app/components/program-page-layout";
import { BeginnerSeriesPageClient } from "./BeginnerSeriesPageClient";

export const dynamic = "force-dynamic";

const PROGRAM_ID = "0284e4eb-fd96-4626-9009-272b7d985d88";

export default async function JuniorBeginnerSeries({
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
          <BeginnerSeriesPageClient
            imageUrl={record.program.imageUrl || undefined}
            defaultImage={defaultImage}
            title={record.program.name}
            description={record.program.description || ""}
            programId={record.program.id}
            programPrice={parseFloat(record.program.price)}
            duration={record.program.duration}
            sessions={record.sessions}
            currentPage="beginner-series"
            features={record.program.features || []}
            details={record.program.details || []}
            initialSessionId={sessionId}
          />
        ) : (
          <>
            <div className="lg:col-span-3 space-y-2">
              <h1 className="text-2xl font-bold text-gray-800 mb-4">
                Junior Beginner Series
              </h1>
            </div>
            <div className="lg:col-span-7">
              <ProgramComingSoonCard programName="Junior Beginner Series" />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
