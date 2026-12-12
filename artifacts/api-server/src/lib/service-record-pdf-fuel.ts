import { supabaseAdmin } from "./supabase";

export async function getFormFuelType(formType: string, record: Record<string, unknown>, tenantId: string, jobFuelType: string): Promise<string> {
  if (formType !== "service_record" || typeof record.appliance_id !== "string") return jobFuelType;
  const { data, error } = await supabaseAdmin.from("appliances")
    .select("fuel_type")
    .eq("id", record.appliance_id)
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (error || !data) throw new Error("Unable to load the service record appliance for PDF generation");
  return data.fuel_type || "oil";
}
