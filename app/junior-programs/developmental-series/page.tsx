import { getProgramPageData } from "@/db/queries/programs";
import ProgramComingSoonCard from "@/app/components/ProgramComingSoonCard";
import {
  programPageContent,
  programPageGrid,
} from "@/app/components/program-page-layout";
import { DevelopmentalSeriesPageWrapper } from "@/app/components/DevelopmentalSeriesPageWrapper";
import { DevelopmentalSeriesClient } from "./DevelopmentalSeriesClient";

export const dynamic = "force-dynamic";

const PROGRAM_ID = "cc6a73ca-95fb-4acb-be01-6cee4ce44475";

export default async function JuniorDevelopmentalSeries({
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
          record.program.schedulingType === "series" ? (
            <DevelopmentalSeriesClient
              program={{
                id: record.program.id,
                name: record.program.name,
                description: record.program.description,
                price: record.program.price,
                duration: record.program.duration,
                schedulingType: record.program.schedulingType,
                seriesCapacityPerSlot: record.program.seriesCapacityPerSlot,
                features: record.program.features,
                details: record.program.details,
                pricingOptions: record.pricingOptions,
                imageUrl: record.program.imageUrl,
              }}
              sessions={record.sessions}
              slotEnrollmentData={record.slotEnrollment}
              initialSessionId={sessionId}
            />
          ) : (
            <DevelopmentalSeriesPageWrapper
              programId={record.program.id}
              programName={record.program.name}
              programPrice={parseFloat(record.program.price)}
              duration={record.program.duration}
              description={record.program.description}
              imageUrl={record.program.imageUrl}
              sessions={record.sessions}
              features={record.program.features || []}
              details={record.program.details || []}
              initialSessionId={sessionId}
            />
          )
        ) : (
          <>
            <div className="lg:col-span-3 space-y-2">
              <h1 className="text-2xl font-bold text-gray-800 mb-4">
                Junior Developmental Series
              </h1>
            </div>
            <div className="lg:col-span-7">
              <ProgramComingSoonCard programName="Junior Developmental Series" />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
