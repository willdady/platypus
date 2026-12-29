"use client";

import { useRef, useState } from "react";
import {
  AudioLines,
  FileText,
  ImageIcon,
  Info,
  Video,
  type LucideIcon,
} from "lucide-react";
import { useUnsavedChangesGuard } from "@/components/unsaved-changes-guard";
import { deepEqual } from "@/lib/deep-equal";
import {
  CONTEXT_WINDOW_MAX,
  CONTEXT_WINDOW_MIN,
  DEFAULT_MAX_EXTRACTED_TEXT_CHARS,
  modelConfigSchema,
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { FormAdvancedSection } from "@/components/form-advanced-section";
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldSet,
  FieldTitle,
} from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  joinNativeFileTypes,
  NATIVE_FILE_TYPE_TOGGLES,
  splitNativeFileTypes,
  type ModelConfigView,
} from "@/lib/model-config";
import {
  CONTEXT_WINDOW_CUSTOM,
  CONTEXT_WINDOW_PRESETS,
  CONTEXT_WINDOW_UNSET,
  contextWindowForOption,
  optionForContextWindow,
  parseContextWindowInput,
} from "@/lib/context-window";
import {
  parseValidationErrors,
  retractFieldError,
  type FormErrors,
} from "@/lib/form-errors";

