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

export const APPLIANCE_TYPE_OPTIONS = [
  { value: "combi", label: "Combi" },
  { value: "system", label: "System" },
  { value: "regular", label: "Regular" },
  { value: "back_boiler", label: "Back Boiler" },
  { value: "boiler", label: "Boiler (Other)" },
  { value: "heat_pump", label: "Heat Pump" },
  { value: "water_heater", label: "Water Heater" },
  { value: "stove", label: "Stove" },
  { value: "fire", label: "Fire" },
  { value: "aga", label: "AGA" },
  { value: "other", label: "Other" },
];
