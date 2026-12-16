import { supabaseAdmin } from "./supabase";

export async function resolveJobTechnician(tenantId: string, selectedId?: string | null) {
  const { data, error } = await supabaseAdmin
    .from("profiles")
    .select("id")
    .eq("tenant_id", tenantId)
    .eq("is_active", true)
    .eq("can_be_assigned_jobs", true)
    .limit(2);
  if (error) return { technicianId: null, error };
  return { technicianId: data.length === 0 ? null : data.length === 1 ? data[0].id : selectedId || null, error: null };
}
