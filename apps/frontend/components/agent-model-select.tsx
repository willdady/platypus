"use client";

import type { ReactNode } from "react";
import { FormSelectField } from "@/components/form-select-field";
import { SelectGroup, SelectItem, SelectLabel } from "@/components/ui/select";
import type { Provider } from "@platypus/schemas";
import type { Serialized } from "@/lib/api-write";
import type { FormErrors } from "@/lib/form-errors";
import { findModelOption, getModelOptions } from "@/lib/model-config";
import {
  decodeSelectionReference,
  encodeProviderSelection,
} from "@/lib/selection-reference";

export type AgentModelSelection = {
  providerId: string;
  modelId: string;
};

export function AgentModelSelect({
  allowNone,
  label,
  modelFieldId,
  providerFieldId,
  selection,
  providers,
  errors,
  description,
  disabled,
  onChange,
}: {
  allowNone: boolean;
  label: string;
  modelFieldId: "modelId" | "fallbackModelId";
  providerFieldId: "providerId" | "fallbackProviderId";
  selection: AgentModelSelection;
  providers: Serialized<Provider>[];
  errors: FormErrors;
  description?: ReactNode;
  disabled?: boolean;
  onChange: (selection: AgentModelSelection | null) => void;
}) {
  const selectedProvider = providers.find((p) => p.id === selection.providerId);
  const option =
    selectedProvider && selection.modelId
      ? findModelOption(selectedProvider, selection.modelId)
      : undefined;
  const value = option
    ? encodeProviderSelection(selection.providerId, option.value)
    : allowNone
      ? "none"
      : "";

  return (
    <FormSelectField
      label={label}
      name={modelFieldId}
      value={value}
      onValueChange={(next) => {
        const decoded = decodeSelectionReference(next);
        onChange(
          decoded?.type === "provider"
            ? {
                providerId: decoded.providerId,
                modelId: decoded.modelReference,
              }
            : null,
        );
      }}
      error={errors[modelFieldId] || errors[providerFieldId]}
      description={description}
      placeholder={allowNone ? "None" : "Select a model"}
      disabled={disabled}
    >
      {allowNone && <SelectItem value="none">None</SelectItem>}
      {providers.map((provider) => (
        <SelectGroup key={provider.id}>
          <SelectLabel>{provider.name}</SelectLabel>
          {getModelOptions(provider).map((model) => (
            <SelectItem
              key={encodeProviderSelection(provider.id, model.value)}
              value={encodeProviderSelection(provider.id, model.value)}
            >
              {model.label}
            </SelectItem>
          ))}
        </SelectGroup>
      ))}
    </FormSelectField>
  );
}
