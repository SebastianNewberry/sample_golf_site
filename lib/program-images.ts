import type { StaticImageData } from "next/image";
import golfReadyLevel1 from "@/public/golf_ready_level1.webp";
import golfReadyLevel2 from "@/public/golf_ready_level2.webp";
import adultShortGame from "@/public/adult_short_game.webp";
import golfForWomen from "@/public/golf_for_women.webp";
import adultPrivateInstruction from "@/public/adult_private_instruction.webp";
import adultOpenPractice from "@/public/adult_open_practice.webp";
import juniorBeginnerSeries from "@/public/junior_beginner_series.webp";
import juniorDevelopmentSeries from "@/public/junior_development_series.gif";
import juniorGolfCamp from "@/public/junior_golf_camp.webp";
import juniorPrivateInstruction from "@/public/junior_private_instruction.webp";
import juniorPrograms from "@/public/junior_programs.webp";
import heroImage from "@/public/hero.webp";
import golfGift from "@/public/golf_gift.jpg";

export const PROGRAM_IMAGES = {
  golfReadyLevel1,
  golfReadyLevel2,
  adultShortGame,
  golfForWomen,
  adultPrivateInstruction,
  adultOpenPractice,
  juniorBeginnerSeries,
  juniorDevelopmentSeries,
  juniorGolfCamp,
  juniorPrivateInstruction,
  juniorPrograms,
  heroImage,
  golfGift,
} as const;

// Mapping of program IDs to their static high-resolution image imports
export const PROGRAM_IMAGE_MAP: Record<string, StaticImageData> = {
  // Adult Programs
  "583078c5-6e1f-40fc-a1a0-8c1cc88a6d7b": golfReadyLevel1, // Get Golf Ready Level I
  "eb15499e-b573-4027-a2dc-1335bc7613b1": golfReadyLevel2, // Get Golf Ready Level II
  "9bc2b2b7-2774-4971-b469-4ce2a8d3a707": adultShortGame, // Adult Short Game Series
  "9160a3a8-a652-4ddf-a13f-298336168e04": golfForWomen, // Golf for Women
  "f89b62ee-ffda-421d-a525-8bd2a580f24e": adultPrivateInstruction, // Adult Private Golf Instruction
  "0dc3ac70-8346-44c4-9ef6-b638ccbb9082": adultOpenPractice, // Adult Open Practice

  // Junior Programs
  "0284e4eb-fd96-4626-9009-272b7d985d88": juniorBeginnerSeries, // Junior Beginner Series
  "cc6a73ca-95fb-4acb-be01-6cee4ce44475": juniorDevelopmentSeries, // Junior Developmental Series
  "8102629d-9ec3-4034-beca-16683db482f2": juniorGolfCamp, // Junior Golf Camp / Junior Developmental Golf Camp
  "754bf4be-0ef6-4123-b5ff-b107e03c2f10": juniorPrivateInstruction, // Junior Private Golf Instruction
};

// Map local /public paths to their static imports so Next.js always uses
// content-hashed URLs and never serves a stale cached low-res asset.
const LOCAL_PUBLIC_IMAGE_MAP: Record<string, StaticImageData> = {
  "/golf_ready_level1.webp": golfReadyLevel1,
  "/golf_ready_level2.webp": golfReadyLevel2,
  "/adult_short_game.webp": adultShortGame,
  "/golf_for_women.webp": golfForWomen,
  "/adult_private_instruction.webp": adultPrivateInstruction,
  "/adult_open_practice.webp": adultOpenPractice,
  "/junior_beginner_series.webp": juniorBeginnerSeries,
  "/junior_development_series.gif": juniorDevelopmentSeries,
  "/junior_golf_camp.webp": juniorGolfCamp,
  "/junior_private_instruction.webp": juniorPrivateInstruction,
  "/junior_programs.webp": juniorPrograms,
  "/hero.webp": heroImage,
  "/golf_gift.jpg": golfGift,
};

export function resolveProgramImage(
  imageUrl?: string | null,
  programId?: string,
): StaticImageData | string | undefined {
  if (imageUrl) {
    const normalized = imageUrl.trim();
    if (LOCAL_PUBLIC_IMAGE_MAP[normalized]) {
      return LOCAL_PUBLIC_IMAGE_MAP[normalized];
    }
    return normalized;
  }
  if (programId && PROGRAM_IMAGE_MAP[programId]) {
    return PROGRAM_IMAGE_MAP[programId];
  }
  return undefined;
}

const CONTAIN_PROGRAM_IDS = new Set<string>([
  "583078c5-6e1f-40fc-a1a0-8c1cc88a6d7b", // Get Golf Ready Level I
  "eb15499e-b573-4027-a2dc-1335bc7613b1", // Get Golf Ready Level II
]);

const CONTAIN_IMAGE_URLS = new Set<string>([
  "/golf_ready_level1.webp",
  "/golf_ready_level2.webp",
]);

/**
 * Logo-style program graphics (like Get Golf Ready Level I & II) should use
 * `object-contain` in square thumbnails so text isn't cropped or zoomed in.
 */
export function shouldContainProgramImage(
  imageUrl?: string | null,
  programId?: string,
): boolean {
  if (programId && CONTAIN_PROGRAM_IDS.has(programId)) {
    return true;
  }
  if (imageUrl && CONTAIN_IMAGE_URLS.has(imageUrl.trim())) {
    return true;
  }
  return false;
}