function InfoHint({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  // why: 400ms, so sweeping a row of fields doesn't fire a tooltip per icon
  return (
    <Tooltip delayDuration={400}>
      <TooltipTrigger
        type="button"
        aria-label={`About ${label}`}
        className="text-muted-foreground hover:text-foreground focus-visible:border-ring focus-visible:ring-ring/50 rounded-full outline-none focus-visible:ring-[3px]"
      >
        <Info className="size-3.5" />
      </TooltipTrigger>
      <TooltipContent className="max-w-xs">{children}</TooltipContent>
    </Tooltip>
  );
}

const NATIVE_FILE_TYPE_ICONS: Record<string, LucideIcon> = {
  "image/*": ImageIcon,
  "video/*": Video,
  "audio/*": AudioLines,
  "application/pdf": FileText,
};

function ModelField({
  htmlFor,
  label,
  hint,
  error,
  children,
}: {
  htmlFor: string;
  label: string;
  hint: React.ReactNode;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <Field data-invalid={!!error}>
      <div className="flex items-center gap-1.5">
        <FieldLabel htmlFor={htmlFor}>{label}</FieldLabel>
        <InfoHint label={label}>{hint}</InfoHint>
      </div>
      {children}
      {error && <FieldError>{error}</FieldError>}
    </Field>
  );
}

// why: 0 means unset (0 would truncate); Number not parseInt (`1e5` becomes 1)
function parsePositiveNumber(value: string): number | undefined {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

export function ModelEntryDialog({
  model,
  errors,
  onSubmit,
  onClose,
}: {
  model?: ModelConfigView;
  errors?: FormErrors;
  onSubmit: (model: ModelConfigView) => void;
  onClose: () => void;
}) {
  const [initial] = useState(() => {
    const initialDraft = model ?? { id: "", passthroughFileTypes: [] };
    const storedFileTypes = splitNativeFileTypes(
      initialDraft.passthroughFileTypes,
    );
    return {
      draft: initialDraft,
      toggledFileTypes: storedFileTypes.toggled,
      otherFileTypesText: storedFileTypes.other.join(", "),
      hasOtherFileTypes: storedFileTypes.other.length > 0,
      reasoningText: initialDraft.reasoning
        ? JSON.stringify(initialDraft.reasoning, null, 2)
        : "",
      customContextWindow:
        optionForContextWindow(initialDraft.contextWindow) ===
        CONTEXT_WINDOW_CUSTOM,
    };
  });
  const [draft, setDraft] = useState<ModelConfigView>(initial.draft);
  const [toggledFileTypes, setToggledFileTypes] = useState(
    initial.toggledFileTypes,
  );
  // why: keep the raw text — parsing per keystroke eats the comma before the next type
  const [otherFileTypesText, setOtherFileTypesText] = useState(
    initial.otherFileTypesText,
  );
  const [fieldErrors, setFieldErrors] = useState<FormErrors>(errors ?? {});
  // why: parse the Reasoning map on submit, so half-typed JSON isn't rejected
  const [reasoningText, setReasoningText] = useState(initial.reasoningText);

  // why: a new model starts with nothing picked, so leaving the window unset is a choice
  const [contextWindowChosen, setContextWindowChosen] = useState(!!model);
  // why: Custom needs its own state — a cleared window would snap back to Not sure
  const [customContextWindow, setCustomContextWindow] = useState(
    initial.customContextWindow,
  );
  const storedContextWindowOption = optionForContextWindow(draft.contextWindow);
  const contextWindowOption =
    customContextWindow || storedContextWindowOption === CONTEXT_WINDOW_CUSTOM
      ? CONTEXT_WINDOW_CUSTOM
      : storedContextWindowOption;

  const isDirty =
    !deepEqual(draft, initial.draft) ||
    !deepEqual(
      joinNativeFileTypes(toggledFileTypes, otherFileTypesText),
      joinNativeFileTypes(initial.toggledFileTypes, initial.otherFileTypesText),
    ) ||
    otherFileTypesText !== initial.otherFileTypesText ||
    reasoningText !== initial.reasoningText ||
    customContextWindow !== initial.customContextWindow;
  const confirmDiscard = useUnsavedChangesGuard(isDirty);

  const update = <K extends keyof ModelConfigView>(
    field: K,
    value: ModelConfigView[K],
  ) => {
    setDraft((prev) => ({ ...prev, [field]: value }));
    setFieldErrors((prev) => retractFieldError(prev, field));
  };

  const handleSubmit = (e: React.FormEvent) => {
    // why: the form is noValidate — the schema owns every message, not a browser bubble
    e.preventDefault();
    // why: React bubbles through the portal — without this the provider form would submit
    e.stopPropagation();
    // why: unchanged types keep the stored order, so a no-op Save leaves the form clean
    const fileTypes = joinNativeFileTypes(toggledFileTypes, otherFileTypesText);
    const stored = draft.passthroughFileTypes;
    const entry: ModelConfigView = {
      ...draft,
      passthroughFileTypes:
        fileTypes.length === stored.length &&
        fileTypes.every((t) => stored.includes(t))
          ? stored
          : fileTypes,
    };
    if (reasoningText !== initial.reasoningText) {
      try {
        entry.reasoning =
          reasoningText.trim() === ""
            ? undefined
            : (JSON.parse(reasoningText) as ModelConfigView["reasoning"]);
      } catch {
        setFieldErrors((prev) => ({
          ...prev,
          reasoning: "The Reasoning map is not valid JSON",
        }));
        return;
      }
    }
    const result = modelConfigSchema.safeParse(entry);
    const errors = result.success
      ? {}
      : parseValidationErrors({ error: result.error.issues });
    if (!contextWindowChosen) {
      errors.contextWindow = "Choose a size, or Not sure";
    } else if (
      contextWindowOption === CONTEXT_WINDOW_CUSTOM &&
      draft.contextWindow === undefined
    ) {
      errors.contextWindow = "Enter the size in tokens, or choose Not sure";
    }
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      return;
    }
    onSubmit(entry);
  };

  // why: focus Model ID — the info button's tooltip would open on focus and spend Esc
  const modelIdRef = useRef<HTMLInputElement>(null);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) confirmDiscard(onClose);
      }}
    >
      <DialogContent
        className="max-h-[90vh] overflow-y-auto"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          modelIdRef.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{model ? "Edit model" : "Add model"}</DialogTitle>
          <DialogDescription>
            Nothing is stored until you save the provider.
          </DialogDescription>
        </DialogHeader>

        <form
          noValidate
          onSubmit={handleSubmit}
          className="flex flex-col gap-4"
        >
          <FieldSet>
            <FieldGroup>
              <ModelField
                htmlFor="model-id"
                label="Model ID"
                hint="The model id sent to the vendor, exactly as the vendor names it."
                error={fieldErrors.id}
              >
                <Input
                  ref={modelIdRef}
                  id="model-id"
                  placeholder="e.g. gpt-4o"
                  value={draft.id}
                  onChange={(e) => update("id", e.target.value)}
                  aria-invalid={!!fieldErrors.id}
                />
              </ModelField>

              <ModelField
                htmlFor="model-alias"
                label="Alias"
                hint="Optional stable name Agents and Sessions can select instead of the model ID. Pointing the alias at a newer model upgrades all of them at once."
                error={fieldErrors.alias}
              >
                <Input
                  id="model-alias"
                  placeholder="e.g. flagship"
                  value={draft.alias ?? ""}
                  aria-invalid={!!fieldErrors.alias}
                  onChange={(e) =>
                    update(
                      "alias",
                      e.target.value === "" ? undefined : e.target.value,
                    )
                  }
                />
              </ModelField>

              <ModelField
                htmlFor="model-context-window"
                label="Context window"
                hint={
                  <>
                    The most tokens this model can handle in{" "}
                    <strong>total</strong>, from the vendor&apos;s model page.
                    Without it, long Sessions may be summarised too early or too
                    late, and the context meter is hidden. If unsure, round
                    down.
                  </>
                }
                error={fieldErrors.contextWindow}
              >
                <div className="flex items-center gap-2">
                  <Select
                    value={contextWindowChosen ? contextWindowOption : ""}
                    onValueChange={(value) => {
                      setContextWindowChosen(true);
                      setCustomContextWindow(value === CONTEXT_WINDOW_CUSTOM);
                      update(
                        "contextWindow",
                        contextWindowForOption(value, draft.contextWindow),
                      );
                    }}
                  >
                    <SelectTrigger
                      id="model-context-window"
                      aria-invalid={!!fieldErrors.contextWindow}
                    >
                      <SelectValue placeholder="Choose a size" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={CONTEXT_WINDOW_UNSET}>
                        Not sure
                      </SelectItem>
                      {CONTEXT_WINDOW_PRESETS.map((preset) => (
                        <SelectItem
                          key={preset.tokens}
                          value={String(preset.tokens)}
                        >
                          {preset.label}
                        </SelectItem>
                      ))}
                      <SelectItem value={CONTEXT_WINDOW_CUSTOM}>
                        Custom
                      </SelectItem>
                    </SelectContent>
                  </Select>
                  {contextWindowOption === CONTEXT_WINDOW_CUSTOM && (
                    <Input
                      aria-label="Context window in tokens"
                      type="number"
                      min={CONTEXT_WINDOW_MIN}
                      max={CONTEXT_WINDOW_MAX}
                      placeholder="e.g. 131072"
                      className="flex-1"
                      value={draft.contextWindow ?? ""}
                      aria-invalid={!!fieldErrors.contextWindow}
                      onChange={(e) =>
                        update(
                          "contextWindow",
                          parseContextWindowInput(e.target.value),
                        )
                      }
                    />
                  )}
                </div>
              </ModelField>

              <Field
                aria-labelledby="model-passthrough-label"
                data-invalid={!!fieldErrors.passthroughFileTypes}
              >
                <div className="flex items-center gap-1.5">
                  <FieldTitle id="model-passthrough-label">
                    Native file types
                  </FieldTitle>
                  <InfoHint label="Native file types">
                    File types this model reads <strong>natively</strong>. Other
                    files are converted to text where possible, so this is a
                    capability setting, <strong>not a security filter</strong>.
                  </InfoHint>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {NATIVE_FILE_TYPE_TOGGLES.map((toggle) => {
                    const Icon = NATIVE_FILE_TYPE_ICONS[toggle.value];
                    return (
                      <div
                        key={toggle.value}
                        className="flex items-center gap-2"
                      >
                        <Switch
                          id={`model-passthrough-${toggle.label}`}
                          checked={toggledFileTypes.includes(toggle.value)}
                          onCheckedChange={(checked) => {
                            setToggledFileTypes((prev) =>
                              checked
                                ? [...prev, toggle.value]
                                : prev.filter((v) => v !== toggle.value),
                            );
                            setFieldErrors((prev) =>
                              retractFieldError(prev, "passthroughFileTypes"),
                            );
                          }}
                        />
                        <Label
                          htmlFor={`model-passthrough-${toggle.label}`}
                          className="text-sm font-normal"
                        >
                          <Icon
                            aria-hidden
                            className="size-4 text-muted-foreground"
                          />
                          {toggle.label}
                        </Label>
                      </div>
                    );
                  })}
                </div>
                {fieldErrors.passthroughFileTypes && (
                  <FieldError>{fieldErrors.passthroughFileTypes}</FieldError>
                )}
              </Field>

              <FormAdvancedSection
                // why: open when a stored value would otherwise be hidden
                defaultOpen={
                  initial.hasOtherFileTypes || !!initial.draft.reasoning
                }
                hasError={Boolean(
                  fieldErrors.passthroughFileTypes || fieldErrors.reasoning,
                )}
              >
                <FieldGroup>
                  <ModelField
                    htmlFor="model-passthrough-other"
                    label="Other media types"
                    hint="Further media types this model reads natively, comma-separated."
                  >
                    <Input
                      id="model-passthrough-other"
                      placeholder="e.g. application/msword"
                      value={otherFileTypesText}
                      aria-invalid={!!fieldErrors.passthroughFileTypes}
                      onChange={(e) => {
                        setOtherFileTypesText(e.target.value);
                        setFieldErrors((prev) =>
                          retractFieldError(prev, "passthroughFileTypes"),
                        );
                      }}
                    />
                  </ModelField>
                  <ModelField
                    htmlFor="model-reasoning"
                    label="Reasoning map"
                    hint={
                      <>
                        JSON saying which reasoning controls this model has and
                        the request fields each one sends. Only an OpenAI
                        provider in chat mode sends them. Leave empty for none.
                      </>
                    }
                    error={fieldErrors.reasoning}
                  >
                    <Textarea
                      id="model-reasoning"
                      rows={6}
                      className="max-h-[15em] font-mono text-xs"
                      placeholder={'{ "thinking": { "on": {}, "off": {} } }'}
                      value={reasoningText}
                      aria-invalid={!!fieldErrors.reasoning}
                      onChange={(e) => {
                        setReasoningText(e.target.value);
                        setFieldErrors((prev) =>
                          retractFieldError(prev, "reasoning"),
                        );
                      }}
                    />
                  </ModelField>
                </FieldGroup>
              </FormAdvancedSection>

              <div className="grid grid-cols-1 items-start gap-x-4 gap-y-7 sm:grid-cols-2">
                <ModelField
                  htmlFor="model-extracted-chars"
                  label="Max text characters per file"
                  hint="How much text a single file may add to a turn — inlined text files and extracted document text alike. Protects a small context window. Leave empty for the default."
                  error={fieldErrors.maxExtractedTextChars}
                >
                  <Input
                    id="model-extracted-chars"
                    type="number"
                    min={1}
                    placeholder={String(DEFAULT_MAX_EXTRACTED_TEXT_CHARS)}
                    value={draft.maxExtractedTextChars ?? ""}
                    aria-invalid={!!fieldErrors.maxExtractedTextChars}
                    onChange={(e) =>
                      update(
                        "maxExtractedTextChars",
                        parsePositiveNumber(e.target.value),
                      )
                    }
                  />
                </ModelField>

                <ModelField
                  htmlFor="model-max-output-tokens"
                  label="Max output tokens"
                  hint={
                    <>
                      The most this model may produce in a{" "}
                      <strong>single reply</strong> — a cap on the answer, not
                      the window. Leave empty to use the vendor’s own default,
                      which may be well below what the model can actually write.
                    </>
                  }
                  error={fieldErrors.maxOutputTokens}
                >
                  <Input
                    id="model-max-output-tokens"
                    type="number"
                    min={1}
                    placeholder="Provider default"
                    value={draft.maxOutputTokens ?? ""}
                    aria-invalid={!!fieldErrors.maxOutputTokens}
                    onChange={(e) =>
                      update(
                        "maxOutputTokens",
                        parsePositiveNumber(e.target.value),
                      )
                    }
                  />
                </ModelField>
              </div>
            </FieldGroup>
          </FieldSet>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => confirmDiscard(onClose)}
            >
              Cancel
            </Button>
            <Button type="submit">{model ? "Save" : "Add"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
