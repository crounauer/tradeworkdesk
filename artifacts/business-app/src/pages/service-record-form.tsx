import { useForm } from "react-hook-form";
import { useEffect, useRef, useState } from "react";
import { format } from "date-fns";
import { useCreateServiceRecord, useUpdateServiceRecord, useGetJob, useListAppliances, customFetch, getListAppliancesQueryKey, type Appliance, type CreateServiceRecordBody, type ServiceRecord } from "@workspace/api-client-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams, useLocation, useSearch } from "wouter";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { useServiceRecordDraft } from "@/hooks/use-service-record-draft";
import { APPLIANCE_TYPE_OPTIONS } from "@/lib/appliance";
import { CheckCircle2, ArrowLeft, FileDown, Calendar, Wrench, Shield, AlertTriangle, Flame, Gauge, Trash2 } from "lucide-react";
import { Link } from "wouter";

type ApplianceServiceRecord = ServiceRecord & { appliance_id?: string | null };
type ApplianceServiceRecordBody = CreateServiceRecordBody & { appliance_id?: string | null };

interface ServiceRecordFormData {
  service_date: string;
  visual_inspection: string;
  appliance_condition: string;
  flue_inspection: string;
  combustion_co2: string;
  combustion_co: string;
  combustion_o2: string;
  combustion_temp: string;
  combustion_efficiency: string;
  stage_two_combustion_co2: string;
  stage_two_combustion_co: string;
  stage_two_combustion_o2: string;
  stage_two_combustion_temp: string;
  stage_two_combustion_efficiency: string;
  stage_two_smoke_test: string;
  stage_two_smoke_number: string;
  smoke_test: string;
  smoke_number: string;
  burner_cleaned: boolean;
  heat_exchanger_cleaned: boolean;
  nozzle_checked: boolean;
  nozzle_replaced: boolean;
  nozzle_size_fitted: string;
  oil_pressure: string;
  electrodes_checked: boolean;
  electrodes_replaced: boolean;
  filter_checked: boolean;
  filter_cleaned: boolean;
  filter_replaced: boolean;
  oil_line_checked: boolean;
  fire_valve_checked: boolean;
  seals_gaskets_checked: boolean;
  seals_gaskets_replaced: boolean;
  controls_checked: boolean;
  thermostat_checked: boolean;
  safety_devices_checked: boolean;
  safety_devices_notes: string;
  capacitor_value: string;
  capacitor_actual_reading: string;
  appliance_make: string;
  appliance_manufacturer_date: string;
  appliance_model: string;
  appliance_serial: string;
  appliance_type: string;
  appliance_output: string;
  appliance_location_within_property: string;
  burner_make_model: string;
  fuel_supply_type_details: string;
  burner_oring: string;
  heat_exchanger_cleaned_tb: boolean;
  heat_exchanger_turbulators: string;
  blast_nozzle_size: string;
  blast_nozzle_replaced: boolean;
  blast_electrode_settings_checked: boolean;
  blast_electrode_settings_text: string;
  blast_oring_replaced: boolean;
  electronics_controlbox: string;
  capacitor_reading_text: string;
  motor_text: string;
  solenoid_notes: string;
  control_panel_notes: string;
  prv_notes: string;
  expansion_vessel_notes: string;
  oil_hoses_notes: string;
  combustion_chamber_baffles: string;
  rope_seal_gasket_comments: string;
  condensate_cleaned_tb: boolean;
  condensate_condition: string;
  oil_pump_pressure: string;
  solenoid_checked: boolean;
  electrodes_condition: string;
  electrode_settings: string;
  air_setting: string;
  blast_tube_condition: string;
  overall_condition_remarks: string;
  leaks_found: boolean;
  leaks_details: string;
  defects_found: boolean;
  defects_details: string;
  advisories: string;
  parts_required: string;
  work_completed: string;
  appliance_safe: boolean;
  follow_up_required: boolean;
  follow_up_notes: string;
  next_service_due: string;
  additional_notes: string;
  gas_tightness_pass: boolean;
  gas_standing_pressure: string;
  gas_working_pressure: string;
  gas_operating_pressure: string;
  gas_burner_pressure: string;
  gas_heat_input: string;
  co_co2_ratio: string;
  flue_spillage_test: string;
  ventilation_adequate: boolean;
  gas_meter_type: string;
  gas_safe_engineer_id: string;
  cp12_certificate_number: string;
  landlord_certificate: boolean;
  appliance_classification: "safe" | "at_risk" | "immediately_dangerous" | "not_to_current_standards" | "";
  warning_notice_issued: boolean;
  warning_notice_type: string;
  warning_notice_details: string;
  customer_warned: boolean;
  gas_valve_checked: boolean;
  injectors_checked: boolean;
  pilot_checked: boolean;
  ignition_checked: boolean;
  gas_pressure_checked: boolean;
}

export default function ServiceRecordForm({ oil = false }: { oil?: boolean }) {
  const { jobId } = useParams<{ jobId: string }>();
  const search = useSearch();
  const { user, profile } = useAuth();
  const applianceId = new URLSearchParams(search).get("appliance_id") || "";
  return <ServiceRecordFormContent key={`${user?.id}:${profile?.tenant_id}:${jobId}:${applianceId}:${oil}`} oil={oil} />;
}

