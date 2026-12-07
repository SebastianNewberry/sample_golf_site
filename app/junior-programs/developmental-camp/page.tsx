import defaultImage from "@/public/junior_golf_camp.webp";
import { getProgramPageData } from "@/db/queries/programs";
import ProgramComingSoonCard from "@/app/components/ProgramComingSoonCard";
import {
  programPageContent,
  programPageGrid,
} from "@/app/components/program-page-layout";
import { DevelopmentalCampPageClient } from "./DevelopmentalCampPageClient";

export const dynamic = "force-dynamic";

const PROGRAM_ID = "8102629d-9ec3-4034-beca-16683db482f2";

export default async function JuniorDevelopmentalGolfCamp({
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
          <DevelopmentalCampPageClient
            imageUrl={record.program.imageUrl || undefined}
            defaultImage={defaultImage}
            title={record.program.name}
            description={record.program.description || ""}
            programId={record.program.id}
            programPrice={parseFloat(record.program.price)}
            duration={record.program.duration}
            sessions={record.sessions}
            currentPage="developmental-camp"
            features={record.program.features || []}
            details={record.program.details || []}
            initialSessionId={sessionId}
          />
        ) : (
          <>
            <div className="lg:col-span-3 space-y-2">
              <h1 className="text-2xl font-bold text-gray-800 mb-4">
                Junior Developmental Golf Camp
              </h1>
            </div>
            <div className="lg:col-span-7">
              <ProgramComingSoonCard programName="Junior Developmental Golf Camp" />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
