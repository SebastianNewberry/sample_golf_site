export interface AcademyLocationInfo {
  season: "Summer" | "Winter";
  name: string;
  address: string;
  cityStateZip: string;
  mapsHref: string;
  embedMapUrl: string;
}

const SUMMER_LOCATION: AcademyLocationInfo = {
  season: "Summer",
  name: "Sanctuary Lake Golf Course",
  address: "1450 E. South Blvd.",
  cityStateZip: "Troy, MI 48085",
  mapsHref:
    "https://www.google.com/maps/search/?api=1&query=Sanctuary+Lake+Golf+Course+1450+E+South+Blvd+Troy+MI+48085",
  embedMapUrl:
    "https://maps.google.com/maps?q=Sanctuary+Lake+Golf+Course,+1450+E.+South+Blvd,+Troy,+MI+48085&t=&z=15&ie=UTF8&iwloc=&output=embed",
};

const WINTER_LOCATION: AcademyLocationInfo = {
  season: "Winter",
  name: "Evolution SportsPlex",
  address: "141 South Opdyke Rd",
  cityStateZip: "Auburn Hills, MI 48326",
  mapsHref:
    "https://www.google.com/maps/search/?api=1&query=Evolution+SportsPlex+141+South+Opdyke+Rd+Auburn+Hills+MI+48326",
  embedMapUrl:
    "https://maps.google.com/maps?q=Evolution+SportsPlex,+141+South+Opdyke+Rd,+Auburn+Hills,+MI+48326&t=&z=15&ie=UTF8&iwloc=&output=embed",
};

/**
 * Returns the academy location for the given date (defaults to today in America/New_York):
 * - Summer (Apr–Oct): Sanctuary Lake Golf Course (Troy)
 * - Winter (Nov–Mar): Evolution SportsPlex (Auburn Hills)
 */
export function getCurrentAcademyLocation(
  date: Date = new Date(),
): AcademyLocationInfo {
  const month = Number(
    new Intl.DateTimeFormat("en-US", {
      month: "numeric",
      timeZone: "America/New_York",
    }).format(date),
  );
  return month >= 4 && month <= 10 ? SUMMER_LOCATION : WINTER_LOCATION;
}