function ServiceRecordFormContent({ oil }: { oil: boolean }) {
  const { jobId } = useParams<{ jobId: string }>();
  const search = useSearch();
  const applianceIdFromUrl = new URLSearchParams(search).get("appliance_id") || "";
  const [, setLocation] = useLocation();
  const { user } = useAuth();
  const { toast } = useToast();

  const queryClient = useQueryClient();
  const { data: job, isLoading: isLoadingJob, isError: jobError } = useGetJob(jobId!);
  const { data: propertyAppliances = [], isLoading: isLoadingPropertyAppliances, isError: propertyAppliancesError } = useListAppliances(
    { property_id: job?.property_id || "" },
    { query: { enabled: !oil && Boolean(job?.property_id), queryKey: getListAppliancesQueryKey({ property_id: job?.property_id || "" }) } },
  );
  const { data: jobAppliances = [], isLoading: isLoadingJobAppliances, isError: jobAppliancesError } = useQuery<Appliance[]>({
    queryKey: [`/api/jobs/${jobId}/appliances`],
    enabled: oil && !!jobId,
    queryFn: () => customFetch(`${import.meta.env.BASE_URL}api/jobs/${jobId}/appliances`) as Promise<Appliance[]>,
  });
  const appliances = oil ? jobAppliances : propertyAppliances;
  const isLoadingAppliances = oil ? isLoadingJobAppliances : isLoadingPropertyAppliances;
  const appliancesError = oil ? jobAppliancesError : propertyAppliancesError;
  const oilAppliances = appliances.filter((appliance) => appliance.fuel_type === "oil" || !appliance.fuel_type);
  const linkedGas = job?.appliance?.fuel_type === "gas" || job?.appliance?.fuel_type === "lpg";
  const needsOilSelection = oil && !applianceIdFromUrl && oilAppliances.length > 1;
  const needsOilAppliance = oil && !applianceIdFromUrl && oilAppliances.length === 0 && linkedGas;
  const invalidOilAppliance = oil && !!applianceIdFromUrl && !oilAppliances.some((appliance) => appliance.id === applianceIdFromUrl);
  const autoOilAppliance = oil && oilAppliances.length === 1 ? oilAppliances[0] : undefined;
  const recordApplianceId = applianceIdFromUrl || (oil && (linkedGas || appliances.length > 1) ? autoOilAppliance?.id || "" : "");
  const recordQueryKey = [`/api/service-records/job/${jobId}`, recordApplianceId];
  const { data: existingRecord, isLoading: isLoadingExisting, isError: recordError, dataUpdatedAt } = useQuery<ApplianceServiceRecord | null>({
    queryKey: recordQueryKey,
    enabled: !!jobId && (!oil || (!isLoadingJob && !isLoadingAppliances && !appliancesError && !needsOilSelection && !needsOilAppliance && !invalidOilAppliance)),
    queryFn: () => customFetch(`${import.meta.env.BASE_URL}api/service-records/job/${jobId}${recordApplianceId ? `?appliance_id=${encodeURIComponent(recordApplianceId)}` : ""}`) as Promise<ApplianceServiceRecord | null>,
  });

  const createMutation = useCreateServiceRecord();
  const updateMutation = useUpdateServiceRecord();

  const { register, handleSubmit, reset, watch, setValue, getValues } = useForm<ServiceRecordFormData>({
    defaultValues: { service_date: format(new Date(), "yyyy-MM-dd") },
  });
  const populatedAt = useRef(0);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [selectedApplianceId, setSelectedApplianceId] = useState("");
  const [burnerStages, setBurnerStages] = useState<"single" | "two" | "fully_modulating">("single");
  const modulationPressures = Array.from({ length: 16 }, (_, index) => index + 5);
  const [modulationReadings, setModulationReadings] = useState<Array<{ fan_speed: string; co2: string; o2: string; co: string; nox: string }>>(
    () => modulationPressures.map(() => ({ fan_speed: "", co2: "", o2: "", co: "", nox: "" })),
  );
  const [oilStep, setOilStep] = useState(1);
  const { profile } = useAuth();
  const isAdmin = profile?.role === "admin" || profile?.role === "super_admin";

  const fuelType = oil ? "oil" : job?.appliance?.fuel_type || "oil";

  const isGas = fuelType === "gas" || fuelType === "lpg";
  const isOil = !isGas;
  const recordAppliance = appliances.find((appliance) => appliance.id === (applianceIdFromUrl || existingRecord?.appliance_id || autoOilAppliance?.id || selectedApplianceId))
    || (!oil || !linkedGas ? job?.appliance : undefined);
  const applianceType = watch("appliance_type") || existingRecord?.appliance_type || recordAppliance?.boiler_type || "";
  const customApplianceType = applianceType && !APPLIANCE_TYPE_OPTIONS.some((option) => option.value === applianceType)
    ? applianceType
    : "";

  const prefillAppliance = (appliance: Appliance) => {
    const fillBlank = (field: keyof ServiceRecordFormData, value: string) => {
      if (!getValues(field) && value) setValue(field, value as never);
    };
    fillBlank("appliance_make", appliance.manufacturer || "");
    fillBlank("appliance_model", appliance.model || "");
    fillBlank("appliance_serial", appliance.serial_number || "");
    fillBlank("appliance_type", appliance.boiler_type || "");
    fillBlank("appliance_manufacturer_date", appliance.installation_date ? String(appliance.installation_date).slice(0, 10) : "");
    fillBlank("appliance_location_within_property", appliance.location || "");
    fillBlank("burner_make_model", [appliance.burner_make, appliance.burner_model].filter(Boolean).join(" / "));
    fillBlank("fuel_supply_type_details", [appliance.fuel_type, appliance.system_type].filter(Boolean).join(" / "));
    fillBlank("nozzle_size_fitted", appliance.nozzle_size || "");
    fillBlank("oil_pressure", appliance.pump_pressure || "");
    fillBlank("next_service_due", appliance.next_service_due ? String(appliance.next_service_due).slice(0, 10) : "");
    fillBlank("additional_notes", [
      appliance.warranty_expiry ? `Warranty expiry: ${String(appliance.warranty_expiry).slice(0, 10)}` : "",
      appliance.controls ? `Controls: ${appliance.controls}` : "",
      appliance.notes || "",
    ].filter(Boolean).join("\n"));
  };

  const toDatetimeLocal = (v: unknown): string => {
    if (!v) return "";
    const s = String(v);
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s)) return s;
    const d = new Date(s);
    if (isNaN(d.getTime())) return "";
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };

  const CAP_TYPE_LABEL = "Capacitor Type";
  const CAP_VALUE_LABEL = "Capacitor Value";
  const CAP_READING_LABEL = "Capacitor Actual Reading";
  const APPLIANCE_MAKE_LABEL = "Appliance Make";
  const APPLIANCE_MANUFACTURER_DATE_LABEL = "Appliance Manufacturer Date";
  const APPLIANCE_MODEL_LABEL = "Appliance Model";
  const APPLIANCE_SERIAL_LABEL = "Appliance Serial";
  const APPLIANCE_TYPE_LABEL = "Appliance Type";
  const APPLIANCE_OUTPUT_LABEL = "Appliance Output";
  const APPLIANCE_LOCATION_LABEL = "Appliance Location Within Property";
  const BURNER_MAKE_MODEL_LABEL = "Burner Make / Model";
  const FUEL_SUPPLY_TYPE_DETAILS_LABEL = "Fuel Supply Type Details";
  const BURNER_ORING_LABEL = "Burner O-Ring";
  const HEAT_EXCHANGER_CLEANED_LABEL = "Heat Exchanger Cleaned";
  const HEAT_EXCHANGER_CLEANED_LEGACY_LABEL = "Heat Exchanger Cleaned (TB)";
  const HEAT_EXCHANGER_TURBULATORS_LABEL = "Heat Exchanger Turbulators";
  const BLAST_NOZZLE_SIZE_LABEL = "Blast Assembly Nozzle Size";
  const BLAST_NOZZLE_REPLACED_LABEL = "Blast Assembly Nozzle Replaced";
  const BLAST_ELECTRODE_SETTINGS_CHECKED_LABEL = "Blast Assembly Electrode Settings Checked";
  const BLAST_ELECTRODE_SETTINGS_TEXT_LABEL = "Blast Assembly Electrode Settings";
  const BLAST_ORING_REPLACED_LABEL = "Blast Assembly O-Ring Replaced";
  const ELECTRONICS_CONTROLBOX_LABEL = "Electronics Controlbox";
  const CAPACITOR_READING_LABEL = "Capacitor Reading";
  const MOTOR_TEXT_LABEL = "Motor";
  const SOLENOID_NOTES_LABEL = "Solenoid Notes";
  const CONTROL_PANEL_NOTES_LABEL = "Control Panel Notes";
  const PRV_NOTES_LABEL = "PRV Notes";
  const EXPANSION_VESSEL_NOTES_LABEL = "Expansion Vessel Notes";
  const OIL_HOSES_NOTES_LABEL = "Oil Hose/s Notes";
  const COMBUSTION_CHAMBER_BAFFLES_LABEL = "Combustion Chamber Baffles";
  const ROPE_SEAL_GASKET_COMMENTS_LABEL = "Rope Seal / Gasket Comments";
  const CONDENSATE_CLEANED_LABEL = "Condensate Cleaned";
  const CONDENSATE_CONDITION_LABEL = "Condensate Condition";
  const OIL_PUMP_PRESSURE_LABEL = "Oil Pump Pressure";
  const SOLENOID_CHECKED_LABEL = "Solenoid Checked";
  const ELECTRODES_CONDITION_LABEL = "Electrodes Condition";
  const ELECTRODE_SETTINGS_LABEL = "Electrode Settings";
  const AIR_SETTING_LABEL = "Air Setting";
  const BLAST_TUBE_CONDITION_LABEL = "Blast Tube Condition";
  const OVERALL_CONDITION_REMARKS_LABEL = "Overall Condition Remarks";

  const getTaggedLineValue = (text: unknown, label: string): string => {
    const safeText = typeof text === "string" ? text : "";
    const escapedLabel = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const rx = new RegExp(`^${escapedLabel}:\\s*(.*)$`, "mi");
    const m = safeText.match(rx);
    return typeof m?.[1] === "string" ? m[1].trim() : "";
  };

  const stripTaggedSafetyLines = (text: unknown): string => {
    const safeText = typeof text === "string" ? text : "";
    const taggedLabels = [
      "Burner Stages",
      "Stage 2 CO2",
      "Stage 2 CO",
      "Stage 2 O2",
      "Stage 2 Flue Temp",
      "Stage 2 Efficiency",
      "Stage 2 Smoke Test",
      "Stage 2 Smoke Number",
      CAP_TYPE_LABEL,
      CAP_VALUE_LABEL,
      CAP_READING_LABEL,
      APPLIANCE_MAKE_LABEL,
      APPLIANCE_MANUFACTURER_DATE_LABEL,
      APPLIANCE_MODEL_LABEL,
      APPLIANCE_SERIAL_LABEL,
      APPLIANCE_TYPE_LABEL,
      APPLIANCE_OUTPUT_LABEL,
      APPLIANCE_LOCATION_LABEL,
      BURNER_MAKE_MODEL_LABEL,
      FUEL_SUPPLY_TYPE_DETAILS_LABEL,
      BURNER_ORING_LABEL,
      HEAT_EXCHANGER_CLEANED_LABEL,
      HEAT_EXCHANGER_CLEANED_LEGACY_LABEL,
      HEAT_EXCHANGER_TURBULATORS_LABEL,
      BLAST_NOZZLE_SIZE_LABEL,
      BLAST_NOZZLE_REPLACED_LABEL,
      BLAST_ELECTRODE_SETTINGS_CHECKED_LABEL,
      BLAST_ELECTRODE_SETTINGS_TEXT_LABEL,
      BLAST_ORING_REPLACED_LABEL,
      ELECTRONICS_CONTROLBOX_LABEL,
      CAPACITOR_READING_LABEL,
      MOTOR_TEXT_LABEL,
      SOLENOID_NOTES_LABEL,
      CONTROL_PANEL_NOTES_LABEL,
      PRV_NOTES_LABEL,
      EXPANSION_VESSEL_NOTES_LABEL,
      OIL_HOSES_NOTES_LABEL,
      COMBUSTION_CHAMBER_BAFFLES_LABEL,
      ROPE_SEAL_GASKET_COMMENTS_LABEL,
      CONDENSATE_CLEANED_LABEL,
      CONDENSATE_CONDITION_LABEL,
      OIL_PUMP_PRESSURE_LABEL,
      SOLENOID_CHECKED_LABEL,
      ELECTRODES_CONDITION_LABEL,
      ELECTRODE_SETTINGS_LABEL,
      AIR_SETTING_LABEL,
      BLAST_TUBE_CONDITION_LABEL,
      OVERALL_CONDITION_REMARKS_LABEL,
    ];

    return safeText
      .split("\n")
      .filter((line) => {
        const t = line.trimStart();
        return !taggedLabels.some((label) => t.startsWith(`${label}:`));
      })
      .join("\n")
      .trim();
  };

  const watchClassification = watch("appliance_classification");
  const isAtRisk = watchClassification === "at_risk";
  const isImmediatelyDangerous = watchClassification === "immediately_dangerous";
  const showWarningNotice = isAtRisk || isImmediatelyDangerous;

  useEffect(() => {
    if (existingRecord && dataUpdatedAt > populatedAt.current && !draft.hasChanges.current) {
      populatedAt.current = dataUpdatedAt;
      const existingSafetyNotes = existingRecord.safety_devices_notes || "";
      const baseSafetyNotes = stripTaggedSafetyLines(existingSafetyNotes);
      const existingText = (value: string | null | undefined, label: string, fallback = "") =>
        value || getTaggedLineValue(existingSafetyNotes, label) || fallback;
        const existingBool = (value: boolean | null | undefined, label: string) => 
          value ?? getTaggedLineValue(existingSafetyNotes, label) === "Yes"; 
      reset({
        service_date: existingRecord.arrival_time ? String(existingRecord.arrival_time).slice(0, 10) : "",
        visual_inspection: existingRecord.visual_inspection || "",
        appliance_condition: existingRecord.appliance_condition || "",
        flue_inspection: existingRecord.flue_inspection || "",
        combustion_co2: String(existingRecord.combustion_co2 ?? ""),
        combustion_co: String(existingRecord.combustion_co ?? ""),
        combustion_o2: String(existingRecord.combustion_o2 ?? ""),
        combustion_temp: String(existingRecord.combustion_temp ?? ""),
        combustion_efficiency: String(existingRecord.combustion_efficiency ?? ""),
        stage_two_combustion_co2: getTaggedLineValue(existingSafetyNotes, "Stage 2 CO2"),
        stage_two_combustion_co: getTaggedLineValue(existingSafetyNotes, "Stage 2 CO"),
        stage_two_combustion_o2: getTaggedLineValue(existingSafetyNotes, "Stage 2 O2"),
        stage_two_combustion_temp: getTaggedLineValue(existingSafetyNotes, "Stage 2 Flue Temp"),
        stage_two_combustion_efficiency: getTaggedLineValue(existingSafetyNotes, "Stage 2 Efficiency"),
        stage_two_smoke_test: getTaggedLineValue(existingSafetyNotes, "Stage 2 Smoke Test"),
        stage_two_smoke_number: getTaggedLineValue(existingSafetyNotes, "Stage 2 Smoke Number"),
        smoke_test: existingRecord.smoke_test || "",
        smoke_number: String(existingRecord.smoke_number ?? ""),
        burner_cleaned: existingRecord.burner_cleaned ?? false,
        heat_exchanger_cleaned: existingRecord.heat_exchanger_cleaned ?? false,
        nozzle_checked: existingRecord.nozzle_checked ?? false,
        nozzle_replaced: existingRecord.nozzle_replaced ?? false,
        nozzle_size_fitted: existingRecord.nozzle_size_fitted || "",
        oil_pressure: String(existingRecord.oil_pressure ?? ""),
        electrodes_checked: existingRecord.electrodes_checked ?? false,
        electrodes_replaced: existingRecord.electrodes_replaced ?? false,
        filter_checked: existingRecord.filter_checked ?? false,
        filter_cleaned: existingRecord.filter_cleaned ?? false,
        filter_replaced: existingRecord.filter_replaced ?? false,
        oil_line_checked: existingRecord.oil_line_checked ?? false,
        fire_valve_checked: existingRecord.fire_valve_checked ?? false,
        seals_gaskets_checked: existingRecord.seals_gaskets_checked ?? false,
        seals_gaskets_replaced: existingRecord.seals_gaskets_replaced ?? false,
        controls_checked: existingRecord.controls_checked ?? false,
        thermostat_checked: existingRecord.thermostat_checked ?? false,
        safety_devices_checked: existingRecord.safety_devices_checked ?? false,
        safety_devices_notes: baseSafetyNotes,
        capacitor_value: existingText(existingRecord.capacitor_value, CAP_VALUE_LABEL),
        capacitor_actual_reading: existingText(existingRecord.capacitor_actual_reading, CAP_READING_LABEL),
        capacitor_reading_text: existingText(existingRecord.capacitor_actual_reading, CAP_READING_LABEL),
        appliance_make: existingText(existingRecord.appliance_make, APPLIANCE_MAKE_LABEL, recordAppliance?.manufacturer || ""),
        appliance_manufacturer_date: existingText(existingRecord.appliance_manufacturer_date, APPLIANCE_MANUFACTURER_DATE_LABEL),
        appliance_model: existingText(existingRecord.appliance_model, APPLIANCE_MODEL_LABEL, recordAppliance?.model || ""),
        appliance_serial: existingText(existingRecord.appliance_serial, APPLIANCE_SERIAL_LABEL, recordAppliance?.serial_number || ""),
        appliance_type: existingText(existingRecord.appliance_type, APPLIANCE_TYPE_LABEL, recordAppliance?.boiler_type || ""),
        appliance_output: existingText(existingRecord.appliance_output, APPLIANCE_OUTPUT_LABEL),
        appliance_location_within_property: existingText(existingRecord.appliance_location_within_property, APPLIANCE_LOCATION_LABEL, job?.property?.boiler_location || ""),
        burner_make_model: existingText(existingRecord.burner_make_model, BURNER_MAKE_MODEL_LABEL, [recordAppliance?.burner_make, recordAppliance?.burner_model].filter(Boolean).join(" / ")),
        fuel_supply_type_details: existingText(existingRecord.fuel_supply_type_details, FUEL_SUPPLY_TYPE_DETAILS_LABEL, [recordAppliance?.fuel_type, recordAppliance?.system_type].filter(Boolean).join(" / ")),
        burner_oring: existingText(existingRecord.burner_oring, BURNER_ORING_LABEL),
        heat_exchanger_cleaned_tb:
          existingBool(existingRecord.heat_exchanger_cleaned_tb, HEAT_EXCHANGER_CLEANED_LABEL) ||
          getTaggedLineValue(existingSafetyNotes, HEAT_EXCHANGER_CLEANED_LEGACY_LABEL) === "Yes",
        heat_exchanger_turbulators: existingText(existingRecord.heat_exchanger_turbulators, HEAT_EXCHANGER_TURBULATORS_LABEL),
        blast_nozzle_size: existingText(existingRecord.blast_nozzle_size, BLAST_NOZZLE_SIZE_LABEL),
        blast_nozzle_replaced: existingBool(existingRecord.blast_nozzle_replaced, BLAST_NOZZLE_REPLACED_LABEL),
        blast_electrode_settings_checked: existingBool(existingRecord.blast_electrode_settings_checked, BLAST_ELECTRODE_SETTINGS_CHECKED_LABEL),
        blast_electrode_settings_text: existingText(existingRecord.blast_electrode_settings_text, BLAST_ELECTRODE_SETTINGS_TEXT_LABEL),
        blast_oring_replaced: existingBool(existingRecord.blast_oring_replaced, BLAST_ORING_REPLACED_LABEL),
        electronics_controlbox: existingText(existingRecord.electronics_controlbox, ELECTRONICS_CONTROLBOX_LABEL),
        motor_text: existingText(existingRecord.motor_text, MOTOR_TEXT_LABEL),
        solenoid_notes: existingText(existingRecord.solenoid_notes, SOLENOID_NOTES_LABEL),
        control_panel_notes: existingText(existingRecord.control_panel_notes, CONTROL_PANEL_NOTES_LABEL),
        prv_notes: existingText(existingRecord.prv_notes, PRV_NOTES_LABEL),
        expansion_vessel_notes: getTaggedLineValue(existingSafetyNotes, EXPANSION_VESSEL_NOTES_LABEL),
        oil_hoses_notes: existingText(existingRecord.oil_hoses_notes, OIL_HOSES_NOTES_LABEL),
        combustion_chamber_baffles: existingText(existingRecord.combustion_chamber_baffles, COMBUSTION_CHAMBER_BAFFLES_LABEL),
        rope_seal_gasket_comments: existingText(existingRecord.rope_seal_gasket_comments, ROPE_SEAL_GASKET_COMMENTS_LABEL),
        condensate_cleaned_tb: existingBool(existingRecord.condensate_cleaned_tb, CONDENSATE_CLEANED_LABEL),
        condensate_condition: existingText(existingRecord.condensate_condition, CONDENSATE_CONDITION_LABEL),
        oil_pump_pressure: existingText(existingRecord.oil_pump_pressure, OIL_PUMP_PRESSURE_LABEL),
        solenoid_checked: existingBool(existingRecord.solenoid_checked, SOLENOID_CHECKED_LABEL),
        electrodes_condition: existingText(existingRecord.electrodes_condition, ELECTRODES_CONDITION_LABEL),
        electrode_settings: existingText(existingRecord.electrode_settings, ELECTRODE_SETTINGS_LABEL),
        air_setting: existingText(existingRecord.air_setting, AIR_SETTING_LABEL),
        blast_tube_condition: existingText(existingRecord.blast_tube_condition, BLAST_TUBE_CONDITION_LABEL),
        overall_condition_remarks: existingText(existingRecord.overall_condition_remarks, OVERALL_CONDITION_REMARKS_LABEL),
        leaks_found: existingRecord.leaks_found ?? false,
        leaks_details: existingRecord.leaks_details || "",
        defects_found: existingRecord.defects_found ?? false,
        defects_details: existingRecord.defects_details || "",
        advisories: existingRecord.advisories || "",
        parts_required: existingRecord.parts_required || "",
        work_completed: existingRecord.work_completed || "",
        appliance_safe: existingRecord.appliance_safe ?? false,
        follow_up_required: existingRecord.follow_up_required ?? false,
        follow_up_notes: existingRecord.follow_up_notes || "",
        next_service_due: existingRecord.next_service_due ? String(existingRecord.next_service_due).slice(0, 10) : "",
        additional_notes: existingRecord.additional_notes || "",
        gas_tightness_pass: existingRecord.gas_tightness_pass ?? false,
        gas_standing_pressure: existingRecord.gas_standing_pressure || "",
        gas_working_pressure: existingRecord.gas_working_pressure || "",
        gas_operating_pressure: existingRecord.gas_operating_pressure || "",
        gas_burner_pressure: existingRecord.gas_burner_pressure || "",
        gas_heat_input: existingRecord.gas_heat_input || "",
        co_co2_ratio: existingRecord.co_co2_ratio || "",
        flue_spillage_test: existingRecord.flue_spillage_test || "",
        ventilation_adequate: existingRecord.ventilation_adequate ?? false,
        gas_meter_type: existingRecord.gas_meter_type || "",
        gas_safe_engineer_id: existingRecord.gas_safe_engineer_id || "",
        cp12_certificate_number: existingRecord.cp12_certificate_number || "",
        landlord_certificate: existingRecord.landlord_certificate ?? false,
        appliance_classification: (existingRecord.appliance_classification as ServiceRecordFormData["appliance_classification"]) || "",
        warning_notice_issued: existingRecord.warning_notice_issued ?? false,
        warning_notice_type: existingRecord.warning_notice_type || "",
        warning_notice_details: existingRecord.warning_notice_details || "",
        customer_warned: existingRecord.customer_warned ?? false,
        gas_valve_checked: existingRecord.gas_valve_checked ?? false,
        injectors_checked: existingRecord.injectors_checked ?? false,
        pilot_checked: existingRecord.pilot_checked ?? false,
        ignition_checked: existingRecord.ignition_checked ?? false,
        gas_pressure_checked: existingRecord.gas_pressure_checked ?? false,
      });
      const savedStage = existingRecord.modulation_readings ? "fully_modulating" : getTaggedLineValue(existingSafetyNotes, "Burner Stages") === "Two stage" ? "two" : "single";
      setBurnerStages(savedStage);
      if (existingRecord.modulation_readings) {
        try { setModulationReadings(JSON.parse(existingRecord.modulation_readings)); } catch { setModulationReadings(modulationPressures.map(() => ({ fan_speed: "", co2: "", o2: "", co: "", nox: "" }))); }
      }
    }
  }, [existingRecord, dataUpdatedAt, reset, job, recordAppliance]);

  useEffect(() => {
    if (existingRecord?.appliance_id) {
      if (draft.hasChanges.current) return;
      setSelectedApplianceId(existingRecord.appliance_id);
      return;
    }
    if (selectedApplianceId || appliances.length === 0) return;
    const availableAppliances = oil ? oilAppliances : appliances;
    const defaultAppliance = availableAppliances.find((appliance) => appliance.id === applianceIdFromUrl)
      || availableAppliances.find((appliance) => appliance.id === job?.appliance_id)
      || (availableAppliances.length === 1 ? availableAppliances[0] : undefined);
    if (defaultAppliance) setSelectedApplianceId(defaultAppliance.id);
  }, [appliances, applianceIdFromUrl, existingRecord, job?.appliance_id, selectedApplianceId, oil]);

  useEffect(() => {
    if (existingRecord || !selectedApplianceId) return;
    const selectedAppliance = appliances.find((appliance) => appliance.id === selectedApplianceId);
    if (selectedAppliance) prefillAppliance(selectedAppliance);
  }, [appliances, existingRecord, selectedApplianceId]);

  const draft = useServiceRecordDraft({
    storageKey: `service-record-draft:v1:${profile?.tenant_id || "platform"}:${user?.id}:${jobId}:${oil ? "oil" : "service"}:${recordApplianceId || job?.appliance_id || "job"}`,
    enabled: Boolean(user?.id && profile && job && !isLoadingJob && !isLoadingAppliances && !isLoadingExisting &&
      !jobError && !appliancesError && !recordError && !needsOilSelection && !needsOilAppliance && !invalidOilAppliance),
    form: { getValues, reset, watch },
    state: { burnerStages, modulationReadings, oilStep, selectedApplianceId },
    onRestore: (state) => {
      setBurnerStages(state.burnerStages);
      setModulationReadings(state.modulationReadings);
      setOilStep(state.oilStep);
      setSelectedApplianceId(state.selectedApplianceId);
    },
  });

  const clearDraft = () => {
    if (!draft.clear()) {
      toast({ title: "Draft cleanup failed", description: "The record was saved or deleted, but its local draft could not be removed. Do not restore the old draft.", variant: "destructive" });
    }
  };

  const onSubmit = async (data: ServiceRecordFormData) => {
    if (!user?.id) return;

    if (isOil) {
      const requiredTextFields: Array<[string, string, string]> = [
        ["service date", data.service_date, "Service Date is required"],
        ["appliance make", data.appliance_make, "Appliance Make is required"],
        ["appliance model", data.appliance_model, "Appliance Model is required"],
        ["appliance type", data.appliance_type, "Appliance Type is required"],
        ["appliance location", data.appliance_location_within_property, "Appliance Location is required"],
        ["burner make/model", data.burner_make_model, "Burner Make / Model is required"],
        ["appliance condition", data.appliance_condition, "Appliance Condition is required"],
        ["flue inspection", data.flue_inspection, "Flue Inspection is required"],
        ["CO2", data.combustion_co2, "CO2 is required"],
        ["CO", data.combustion_co, "CO is required"],
        ["O2", data.combustion_o2, "O2 is required"],
        ["flue temperature", data.combustion_temp, "Flue Temp is required"],
        ["smoke test", data.smoke_test, "Smoke Test Result is required"],
        ["work completed", data.work_completed, "Work Completed is required"],
      ];
      const missing = requiredTextFields.find(([, value]) => !value || !String(value).trim());
      if (missing) {
        toast({ title: "Missing required field", description: missing[2], variant: "destructive" });
        return;
      }

      if (burnerStages === "two") {
        const stageTwoFields: Array<[string, string]> = [
          ["Stage 2 CO2", data.stage_two_combustion_co2], ["Stage 2 CO", data.stage_two_combustion_co],
          ["Stage 2 O2", data.stage_two_combustion_o2], ["Stage 2 Flue Temp", data.stage_two_combustion_temp],
          ["Stage 2 Smoke Test", data.stage_two_smoke_test],
        ];
        const missingStageTwo = stageTwoFields.find(([, value]) => !String(value || "").trim());
        if (missingStageTwo) {
          toast({ title: "Missing Stage 2 reading", description: `${missingStageTwo[0]} is required for a two-stage burner.`, variant: "destructive" });
          return;
        }
      }

      const smokeFailed = String(data.smoke_test || "").toLowerCase().includes("fail");
      const coLooksHigh = String(data.combustion_co || "").toLowerCase().includes("high");
      if ((smokeFailed || coLooksHigh) && data.appliance_safe) {
        const safetyNotesPresent = [data.defects_details, data.advisories].some((v) => String(v || "").trim().length > 0);
        if (!safetyNotesPresent) {
          toast({
            title: "Safety notes required",
            description: "Please add Safety & Defects notes before marking the appliance safe.",
            variant: "destructive",
          });
          return;
        }
      }

      if (!data.appliance_safe) {
        const confirmed = window.confirm("This appliance has not been marked safe to use. Continue and record as unsafe / further action required?");
        if (!confirmed) return;
      }
    }

    const text = (value: string | null | undefined): string => (value || "").trim();
    const capLines: string[] = [];
    if (isOil && burnerStages !== "fully_modulating") capLines.push(`Burner Stages: ${burnerStages === "two" ? "Two stage" : "Single stage"}`);
    if (burnerStages === "two") {
      if (text(data.stage_two_combustion_co2)) capLines.push(`Stage 2 CO2: ${text(data.stage_two_combustion_co2)}`);
      if (text(data.stage_two_combustion_co)) capLines.push(`Stage 2 CO: ${text(data.stage_two_combustion_co)}`);
      if (text(data.stage_two_combustion_o2)) capLines.push(`Stage 2 O2: ${text(data.stage_two_combustion_o2)}`);
      if (text(data.stage_two_combustion_temp)) capLines.push(`Stage 2 Flue Temp: ${text(data.stage_two_combustion_temp)}`);
      if (text(data.stage_two_combustion_efficiency)) capLines.push(`Stage 2 Efficiency: ${text(data.stage_two_combustion_efficiency)}`);
      if (text(data.stage_two_smoke_test)) capLines.push(`Stage 2 Smoke Test: ${text(data.stage_two_smoke_test)}`);
      if (text(data.stage_two_smoke_number)) capLines.push(`Stage 2 Smoke Number: ${text(data.stage_two_smoke_number)}`);
    }
    if (text(data.capacitor_value)) capLines.push(`${CAP_VALUE_LABEL}: ${text(data.capacitor_value)}`);
    if (text(data.capacitor_actual_reading)) capLines.push(`${CAP_READING_LABEL}: ${text(data.capacitor_actual_reading)}`);
    if (text(data.appliance_make)) capLines.push(`${APPLIANCE_MAKE_LABEL}: ${text(data.appliance_make)}`);
    if (text(data.appliance_manufacturer_date)) capLines.push(`${APPLIANCE_MANUFACTURER_DATE_LABEL}: ${text(data.appliance_manufacturer_date)}`);
    if (text(data.appliance_model)) capLines.push(`${APPLIANCE_MODEL_LABEL}: ${text(data.appliance_model)}`);
    if (text(data.appliance_serial)) capLines.push(`${APPLIANCE_SERIAL_LABEL}: ${text(data.appliance_serial)}`);
    if (text(data.appliance_type)) capLines.push(`${APPLIANCE_TYPE_LABEL}: ${text(data.appliance_type)}`);
    if (text(data.appliance_output)) capLines.push(`${APPLIANCE_OUTPUT_LABEL}: ${text(data.appliance_output)}`);
    if (text(data.appliance_location_within_property)) capLines.push(`${APPLIANCE_LOCATION_LABEL}: ${text(data.appliance_location_within_property)}`);
    if (text(data.burner_make_model)) capLines.push(`${BURNER_MAKE_MODEL_LABEL}: ${text(data.burner_make_model)}`);
    if (text(data.fuel_supply_type_details)) capLines.push(`${FUEL_SUPPLY_TYPE_DETAILS_LABEL}: ${text(data.fuel_supply_type_details)}`);
    if (text(data.burner_oring)) capLines.push(`${BURNER_ORING_LABEL}: ${text(data.burner_oring)}`);
    if (data.heat_exchanger_cleaned_tb) capLines.push(`${HEAT_EXCHANGER_CLEANED_LABEL}: Yes`);
    if (text(data.heat_exchanger_turbulators)) capLines.push(`${HEAT_EXCHANGER_TURBULATORS_LABEL}: ${text(data.heat_exchanger_turbulators)}`);
    if (text(data.blast_nozzle_size)) capLines.push(`${BLAST_NOZZLE_SIZE_LABEL}: ${text(data.blast_nozzle_size)}`);
    if (data.blast_nozzle_replaced) capLines.push(`${BLAST_NOZZLE_REPLACED_LABEL}: Yes`);
    if (data.blast_electrode_settings_checked) capLines.push(`${BLAST_ELECTRODE_SETTINGS_CHECKED_LABEL}: Yes`);
    if (text(data.blast_electrode_settings_text)) capLines.push(`${BLAST_ELECTRODE_SETTINGS_TEXT_LABEL}: ${text(data.blast_electrode_settings_text)}`);
    if (data.blast_oring_replaced) capLines.push(`${BLAST_ORING_REPLACED_LABEL}: Yes`);
    if (text(data.electronics_controlbox)) capLines.push(`${ELECTRONICS_CONTROLBOX_LABEL}: ${text(data.electronics_controlbox)}`);
    if (text(data.capacitor_actual_reading)) capLines.push(`${CAP_READING_LABEL}: ${text(data.capacitor_actual_reading)}`);
    if (text(data.motor_text)) capLines.push(`${MOTOR_TEXT_LABEL}: ${text(data.motor_text)}`);
    if (text(data.solenoid_notes)) capLines.push(`${SOLENOID_NOTES_LABEL}: ${text(data.solenoid_notes)}`);
    if (text(data.control_panel_notes)) capLines.push(`${CONTROL_PANEL_NOTES_LABEL}: ${text(data.control_panel_notes)}`);
    if (text(data.prv_notes)) capLines.push(`${PRV_NOTES_LABEL}: ${text(data.prv_notes)}`);
    if (text(data.expansion_vessel_notes)) capLines.push(`${EXPANSION_VESSEL_NOTES_LABEL}: ${text(data.expansion_vessel_notes)}`);
    if (text(data.oil_hoses_notes)) capLines.push(`${OIL_HOSES_NOTES_LABEL}: ${text(data.oil_hoses_notes)}`);
    if (text(data.combustion_chamber_baffles)) capLines.push(`${COMBUSTION_CHAMBER_BAFFLES_LABEL}: ${text(data.combustion_chamber_baffles)}`);
    if (text(data.rope_seal_gasket_comments)) capLines.push(`${ROPE_SEAL_GASKET_COMMENTS_LABEL}: ${text(data.rope_seal_gasket_comments)}`);
    if (data.condensate_cleaned_tb) capLines.push(`${CONDENSATE_CLEANED_LABEL}: Yes`);
    if (text(data.condensate_condition)) capLines.push(`${CONDENSATE_CONDITION_LABEL}: ${text(data.condensate_condition)}`);
    if (text(data.oil_pump_pressure)) capLines.push(`${OIL_PUMP_PRESSURE_LABEL}: ${text(data.oil_pump_pressure)}`);
    if (text(data.electrodes_condition)) capLines.push(`${ELECTRODES_CONDITION_LABEL}: ${text(data.electrodes_condition)}`);
    if (text(data.electrode_settings)) capLines.push(`${ELECTRODE_SETTINGS_LABEL}: ${text(data.electrode_settings)}`);
    if (text(data.air_setting)) capLines.push(`${AIR_SETTING_LABEL}: ${text(data.air_setting)}`);
    if (text(data.blast_tube_condition)) capLines.push(`${BLAST_TUBE_CONDITION_LABEL}: ${text(data.blast_tube_condition)}`);
    if (text(data.overall_condition_remarks)) capLines.push(`${OVERALL_CONDITION_REMARKS_LABEL}: ${text(data.overall_condition_remarks)}`);
    const baseSafetyNotes = stripTaggedSafetyLines(data.safety_devices_notes || "");
    const mergedSafetyNotes = [baseSafetyNotes, ...capLines].filter(Boolean).join("\n");

    const payload: ApplianceServiceRecordBody = {
      job_id: jobId!,
      appliance_id: selectedApplianceId || undefined,
      technician_id: user.id,
      modulation_readings: isOil && burnerStages === "fully_modulating" ? JSON.stringify(modulationReadings) : undefined,
      arrival_time: data.service_date || undefined,
      visual_inspection: data.visual_inspection || undefined,
      appliance_condition: data.appliance_condition || undefined,
      flue_inspection: data.flue_inspection || undefined,
      combustion_co2: data.combustion_co2 || undefined,
      combustion_co: data.combustion_co || undefined,
      combustion_o2: data.combustion_o2 || undefined,
      combustion_temp: data.combustion_temp || undefined,
      combustion_efficiency: data.combustion_efficiency || undefined,
      burner_cleaned: data.burner_cleaned,
      heat_exchanger_cleaned: data.heat_exchanger_cleaned,
      appliance_make: data.appliance_make || undefined,
      appliance_manufacturer_date: data.appliance_manufacturer_date || undefined,
      appliance_model: data.appliance_model || undefined,
      appliance_serial: data.appliance_serial || undefined,
      appliance_type: data.appliance_type || undefined,
      appliance_output: data.appliance_output || undefined,
      appliance_location_within_property: data.appliance_location_within_property || undefined,
      burner_make_model: data.burner_make_model || undefined,
      fuel_supply_type_details: data.fuel_supply_type_details || undefined,
      burner_oring: data.burner_oring || undefined,
      heat_exchanger_cleaned_tb: data.heat_exchanger_cleaned_tb,
      heat_exchanger_turbulators: data.heat_exchanger_turbulators || undefined,
      blast_nozzle_size: data.blast_nozzle_size || undefined,
      blast_nozzle_replaced: data.blast_nozzle_replaced,
      blast_electrode_settings_checked: data.blast_electrode_settings_checked,
      blast_electrode_settings_text: data.blast_electrode_settings_text || undefined,
      blast_oring_replaced: data.blast_oring_replaced,
      electronics_controlbox: data.electronics_controlbox || undefined,
      capacitor_value: data.capacitor_value || undefined,
      capacitor_actual_reading: data.capacitor_actual_reading || undefined,
      motor_text: data.motor_text || undefined,
      solenoid_notes: data.solenoid_notes || undefined,
      control_panel_notes: data.control_panel_notes || undefined,
      prv_notes: data.prv_notes || undefined,
      oil_hoses_notes: data.oil_hoses_notes || undefined,
      combustion_chamber_baffles: data.combustion_chamber_baffles || undefined,
      rope_seal_gasket_comments: data.rope_seal_gasket_comments || undefined,
      condensate_cleaned_tb: data.condensate_cleaned_tb,
      condensate_condition: data.condensate_condition || undefined,
      seals_gaskets_checked: data.seals_gaskets_checked,
      seals_gaskets_replaced: data.seals_gaskets_replaced,
      controls_checked: data.controls_checked,
      thermostat_checked: data.thermostat_checked,
      safety_devices_checked: data.safety_devices_checked,
      safety_devices_notes: mergedSafetyNotes || undefined,
      leaks_found: data.leaks_found,
      leaks_details: data.leaks_details || undefined,
      defects_found: data.defects_found,
      defects_details: data.defects_details || undefined,
      advisories: data.advisories || undefined,
      parts_required: data.parts_required || undefined,
      work_completed: data.work_completed || undefined,
      appliance_safe: data.appliance_safe,
      follow_up_required: data.follow_up_required,
      follow_up_notes: data.follow_up_notes || undefined,
      next_service_due: data.next_service_due || undefined,
      additional_notes: data.additional_notes || undefined,
      ...(isOil ? {
        smoke_test: data.smoke_test || undefined,
        smoke_number: data.smoke_number || undefined,
        nozzle_checked: data.nozzle_checked,
        nozzle_replaced: data.nozzle_replaced,
        nozzle_size_fitted: data.nozzle_size_fitted || undefined,
        oil_pressure: data.oil_pressure || undefined,
        electrodes_checked: data.electrodes_checked,
        electrodes_replaced: data.electrodes_replaced,
        filter_checked: data.filter_checked,
        filter_cleaned: data.filter_cleaned,
        filter_replaced: data.filter_replaced,
        oil_line_checked: data.oil_line_checked,
        fire_valve_checked: data.fire_valve_checked,
        oil_pump_pressure: data.oil_pump_pressure || data.oil_pressure || undefined,
        solenoid_checked: data.solenoid_checked,
        electrodes_condition: data.electrodes_condition || undefined,
        electrode_settings: data.electrode_settings || undefined,
        air_setting: data.air_setting || undefined,
        blast_tube_condition: data.blast_tube_condition || undefined,
        overall_condition_remarks: data.overall_condition_remarks || undefined,
      } : {}),
      ...(isGas ? {
        gas_tightness_pass: data.gas_tightness_pass,
        gas_standing_pressure: data.gas_standing_pressure || undefined,
        gas_working_pressure: data.gas_working_pressure || undefined,
        gas_operating_pressure: data.gas_operating_pressure || undefined,
        gas_burner_pressure: data.gas_burner_pressure || undefined,
        gas_heat_input: data.gas_heat_input || undefined,
        co_co2_ratio: data.co_co2_ratio || undefined,
        flue_spillage_test: data.flue_spillage_test || undefined,
        ventilation_adequate: data.ventilation_adequate,
        gas_meter_type: data.gas_meter_type || undefined,
        gas_safe_engineer_id: data.gas_safe_engineer_id || undefined,
        cp12_certificate_number: data.cp12_certificate_number || undefined,
        landlord_certificate: data.landlord_certificate,
        appliance_classification: data.appliance_classification || undefined,
        warning_notice_issued: data.warning_notice_issued,
        warning_notice_type: data.warning_notice_type || undefined,
        warning_notice_details: data.warning_notice_details || undefined,
        customer_warned: data.customer_warned,
        gas_valve_checked: data.gas_valve_checked,
        injectors_checked: data.injectors_checked,
        pilot_checked: data.pilot_checked,
        ignition_checked: data.ignition_checked,
        gas_pressure_checked: data.gas_pressure_checked,
      } : {}),
    };

    try {
      if (existingRecord) {
        const { job_id: _jid, technician_id: _tid, ...updatePayload } = payload;
        await updateMutation.mutateAsync({ id: existingRecord.id, data: updatePayload });
        clearDraft();
        await queryClient.invalidateQueries({ queryKey: recordQueryKey });
        toast({ title: "Updated", description: "Service record updated successfully" });
      } else {
        await createMutation.mutateAsync({ data: payload });
        clearDraft();
        await queryClient.invalidateQueries({ queryKey: recordQueryKey });
        toast({ title: "Success", description: "Service record created successfully" });
      }
      setLocation(`/jobs/${jobId}`);
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : "Unknown error";
      toast({ title: "Error", description: message, variant: "destructive" });
    }
  };

  const handleExportPdf = async () => {
    try {
      const res = await fetch(`${import.meta.env.BASE_URL}api/jobs/${jobId}/forms/service_record/${existingRecord!.id}/pdf`);
      if (!res.ok) throw new Error("Failed to generate PDF");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${isGas ? "cp12" : "service-record"}-${jobId?.slice(0, 8)}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch { toast({ title: "Error", description: "Failed to export PDF", variant: "destructive" }); }
  };

  if (oil && (isLoadingJob || (job?.property_id && isLoadingAppliances))) return <div className="p-8">Loading form...</div>;
  if (oil && (jobError || !job)) return <div role="alert" className="p-8">Unable to load the job. Please return to the job and try again.</div>;
  if (oil && appliancesError) return <div role="alert" className="p-8">Unable to load appliances. Please return to the job and try again.</div>;
  if (invalidOilAppliance) return <div role="alert" className="p-8">This appliance is not an oil appliance at this property. <Link href={`/jobs/${jobId}`} className="text-primary">Back to Job</Link></div>;
  if (needsOilSelection || needsOilAppliance) return (
    <div className="max-w-4xl mx-auto space-y-4 p-6">
      <Link href={`/jobs/${jobId}`} className="text-primary">Back to Job</Link>
      <h1 className="text-2xl font-bold">Oil Service Record</h1>
      {needsOilSelection ? (
        <div className="space-y-2">
          <Label htmlFor="oil-appliance">Select the appliance to service</Label>
          <select id="oil-appliance" className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-background" defaultValue="" onChange={(event) => {
            if (event.target.value) setLocation(`/jobs/${jobId}/oil-service-record?appliance_id=${event.target.value}`);
          }}>
            <option value="">Select appliance...</option>
            {oilAppliances.map((appliance) => <option key={appliance.id} value={appliance.id}>{[appliance.manufacturer, appliance.model, appliance.serial_number].filter(Boolean).join(" - ") || "Unnamed appliance"}</option>)}
          </select>
        </div>
      ) : <p>No oil appliance is linked to this job's property. Add one before recording an oil service.</p>}
    </div>
  );
  if (isLoadingExisting) return <div className="p-8">Loading form...</div>;
  if (recordError) return <div role="alert" className="p-8">Unable to load the service record. Please return to the job and try again.</div>;
  if (oil && existingRecord?.appliance_id && !oilAppliances.some((appliance) => appliance.id === existingRecord.appliance_id)) {
    return <div role="alert" className="p-8">This service record belongs to a different appliance. <Link href={`/jobs/${jobId}`} className="text-primary">Back to Job</Link></div>;
  }

  const fuelLabel = isGas ? (fuelType === "lpg" ? "LPG" : "Gas") : "Oil";

  return (
    <div className="max-w-4xl mx-auto space-y-6 pb-20 animate-in fade-in">
      <p role={draft.status === "error" ? "alert" : "status"} className="text-sm text-muted-foreground">
        {!draft.enabled
          ? "Draft saving is unavailable until your account and record are loaded. Keep this page open."
          : draft.status === "error"
            ? "Unable to save or restore your local draft. Keep this page open and save the service record before leaving."
            : draft.status === "restored"
              ? "Your unfinished service record has been restored. Drafts are stored on this device only."
              : draft.status === "saved"
                ? "Draft saved on this device. You can return later to continue."
                : "Changes are saved as a draft on this device. Use Save to finish the service record."}
      </p>
      <Link href={`/jobs/${jobId}`} className="inline-flex items-center text-sm text-muted-foreground hover:text-primary transition-colors">
        <ArrowLeft className="w-4 h-4 mr-1" /> Back to Job
      </Link>

      <div className="flex justify-between items-center">
        <div>
          <h1 className="text-3xl font-display font-bold">
            {isGas ? "Gas Safety Record (CP12)" : "Oil Service Record"}
          </h1>
          <div className="flex items-center gap-2 mt-1">
            <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold ${isGas ? "bg-blue-100 text-blue-800" : "bg-amber-100 text-amber-800"}`}>
              <Flame className="w-3 h-3" /> {fuelLabel} Appliance
            </span>
            <p className="text-muted-foreground">Complete all mandatory inspection sections.</p>
          </div>
        </div>
        {existingRecord && (
          <Button variant="outline" onClick={handleExportPdf}>
            <FileDown className="w-4 h-4 mr-2" /> Export {isGas ? "CP12" : "PDF"}
          </Button>
        )}
      </div>

      <form onSubmit={handleSubmit(onSubmit)} className="space-y-8">
        {isGas && (
          <Card className="p-6 shadow-sm border-blue-200 bg-blue-50/30">
            <h2 className="font-bold text-lg mb-4 text-blue-700 flex items-center gap-2"><Shield className="w-5 h-5"/> CP12 / Gas Safe Details</h2>
            <div className="grid md:grid-cols-3 gap-4">
              <div className="space-y-2">
                <Label>Gas Safe Engineer ID</Label>
                <Input {...register("gas_safe_engineer_id")} placeholder="e.g. 123456" />
              </div>
              <div className="space-y-2">
                <Label>CP12 Certificate Number</Label>
                <Input {...register("cp12_certificate_number")} placeholder="Certificate ref..." />
              </div>
              <div className="space-y-2 flex items-end">
                <label className="flex items-center gap-2 p-3 border rounded-xl bg-white hover:bg-blue-50 cursor-pointer transition-colors text-sm w-full">
                  <input type="checkbox" {...register("landlord_certificate")} className="w-4 h-4 accent-blue-600 rounded" />
                  <span className="font-medium">Landlord Certificate</span>
                </label>
              </div>
            </div>
          </Card>
        )}

        {isOil && (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {["Appliance", "Inspection", "Burner", "Outcome"].map((label, index) => {
              const step = index + 1;
              return (
                <button
                  key={label}
                  type="button"
                  onClick={() => { draft.markChanged(); setOilStep(step); }}
                  className={`h-10 border text-sm font-semibold transition-colors ${oilStep === step ? "border-amber-500 bg-amber-100 text-amber-900" : "border-border bg-background text-muted-foreground hover:bg-muted"}`}
                >
                  {step}. {label}
                </button>
              );
            })}
          </div>
        )}

        {(!isOil || oilStep === 1) && <Card className="p-6 shadow-sm border-border/50">
          <h2 className="font-bold text-lg mb-4 text-primary flex items-center gap-2"><Calendar className="w-5 h-5"/> Service Date</h2>
          <div className="max-w-xs">
            <div className="space-y-2">
              <Label>Date</Label>
              <div className="flex items-center gap-2">
                <Input type="date" {...register("service_date")} />
                <Button
                  type="button"
                  variant="outline"
                  className="shrink-0"
                  onClick={() => setValue("service_date", format(new Date(), "yyyy-MM-dd"))}
                >
                  Today
                </Button>
              </div>
            </div>
          </div>
        </Card>}

        {isOil && oilStep === 1 && (
          <Card className="p-6 shadow-sm border-amber-200 bg-amber-50/30">
            <h2 className="font-bold text-lg mb-4 text-amber-700 flex items-center gap-2"><Wrench className="w-5 h-5"/> Appliance Identification</h2>
            {appliances.length > 0 && (
              <div className="mb-4 max-w-xl space-y-2">
                <Label>Appliance At This Property</Label>
                <select
                  className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-background"
                  value={selectedApplianceId}
                  onChange={(event) => {
                    const nextApplianceId = event.target.value;
                    draft.markChanged();
                    setSelectedApplianceId(nextApplianceId);
                    if (nextApplianceId) setLocation(`/jobs/${jobId}/oil-service-record?appliance_id=${nextApplianceId}`);
                  }}
                >
                  <option value="" disabled>Select appliance...</option>
                  {(oil ? oilAppliances : appliances).map((appliance) => (
                    <option key={appliance.id} value={appliance.id}>
                      {[appliance.manufacturer, appliance.model].filter(Boolean).join(" ") || "Unnamed appliance"}
                      {appliance.serial_number ? ` - ${appliance.serial_number}` : ""}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="grid md:grid-cols-3 gap-4">
              <div className="space-y-2">
                <Label>Appliance Make</Label>
                <Input
                  {...register("appliance_make")}
                  placeholder={recordAppliance?.manufacturer || "Enter appliance make (e.g. Worcester Bosch)"}
                />
              </div>
              <div className="space-y-2">
                <Label>Appliance Manufacturer Date</Label>
                <Input
                  type="date"
                  {...register("appliance_manufacturer_date")}
                />
              </div>
              <div className="space-y-2">
                <Label>Appliance Model</Label>
                <Input
                  {...register("appliance_model")}
                  placeholder={recordAppliance?.model || "Enter appliance model (e.g. Greenstar 30i)"}
                />
              </div>
              <div className="space-y-2">
                <Label>Appliance Serial</Label>
                <Input
                  {...register("appliance_serial")}
                  placeholder={recordAppliance?.serial_number || "Enter serial number from data plate"}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="service-appliance-type">Appliance Type</Label>
                <select
                  id="service-appliance-type"
                  className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-background"
                  {...register("appliance_type")}
                  defaultValue={existingRecord?.appliance_type || recordAppliance?.boiler_type || ""}
                >
                  <option value="">Select appliance type...</option>
                  {APPLIANCE_TYPE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                  {customApplianceType && <option value={customApplianceType}>{customApplianceType}</option>}
                </select>
              </div>
              <div className="space-y-2">
                <Label>Appliance Output</Label>
                <Input
                  {...register("appliance_output")}
                  placeholder="e.g. 26 kW"
                />
              </div>
              <div className="space-y-2">
                <Label>Nozzle Size</Label>
                <Input
                  {...register("nozzle_size_fitted")}
                  placeholder={recordAppliance?.nozzle_size || "Enter nozzle size"}
                />
              </div>
              <div className="space-y-2">
                <Label>Pump Pressure</Label>
                <Input
                  {...register("oil_pressure")}
                  placeholder={recordAppliance?.pump_pressure || "Enter pump pressure"}
                />
              </div>

              <div className="space-y-2 md:col-span-2">
                <Label>Appliance Location</Label>
                <Input
                  {...register("appliance_location_within_property")}
                  placeholder={job?.property?.boiler_location || "Enter location within property (e.g. Kitchen)"}
                />
              </div>
              <div className="space-y-2 md:col-span-2">
                <Label>Burner Make / Model</Label>
                <Input
                  {...register("burner_make_model")}
                  placeholder={[recordAppliance?.burner_make, recordAppliance?.burner_model].filter(Boolean).join(" / ") || "Enter burner make/model (e.g. Riello RDB)"}
                />
              </div>
            </div>
          </Card>
        )}

        {(!isOil || oilStep === 2) && <Card className="p-6 shadow-sm border-border/50">
          <h2 className="font-bold text-lg mb-4 text-primary flex items-center gap-2"><CheckCircle2 className="w-5 h-5"/> Visual Inspection</h2>
          <div className="grid md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Appliance Condition</Label>
              <Input {...register("appliance_condition")} placeholder="e.g. Good, Satisfactory..." />
            </div>
            <div className="space-y-2">
              <Label>Flue Inspection</Label>
              <Input {...register("flue_inspection")} placeholder="Visual check results..." />
            </div>
            <div className="space-y-2 md:col-span-2">
              <Label>General Visual Inspection Notes</Label>
              <textarea className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-background min-h-[80px]" {...register("visual_inspection")} />
            </div>
          </div>
        </Card>}

        {isGas && (
          <Card className="p-6 shadow-sm border-blue-200 bg-blue-50/30">
            <h2 className="font-bold text-lg mb-4 text-blue-700 flex items-center gap-2"><Gauge className="w-5 h-5"/> Gas Tightness Test</h2>
            <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="space-y-2">
                <Label>Standing Pressure (mbar)</Label>
                <Input {...register("gas_standing_pressure")} placeholder="e.g. 21" />
              </div>
              <div className="space-y-2">
                <Label>Working Pressure (mbar)</Label>
                <Input {...register("gas_working_pressure")} placeholder="e.g. 19.5" />
              </div>
              <div className="space-y-2">
                <Label>Gas Meter Type</Label>
                <Input {...register("gas_meter_type")} placeholder="e.g. U6, E6" />
              </div>
              <div className="space-y-2 flex items-end">
                <label className="flex items-center gap-2 p-3 border rounded-xl bg-white hover:bg-emerald-50 cursor-pointer transition-colors text-sm w-full">
                  <input type="checkbox" {...register("gas_tightness_pass")} className="w-5 h-5 accent-emerald-600 rounded" />
                  <span className="font-medium">Tightness Test Pass</span>
                </label>
              </div>
            </div>
          </Card>
        )}

        {isGas && (
          <Card className="p-6 shadow-sm border-blue-200 bg-blue-50/30">
            <h2 className="font-bold text-lg mb-4 text-blue-700 flex items-center gap-2"><Gauge className="w-5 h-5"/> Gas Pressure Readings</h2>
            <div className="grid md:grid-cols-3 gap-4">
              <div className="space-y-2">
                <Label>Operating Pressure (mbar)</Label>
                <Input {...register("gas_operating_pressure")} placeholder="e.g. 12.5" />
              </div>
              <div className="space-y-2">
                <Label>Burner Pressure (mbar)</Label>
                <Input {...register("gas_burner_pressure")} placeholder="e.g. 36" />
              </div>
              <div className="space-y-2">
                <Label>Heat Input (kW)</Label>
                <Input {...register("gas_heat_input")} placeholder="e.g. 24" />
              </div>
            </div>
          </Card>
        )}

        {(!isOil || oilStep === 3) && <Card className="p-6 shadow-sm border-border/50">
          <h2 className="font-bold text-lg mb-4 text-primary flex items-center gap-2"><CheckCircle2 className="w-5 h-5"/> Combustion Readings</h2>
          {isOil && (
            <div className="mb-5 max-w-xs space-y-2">
              <Label>Burner Configuration</Label>
              <select
                className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-background"
                value={burnerStages}
                onChange={(event) => { draft.markChanged(); setBurnerStages(event.target.value as "single" | "two" | "fully_modulating"); }}
              >
                <option value="single">Single stage burner</option>
                <option value="two">Two-stage burner</option>
                <option value="fully_modulating">Fully modulating burner (Sapphire)</option>
              </select>
            </div>
          )}
          {isOil && burnerStages === "fully_modulating" ? (
            <div className="overflow-x-auto border-t pt-4">
              <h3 className="mb-3 text-sm font-semibold text-muted-foreground">Sapphire modulation readings</h3>
              <table className="w-full min-w-[760px] text-sm border-collapse">
                <thead><tr className="bg-muted/50"><th className="border p-2 text-left">Pump Pressure (bar)</th><th className="border p-2">Fan Speed (%)</th><th className="border p-2">CO2 (%)</th><th className="border p-2">O2 (%)</th><th className="border p-2">CO (ppm)</th><th className="border p-2">NOx (%)</th></tr></thead>
                <tbody>{modulationPressures.map((pressure, index) => (
                  <tr key={pressure}><td className="border p-2 font-medium">{pressure}</td>
                    {(["fan_speed", "co2", "o2", "co", "nox"] as const).map((field) => (
                      <td className="border p-1" key={field}><Input value={modulationReadings[index]?.[field] || ""} onChange={(event) => { draft.markChanged(); setModulationReadings((current) => current.map((row, rowIndex) => rowIndex === index ? { ...row, [field]: event.target.value } : row)); }} /></td>
                    ))}
                  </tr>
                ))}</tbody>
              </table>
              <p className="mt-2 text-xs text-muted-foreground">CO2, O2, CO and NOx readings may be recorded as “Visual only” where applicable.</p>
            </div>
          ) : (
          <>
          {isOil && <p className="mb-3 text-sm font-medium text-muted-foreground">{burnerStages === "two" ? "Stage 1 readings" : "Burner readings"}</p>}
          <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
            <div className="space-y-2">
              <Label>CO2 (%)</Label>
              <Input {...register("combustion_co2")} />
            </div>
            <div className="space-y-2">
              <Label>CO (ppm)</Label>
              <Input {...register("combustion_co")} />
            </div>
            <div className="space-y-2">
              <Label>O2 (%)</Label>
              <Input {...register("combustion_o2")} />
            </div>
            <div className="space-y-2">
              <Label>Flue Temp</Label>
              <Input {...register("combustion_temp")} />
            </div>
            <div className="space-y-2">
              <Label>Efficiency (%)</Label>
              <Input {...register("combustion_efficiency")} />
            </div>
          </div>
          {isGas && (
            <div className="grid md:grid-cols-3 gap-4 mt-4">
              <div className="space-y-2">
                <Label>CO/CO2 Ratio</Label>
                <Input {...register("co_co2_ratio")} placeholder="e.g. 0.004" />
              </div>
              <div className="space-y-2">
                <Label>Flue Spillage Test</Label>
                <Input {...register("flue_spillage_test")} placeholder="Pass / Fail / N/A" />
              </div>
              <div className="space-y-2 flex items-end">
                <label className="flex items-center gap-2 p-3 border rounded-xl hover:bg-emerald-50 cursor-pointer transition-colors text-sm w-full">
                  <input type="checkbox" {...register("ventilation_adequate")} className="w-4 h-4 accent-emerald-600 rounded" />
                  <span className="font-medium">Ventilation Adequate</span>
                </label>
              </div>
            </div>
          )}
          {isOil && (
            <div className="grid md:grid-cols-2 gap-4 mt-4">
              <div className="space-y-2">
                <Label>Smoke Test Result</Label>
                <Input {...register("smoke_test")} placeholder="Pass / Fail / Details" />
              </div>
              <div className="space-y-2">
                <Label>Smoke Number</Label>
                <Input {...register("smoke_number")} />
              </div>
            </div>
          )}
          {isOil && burnerStages === "two" && (
            <div className="mt-6 border-t border-border pt-5">
              <p className="mb-3 text-sm font-medium text-muted-foreground">Stage 2 readings</p>
              <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
                <div className="space-y-2"><Label>CO2 (%)</Label><Input {...register("stage_two_combustion_co2")} /></div>
                <div className="space-y-2"><Label>CO (ppm)</Label><Input {...register("stage_two_combustion_co")} /></div>
                <div className="space-y-2"><Label>O2 (%)</Label><Input {...register("stage_two_combustion_o2")} /></div>
                <div className="space-y-2"><Label>Flue Temp</Label><Input {...register("stage_two_combustion_temp")} /></div>
                <div className="space-y-2"><Label>Efficiency (%)</Label><Input {...register("stage_two_combustion_efficiency")} /></div>
              </div>
              <div className="mt-4 grid md:grid-cols-2 gap-4">
                <div className="space-y-2"><Label>Smoke Test Result</Label><Input {...register("stage_two_smoke_test")} placeholder="Pass / Fail / Details" /></div>
                <div className="space-y-2"><Label>Smoke Number</Label><Input {...register("stage_two_smoke_number")} /></div>
              </div>
            </div>
          )}
          </>
          )}
        </Card>}

        {(!isOil || oilStep === 3) && <Card className="p-6 shadow-sm border-border/50">
          <h2 className="font-bold text-lg mb-4 text-primary flex items-center gap-2"><Wrench className="w-5 h-5"/> Checks & Cleaning</h2>
          {isGas && (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {([
                ["gas_valve_checked", "Gas Valve Checked"],
                ["injectors_checked", "Injectors Checked"],
                ["pilot_checked", "Pilot Checked"],
                ["ignition_checked", "Ignition Checked"],
                ["gas_pressure_checked", "Gas Pressure Checked"],
              ] as [string, string][]).map(([name, label]) => (
                <label key={name} className="flex items-center gap-2 p-3 border rounded-xl hover:bg-slate-50 cursor-pointer transition-colors text-sm">
                  <input type="checkbox" {...register(name as keyof ServiceRecordFormData)} className="w-4 h-4 accent-primary rounded" />
                  <span className="font-medium">{label}</span>
                </label>
              ))}
            </div>
          )}
          <div className="grid md:grid-cols-2 gap-4 mt-4">
            {isOil && (
              <div className="md:col-span-2 space-y-3 p-3 border rounded-xl bg-slate-50/60">
                <div className="grid grid-cols-1 md:grid-cols-[220px_1fr] items-center gap-2">
                  <Label className="font-semibold">Heat Exchanger</Label>
                  <Input {...register("heat_exchanger_turbulators")} placeholder="Notes" />
                </div>
                <div className="grid grid-cols-1 md:grid-cols-[220px_1fr] items-center gap-2">
                  <Label className="font-semibold">Combustion Chamber</Label>
                  <Input {...register("combustion_chamber_baffles")} placeholder="Notes" />
                </div>
                <div className="grid grid-cols-1 md:grid-cols-[220px_1fr] items-center gap-2">
                  <Label className="font-semibold">Electrodes</Label>
                  <Input {...register("electrodes_condition")} placeholder="Condition" />
                </div>
                <div className="grid grid-cols-1 md:grid-cols-[220px_1fr] items-center gap-2">
                  <Label className="font-semibold">O-Ring</Label>
                  <Input {...register("burner_oring")} placeholder="Notes" />
                </div>
                <div className="grid grid-cols-1 md:grid-cols-[220px_1fr] items-center gap-2">
                  <Label className="font-semibold">Condensate</Label>
                  <Input {...register("condensate_condition")} placeholder="Condition" />
                </div>
                <div className="grid grid-cols-1 md:grid-cols-[220px_1fr] items-center gap-2">
                  <Label className="font-semibold">Oil Pump</Label>
                  <Input {...register("oil_pump_pressure")} placeholder="Pressure / notes" />
                </div>
                <div className="grid grid-cols-1 md:grid-cols-[220px_1fr] items-center gap-2">
                  <Label className="font-semibold">Air Setting</Label>
                  <Input {...register("air_setting")} placeholder="Air setting" />
                </div>
                <div className="grid grid-cols-1 md:grid-cols-[220px_1fr] items-center gap-2">
                  <Label className="font-semibold">Solednoid</Label>
                  <Input {...register("solenoid_notes")} placeholder="Notes" />
                </div>
                <div className="grid grid-cols-1 md:grid-cols-[220px_1fr] items-center gap-2">
                  <Label className="font-semibold">Control Box</Label>
                  <Input {...register("electronics_controlbox")} placeholder="Notes" />
                </div>
                <div className="grid grid-cols-1 md:grid-cols-[220px_1fr] items-center gap-2">
                  <Label className="font-semibold">Control Panel</Label>
                  <Input {...register("control_panel_notes")} placeholder="Notes" />
                </div>
                <div className="grid grid-cols-1 md:grid-cols-[220px_1fr] items-center gap-2">
                  <Label className="font-semibold">Motor</Label>
                  <Input {...register("motor_text")} placeholder="Notes" />
                </div>
                <div className="grid grid-cols-1 md:grid-cols-[220px_1fr] items-center gap-2">
                  <Label className="font-semibold">PRV</Label>
                  <Input {...register("prv_notes")} placeholder="Notes" />
                </div>
                <div className="grid grid-cols-1 md:grid-cols-[220px_1fr] items-center gap-2">
                  <Label htmlFor="expansion-vessel-notes" className="font-semibold">Expansion Vessel</Label>
                  <Input id="expansion-vessel-notes" {...register("expansion_vessel_notes")} placeholder="Pressure / notes" />
                </div>
                <div className="grid grid-cols-1 md:grid-cols-[220px_1fr] items-center gap-2">
                  <Label className="font-semibold">Oil Hose/s</Label>
                  <Input {...register("oil_hoses_notes")} placeholder="Notes" />
                </div>
              </div>
            )}
          </div>
        </Card>}

        {isGas && (
          <Card className={`p-6 shadow-sm ${isImmediatelyDangerous ? "border-red-300 bg-red-50/50" : isAtRisk ? "border-amber-300 bg-amber-50/50" : "border-border/50"}`}>
            <h2 className="font-bold text-lg mb-4 text-primary flex items-center gap-2"><AlertTriangle className="w-5 h-5"/> Appliance Classification</h2>
            <div className="grid md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Classification</Label>
                <select {...register("appliance_classification")} className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-background">
                  <option value="">Select classification...</option>
                  <option value="safe">Safe</option>
                  <option value="not_to_current_standards">Not to Current Standards (NCS)</option>
                  <option value="at_risk">At Risk (AR)</option>
                  <option value="immediately_dangerous">Immediately Dangerous (ID)</option>
                </select>
              </div>
              {showWarningNotice && (
                <>
                  <div className="space-y-2">
                    <Label className="text-red-700 font-semibold">Warning Notice Type</Label>
                    <select {...register("warning_notice_type")} className="w-full border border-red-300 rounded-lg px-3 py-2 text-sm bg-white">
                      <option value="">Select type...</option>
                      <option value="at_risk">At Risk (AR)</option>
                      <option value="immediately_dangerous">Immediately Dangerous (ID)</option>
                    </select>
                  </div>
                  <div className="space-y-2 md:col-span-2">
                    <Label className="text-red-700 font-semibold">Warning Notice Details</Label>
                    <textarea className="w-full border border-red-300 rounded-lg px-3 py-2 text-sm bg-white min-h-[80px]" {...register("warning_notice_details")} placeholder="Describe the danger/risk and advice given..." />
                  </div>
                  <label className="flex items-center gap-3 p-3 border border-red-300 rounded-xl bg-white hover:bg-red-50 cursor-pointer transition-colors">
                    <input type="checkbox" {...register("warning_notice_issued")} className="w-5 h-5 accent-red-600 rounded" />
                    <span className="font-medium text-red-700">Warning Notice Issued</span>
                  </label>
                  <label className="flex items-center gap-3 p-3 border border-red-300 rounded-xl bg-white hover:bg-red-50 cursor-pointer transition-colors">
                    <input type="checkbox" {...register("customer_warned")} className="w-5 h-5 accent-red-600 rounded" />
                    <span className="font-medium text-red-700">Customer Warned &amp; Acknowledged</span>
                  </label>
                </>
              )}
            </div>
          </Card>
        )}

        {(!isOil || oilStep === 4) && <Card className="p-6 shadow-sm border-border/50">
          <h2 className="font-bold text-lg mb-4 text-primary flex items-center gap-2"><Shield className="w-5 h-5"/> Safety & Defects</h2>
          <div className="space-y-4">
            <label className="flex items-center gap-3 p-3 border rounded-xl hover:bg-emerald-50 cursor-pointer">
              <input type="checkbox" {...register("appliance_safe")} className="w-5 h-5 accent-emerald-600 rounded" />
              <span className="font-medium">Appliance Safe to Use</span>
            </label>
            <div className="space-y-2">
              <Label>Defects</Label>
              <textarea className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-background min-h-[60px]" {...register("defects_details")} placeholder="List any defects..." />
            </div>
            <div className="space-y-2">
              <Label>Advisories</Label>
              <textarea className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-background min-h-[60px]" {...register("advisories")} placeholder="Customer advisories..." />
            </div>
          </div>
        </Card>}

        {(!isOil || oilStep === 4) && <Card className="p-6 shadow-sm border-border/50">
          <h2 className="font-bold text-lg mb-4 text-primary flex items-center gap-2"><AlertTriangle className="w-5 h-5"/> Work Summary & Follow-up</h2>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Work Completed</Label>
              <p className="text-xs text-muted-foreground">Only what you enter here will appear on the appliance's service history.</p>
              <textarea className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-background min-h-[80px]" {...register("work_completed")} placeholder="Summary of service work..." />
            </div>
          </div>
        </Card>}

        {isOil && (
          <div className="flex items-center justify-between border-t border-border pt-4">
            <Button type="button" variant="outline" onClick={() => { draft.markChanged(); setOilStep((step) => Math.max(1, step - 1)); }} disabled={oilStep === 1}>Back</Button>
            {oilStep < 4 && <Button type="button" onClick={() => { draft.markChanged(); setOilStep((step) => Math.min(4, step + 1)); }}>Continue</Button>}
          </div>
        )}

        {(!isOil || oilStep === 4) && <div className="flex justify-between gap-4 sticky bottom-6 z-10 bg-background/80 p-4 rounded-2xl backdrop-blur-md border border-border shadow-xl">
          <div>
            {existingRecord && isAdmin && !showDeleteConfirm && (
              <Button variant="ghost" type="button" className="text-red-600 hover:text-red-700 hover:bg-red-50" onClick={() => setShowDeleteConfirm(true)}>
                <Trash2 className="w-4 h-4 mr-2" /> Delete
              </Button>
            )}
            {showDeleteConfirm && (
              <div className="flex items-center gap-2">
                <span className="text-sm text-red-600 font-medium">Delete this record?</span>
                <Button variant="destructive" type="button" size="sm" disabled={isDeleting} onClick={async () => {
                  setIsDeleting(true);
                  try {
                    await customFetch(`${import.meta.env.BASE_URL}api/service-records/${existingRecord!.id}`, { method: "DELETE" });
                    clearDraft();
                    toast({ title: "Deleted", description: "Service record deleted" });
                    setLocation(`/jobs/${jobId}`);
                  } catch (e: unknown) {
                    toast({ title: "Error", description: e instanceof Error ? e.message : "Delete failed", variant: "destructive" });
                    setIsDeleting(false);
                    setShowDeleteConfirm(false);
                  }
                }}>
                  {isDeleting ? "Deleting..." : "Yes, delete"}
                </Button>
                <Button variant="outline" type="button" size="sm" onClick={() => setShowDeleteConfirm(false)}>No</Button>
              </div>
            )}
          </div>
          <div className="flex gap-4">
            <Button variant="outline" type="button" onClick={() => setLocation(`/jobs/${jobId}`)}>Cancel</Button>
            <Button type="submit" size="lg" className="w-48 shadow-lg shadow-primary/30" disabled={createMutation.isPending || updateMutation.isPending}>
              {(createMutation.isPending || updateMutation.isPending) ? "Saving..." : existingRecord ? "Update Record" : "Save Record"}
            </Button>
          </div>
        </div>}
      </form>
    </div>
  );
}
