import defaultImage from "@/public/adult_open_practice.webp";
import { getProgramPageData } from "@/db/queries/programs";
import ProgramComingSoonCard from "@/app/components/ProgramComingSoonCard";
import {
  programPageContent,
  programPageGrid,
} from "@/app/components/program-page-layout";
import { OpenPracticePageClient } from "./OpenPracticePageClient";

export const dynamic = "force-dynamic";

const PROGRAM_ID = "0dc3ac70-8346-44c4-9ef6-b638ccbb9082";

export default async function AdultOpenPractice({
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
          <OpenPracticePageClient
            imageUrl={record.program.imageUrl || undefined}
            defaultImage={defaultImage}
            title={record.program.name}
            description={record.program.description || ""}
            programId={record.program.id}
            programPrice={parseFloat(record.program.price)}
            duration={record.program.duration}
            sessions={record.sessions}
            currentPage="open-practice"
            features={record.program.features || []}
            details={record.program.details || []}
            initialSessionId={sessionId}
          />
        ) : (
          <>
            <div className="lg:col-span-3 space-y-2">
              <h1 className="text-2xl font-bold text-gray-800 mb-4">
                Adult Open Practice
              </h1>
            </div>
            <div className="lg:col-span-7">
              <ProgramComingSoonCard programName="Adult Open Practice" />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
