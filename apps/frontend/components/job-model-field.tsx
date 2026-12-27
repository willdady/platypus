"use client";

import { useState } from "react";
import { Settings2, TriangleAlert } from "lucide-react";
import { useUnsavedChangesGuard } from "@/components/unsaved-changes-guard";
import { deepEqual } from "@/lib/deep-equal";
import {
  jobSettingsSchema,
  type JobSettings,
  type Provider,
} from "@platypus/schemas";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formFieldIds } from "@/components/form-field-ids";
import {
  hasReasoningControls,
  ReasoningControls,
} from "@/components/reasoning-controls";
import { SamplingControls } from "@/components/sampling-controls";
import { parseValidationErrors, type FormErrors } from "@/lib/form-errors";
import type { ModelConfigView } from "@/lib/model-config";
import { reasoningControlsFor } from "@/lib/resolve-model";

// why: Radix rejects an empty item value, and model ids are free text
const NO_MODEL = "__none__";

type JobSettingsDraft = {
  [K in keyof JobSettings]?: NonNullable<JobSettings[K]>;
};

function toDraft(settings: JobSettings | null): JobSettingsDraft {
  return Object.fromEntries(
    Object.entries(settings ?? {}).filter(([, value]) => value != null),
  );
}

export function JobModelField({
  label,
  name,
  description,
  value,
  settings,
  models,
  provider,
  onChange,
  onSettingsChange,
  error,
  disabled,
  readOnly,
}: {
  label: string;
  name: string;
  description: string;
  value: string;
  settings: JobSettings | null;
  models: ModelConfigView[];
  provider: Pick<Provider, "providerType" | "apiMode">;
  onChange: (value: string) => void;
  onSettingsChange: (settings: JobSettings | null) => void;
  error?: string | null;
  disabled?: boolean;
  readOnly?: boolean;
}) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const entry = models.find((model) => model.id === value);
  const stale = value !== "" && !entry;
  const help = stale
    ? `${value} is not in this provider's model list. It keeps working; add it as a model, or choose another.`
    : description;
  const ids = formFieldIds(name, { description: help, error });

  return (
    <Field data-invalid={!!error}>
      <FieldLabel htmlFor={name}>{label}</FieldLabel>
      <div className="flex gap-2">
        <Select
          value={value || NO_MODEL}
          onValueChange={(next) => onChange(next === NO_MODEL ? "" : next)}
          disabled={disabled || readOnly}
        >
          <SelectTrigger
            id={name}
            aria-invalid={!!error}
            aria-describedby={ids.describedBy}
            className="min-w-0 flex-1"
          >
            <SelectValue placeholder="Select a model" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NO_MODEL}>None</SelectItem>
            {stale && (
              <SelectItem value={value}>
                {value} (not in the model list)
              </SelectItem>
            )}
            {models.map((model) => (
              <SelectItem key={model.id} value={model.id}>
                {model.id}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          type="button"
          variant="outline"
          onClick={() => setSettingsOpen(true)}
          disabled={value === "" || (disabled && !readOnly)}
          aria-label={`${label} settings`}
        >
          <Settings2 />
          Settings
        </Button>
      </div>
      <FieldDescription id={ids.descriptionId}>
        {stale && <TriangleAlert className="mr-1 inline size-3.5" />}
        {help}
      </FieldDescription>
      {error && <FieldError id={ids.errorId}>{error}</FieldError>}
      {settingsOpen && (
        <JobSettingsDialog
          title={`${label} settings`}
          modelId={value}
          map={reasoningControlsFor(provider, entry)}
          settings={settings}
          readOnly={readOnly}
          onSubmit={(next) => {
            onSettingsChange(next);
            setSettingsOpen(false);
          }}
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </Field>
  );
}

function JobSettingsDialog({
  title,
  modelId,
  map,
  settings,
  readOnly,
  onSubmit,
  onClose,
}: {
  title: string;
  modelId: string;
  map: ReturnType<typeof reasoningControlsFor>;
  settings: JobSettings | null;
  readOnly?: boolean;
  onSubmit: (settings: JobSettings | null) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(() => toDraft(settings));
  const [errors, setErrors] = useState<FormErrors>({});
  const [initialDraft] = useState(() => toDraft(settings));
  const isDirty = !deepEqual(toDraft(draft), initialDraft);
  const confirmDiscard = useUnsavedChangesGuard(isDirty);

  const patch = (next: JobSettingsDraft) => {
    setDraft((prev) => ({ ...prev, ...next }));
    setErrors({});
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    // why: React bubbles the submit through the portal into the provider form
    e.stopPropagation();
    const set = toDraft(draft);
    const result = jobSettingsSchema.safeParse(set);
    if (!result.success) {
      setErrors(parseValidationErrors({ error: result.error.issues }));
      return;
    }
    onSubmit(Object.keys(set).length > 0 ? set : null);
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) confirmDiscard(onClose);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            For {modelId}. Nothing is stored until you save the provider.
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          onSubmit={handleSubmit}
          className="flex flex-col gap-4"
        >
          <p className="text-muted-foreground text-sm">
            Leave a field empty to send nothing and use the model&apos;s own
            default.
          </p>
          {hasReasoningControls(map) && (
            <FieldSet>
              <FieldLegend variant="label">Reasoning</FieldLegend>
              <ReasoningControls
                map={map}
                value={draft}
                onChange={patch}
                disabled={readOnly}
                budgetError={errors.thinkingBudget}
              />
            </FieldSet>
          )}
          <FieldSet>
            <FieldLegend variant="label">Sampling</FieldLegend>
            <SamplingControls
              value={draft}
              onChange={patch}
              errors={errors}
              disabled={readOnly}
            />
          </FieldSet>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => confirmDiscard(onClose)}
            >
              {readOnly ? "Close" : "Cancel"}
            </Button>
            {!readOnly && <Button type="submit">Save</Button>}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
