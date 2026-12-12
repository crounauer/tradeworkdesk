export const BURNER_STAGE_OPTIONS = [
  { value: "single", label: "Single stage" },
  { value: "two", label: "Twin stage" },
  { value: "fully_modulating", label: "Modulating" },
] as const;

export type BurnerStage = typeof BURNER_STAGE_OPTIONS[number]["value"];

export function hasOilBoilerBurnerStage(fuelType: string, applianceType: string): boolean {
  return fuelType === "oil" && ["combi", "system", "regular", "back_boiler", "boiler"].includes(applianceType);
}

export function hasOilBurnerDetails(fuelType: string, applianceType: string): boolean {
  return fuelType === "oil" && ["combi", "system", "regular", "back_boiler", "boiler", "aga"].includes(applianceType);
}
