import { useCallback, useEffect, useRef, useState } from "react";
import type { FieldValues, UseFormReturn } from "react-hook-form";
import { z } from "zod";

export interface ServiceRecordDraftState {
  burnerStages: "single" | "two" | "fully_modulating";
  modulationReadings: Array<{ fan_speed: string; co2: string; o2: string; co: string; nox: string }>;
  oilStep: number;
  selectedApplianceId: string;
}

const draftSchema = z.object({
  values: z.record(z.string(), z.union([z.string(), z.boolean()])),
  state: z.object({
    burnerStages: z.enum(["single", "two", "fully_modulating"]),
    modulationReadings: z.array(z.object({
      fan_speed: z.string(), co2: z.string(), o2: z.string(), co: z.string(), nox: z.string(),
    })).length(16),
    oilStep: z.number().int().min(1).max(4),
    selectedApplianceId: z.string(),
  }),
});

export function readServiceRecordDraft(storage: Storage, key: string) {
  const raw = storage.getItem(key);
  if (!raw) return null;
  return draftSchema.parse(JSON.parse(raw));
}

export function useServiceRecordDraft<T extends FieldValues>({
  storageKey, enabled, form, state, onRestore,
}: {
  storageKey: string;
  enabled: boolean;
  form: Pick<UseFormReturn<T>, "getValues" | "reset" | "watch">;
  state: ServiceRecordDraftState;
  onRestore: (state: ServiceRecordDraftState) => void;
}) {
  const [status, setStatus] = useState<"idle" | "saved" | "restored" | "error">("idle");
  const hasChanges = useRef(false);
  const ready = useRef(false);
  const completed = useRef(false);
  const storageFailed = useRef(false);
  const skipStateSave = useRef(false);
  const latest = useRef({ form, state, onRestore });
  latest.current = { form, state, onRestore };

  const reportError = useCallback((error: unknown) => {
    console.error("[service-record-draft]", error);
    storageFailed.current = true;
    setStatus("error");
  }, []);
  const save = useCallback(() => {
    if (!ready.current || completed.current || !hasChanges.current) return;
    try {
      const values = Object.fromEntries(Object.entries(latest.current.form.getValues())
        .filter(([, value]) => typeof value === "string" || typeof value === "boolean"));
      localStorage.setItem(storageKey, JSON.stringify({ values, state: latest.current.state }));
      storageFailed.current = false;
      setStatus((current) => current === "restored" ? "restored" : "saved");
    } catch (error) {
      reportError(error);
    }
  }, [storageKey, reportError]);

  useEffect(() => {
    if (!enabled) return;
    completed.current = false;
    hasChanges.current = false;
    skipStateSave.current = true;
    try {
      const draft = readServiceRecordDraft(localStorage, storageKey);
      if (draft) {
        latest.current.form.reset({ ...latest.current.form.getValues(), ...draft.values });
        latest.current.onRestore(draft.state);
        hasChanges.current = true;
        setStatus("restored");
      }
    } catch (error) {
      reportError(error);
    }
    ready.current = true;
    const subscription = latest.current.form.watch((_values, { type }) => {
      if (type === "change") {
        hasChanges.current = true;
        save();
      }
    });
    const onHidden = () => { if (document.visibilityState === "hidden") save(); };
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      save();
      if (hasChanges.current && storageFailed.current) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("pagehide", save);
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      save();
      ready.current = false;
      subscription.unsubscribe();
      window.removeEventListener("pagehide", save);
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("visibilitychange", onHidden);
    };
  }, [enabled, storageKey, save, reportError]);

  useEffect(() => {
    if (skipStateSave.current) { skipStateSave.current = false; return; }
    save();
  }, [state.burnerStages, state.modulationReadings, state.oilStep, state.selectedApplianceId, save]);

  const markChanged = () => { hasChanges.current = true; };
  const clear = () => {
    completed.current = true;
    hasChanges.current = false;
    try {
      localStorage.removeItem(storageKey);
      setStatus("idle");
      return true;
    } catch (error) {
      reportError(error);
      return false;
    }
  };
  return { status, hasChanges, markChanged, clear, enabled };
}
