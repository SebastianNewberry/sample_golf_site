"use client";

import Image, { type StaticImageData } from "next/image";
import { ReactNode } from "react";
import {
  ProgramPurchaseSection,
  type ProgramPurchaseSession,
} from "@/app/components/ProgramPurchaseSection";
import { ProgramPageTitle } from "@/app/components/ProgramPageTitle";
import { SafeHTML } from "@/app/components/SafeHTML";
import {
  programCardImageContainer,
  programCardImageFrame,
  programCardImageFrameTall,
} from "@/app/components/program-page-layout";

interface ProgramCardProps {
  imageUrl?: string;
  alt: string;
  defaultImage: StaticImageData | string;
  title: string;
  description: string;
  programId: string;
  programPrice: number;
  duration: string;
  sessions: ProgramPurchaseSession[];
  registrationType: "adult" | "junior";
  selectedSessionId?: string;
  onSessionChange?: (sessionId: string) => void;
  showContactButton?: boolean;
  extraContent?: ReactNode;
  imageClassName?: string;
  /** Golf for Women — taller hero than standard program pages */
  tallImage?: boolean;
  imageFit?: "cover" | "contain";
}

function resolveProgramImageSrc(
  imageUrl: string | undefined,
  defaultImage: StaticImageData | string,
): StaticImageData | string {
  if (!imageUrl) return defaultImage;
  // When the DB imageUrl points to the same local /public file as the static import,
  // prefer the static import so Next.js uses its content-hashed URL and never serves
  // a stale cached version after the asset is replaced.
  if (typeof defaultImage !== "string" && imageUrl.startsWith("/")) {
    const fileStem = imageUrl
      .split("/")
      .pop()
      ?.replace(/\.[^.]+$/, "");
    if (fileStem && defaultImage.src.includes(`/${fileStem}.`)) {
      return defaultImage;
    }
  }
  return imageUrl;
}

export function ProgramCard({
  imageUrl,
  alt,
  defaultImage,
  title,
  description,
  programId,
  programPrice,
  duration,
  sessions,
  registrationType,
  selectedSessionId,
  onSessionChange,
  showContactButton = false,
  extraContent,
  imageClassName,
  tallImage = false,
  imageFit = "cover",
}: ProgramCardProps) {
  const isContain = imageFit === "contain";
  const imageFrame = isContain
    ? "relative w-full max-w-[600px] aspect-[5/3]"
    : tallImage
      ? programCardImageFrameTall
      : programCardImageFrame;
  const imageFitClass = isContain ? "object-contain" : "object-cover";

  return (
    <div className="bg-white rounded-xl shadow-lg overflow-hidden w-full min-w-0">
      {/* Image */}
      <div className={programCardImageContainer}>
        <div className={imageFrame}>
          <div data-program-reveal className="h-full w-full">
            <Image
              src={resolveProgramImageSrc(imageUrl, defaultImage)}
              alt={alt}
              width={1200}
              height={960}
              quality={95}
              sizes="(max-width: 1024px) 100vw, 1200px"
              className={`h-full w-full ${imageFitClass} ${imageClassName || ""}`}
              priority
            />
          </div>
        </div>
      </div>

      {/* Description and Price below image */}
      <div className="p-5 sm:p-6 min-w-0">
        <ProgramPageTitle
          variant={registrationType}
          fallback={title}
          className="text-lg font-bold text-gray-900 mb-2"
        />
        <div data-program-reveal>
          <div className="text-gray-700 text-sm leading-relaxed mb-6 [&_p]:mb-3 [&_h2]:text-xl [&_h2]:font-bold [&_h2]:mb-2 [&_h2]:mt-4 [&_h3]:text-lg [&_h3]:font-semibold [&_h3]:mb-2 [&_h3]:mt-3 [&_ul]:list-disc [&_ul]:ml-5 [&_ol]:list-decimal [&_ol]:ml-5 [&_li]:mb-1 font-sans">
            <SafeHTML html={description} />
          </div>

          {/* Price & Buttons */}
          <ProgramPurchaseSection
            programId={programId}
            programName={title}
            programPrice={programPrice}
            duration={duration}
            sessions={sessions}
            registrationType={registrationType}
            selectedSessionId={selectedSessionId}
            onSessionChange={onSessionChange}
            showContactButton={showContactButton}
          />

          {/* Extra content after purchase section */}
          {extraContent}
        </div>
      </div>
    </div>
  );
}
