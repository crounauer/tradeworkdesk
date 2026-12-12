export function hasOilBurnerDetails(fuelType: string, applianceType: string): boolean {
  return fuelType === "oil" && ["combi", "system", "regular", "back_boiler", "boiler", "aga"].includes(applianceType);
}
