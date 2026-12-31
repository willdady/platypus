"use client";

import { useState } from "react";
import { TriangleAlert } from "lucide-react";
import {
  orgGateSchema,
  type OrgGate,
  type OrgGateAccess as Access,
} from "@platypus/schemas";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Field, FieldDescription, FieldTitle } from "@/components/ui/field";
import { SelectItem } from "@/components/ui/select";
import { FormSelectField } from "@/components/form-select-field";
import { FieldSkeleton, FooterSkeleton } from "@/components/form-skeleton";
import { LoadingRegion } from "@/components/list-skeletons";
import { ListError, ListState } from "@/components/list-state";
import { useBackendUrl } from "@/components/auth-provider";
import { useScopedSWR } from "@/hooks/use-scoped-swr";
import { useEntityForm } from "@/hooks/use-entity-form";
import { useUnsavedChangesGuard } from "@/components/unsaved-changes-guard";
import { scopedUrl, writeAt } from "@/lib/api-write";

const GATE_OPTIONS: { value: OrgGate; label: string }[] = [
  { value: "off", label: "No workspaces" },
  { value: "all", label: "All workspaces" },
  { value: "selected", label: "Selected workspaces" },
];

type Draft = { gate: OrgGate; allowed: Set<string> };

function sameSet(a: Set<string>, b: Set<string>) {
  return a.size === b.size && [...a].every((id) => b.has(id));
}

type GateWorkspace = Access["workspaces"][number];

type GateCopy = {
  entity: string;
  subject: string;
  savedMessage: string;
  selectLabel: string;
  selectName: string;
  selectDescription: string;
  descriptionLines: readonly [phone: number, desktop: number];
  allowedDescription: string;
  countHeader: string;
  cutOffMessage?: (cutOff: GateWorkspace[]) => string;
};

export function OrgGateAccess({
  orgId,
  copy,
}: {
  orgId: string;
  copy: GateCopy;
}) {
  const backendUrl = useBackendUrl();
  const scope = { orgId };
  const { data, error, isLoading, mutate } = useScopedSWR<Access>(
    copy.entity,
    scope,
  );
  const [draft, setDraft] = useState<Draft | null>(null);

  const savedAllowed = new Set(
    data?.workspaces.filter((ws) => ws.allowed).map((ws) => ws.id),
  );
  const savedGate = data?.gate ?? "off";
  const { gate, allowed } = draft ?? {
    gate: savedGate,
    allowed: savedAllowed,
  };

  // why: dirty is derived here — sideState would hold the staged value after a save
  const dirty =
    gate !== savedGate ||
    (gate === "selected" && !sameSet(allowed, savedAllowed));
  useUnsavedChangesGuard(dirty);

  // why: the draft is staged here, so the write reads it; formData never changes
  const {
    isSubmitting: isSaving,
    validationErrors,
    submit,
  } = useEntityForm<object, Access>({
    initialData: {},
    guardUnsavedChanges: false,
    write: () =>
      writeAt<Access>(scopedUrl(backendUrl, copy.entity, scope), {
        method: "PUT",
        data: {
          gate,
          allowedWorkspaceIds: gate === "selected" ? [...allowed] : null,
        },
      }),
    invalidMessage: null,
    successMessage: copy.savedMessage,
    onSuccess: async (saved) => {
      await mutate(saved, { revalidate: false });
      setDraft(null);
    },
  });

  if (isLoading) {
    return (
      <LoadingRegion label={`Loading ${copy.subject}`}>
        <div className="flex flex-col gap-4">
          <FieldSkeleton description={copy.descriptionLines} />
          <FooterSkeleton />
        </div>
      </LoadingRegion>
    );
  }

  if (error && !data) {
    return (
      <ListError
        error={error}
        subject={copy.subject}
        onRetry={() => void mutate()}
      />
    );
  }
  if (!data) return null;

  const cutOff =
    gate === "selected"
      ? data.workspaces.filter((ws) => ws.count > 0 && !allowed.has(ws.id))
      : [];

  const setGate = (next: OrgGate) => setDraft({ gate: next, allowed });
  const toggle = (workspaceId: string, on: boolean) => {
    const next = new Set(allowed);
    if (on) next.add(workspaceId);
    else next.delete(workspaceId);
    setDraft({ gate, allowed: next });
  };

  return (
    <div className="flex flex-col gap-4">
      <FormSelectField
        label={copy.selectLabel}
        name={copy.selectName}
        value={gate}
        onValueChange={(value) => {
          const parsed = orgGateSchema.safeParse(value);
          if (parsed.success) setGate(parsed.data);
        }}
        disabled={isSaving}
        description={copy.selectDescription}
        error={validationErrors.gate ?? validationErrors.allowedWorkspaceIds}
      >
        {GATE_OPTIONS.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </FormSelectField>

      {gate === "selected" && (
        <Field aria-labelledby="org-gate-allowed-workspaces-label">
          <FieldTitle id="org-gate-allowed-workspaces-label">
            Allowed workspaces
          </FieldTitle>
          <FieldDescription>{copy.allowedDescription}</FieldDescription>
          {data.workspaces.length === 0 ? (
            <ListState variant="empty">
              This organization has no workspaces yet.
            </ListState>
          ) : (
            <Table bordered>
              <TableHeader>
                <TableRow>
                  <TableHead>Workspace</TableHead>
                  <TableHead>Owner</TableHead>
                  <TableHead>{copy.countHeader}</TableHead>
                  <TableHead className="text-right">Allowed</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.workspaces.map((ws) => (
                  <TableRow key={ws.id}>
                    <TableCell className="font-medium">{ws.name}</TableCell>
                    <TableCell>{ws.ownerName}</TableCell>
                    <TableCell>{ws.count}</TableCell>
                    <TableCell className="text-right">
                      <Switch
                        aria-label={`Allow ${ws.name}`}
                        checked={allowed.has(ws.id)}
                        disabled={isSaving}
                        onCheckedChange={(on) => toggle(ws.id, on)}
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Field>
      )}

      {copy.cutOffMessage && cutOff.length > 0 && (
        <Alert variant="warning">
          <TriangleAlert />
          <AlertTitle>Calls will be refused</AlertTitle>
          <AlertDescription>{copy.cutOffMessage(cutOff)}</AlertDescription>
        </Alert>
      )}

      <div>
        <Button
          type="button"
          disabled={!dirty || isSaving}
          onClick={() => void submit()}
        >
          {isSaving ? "Saving..." : "Save"}
        </Button>
      </div>
    </div>
  );
}

const INBOUND_TRIGGER_GATE: GateCopy = {
  entity: "inbound-triggers/access",
  subject: "inbound trigger access",
  savedMessage: "Inbound Trigger access saved",
  selectLabel: "Allow Inbound Triggers in",
  selectName: "inboundTriggerGate",
  selectDescription:
    "Which Workspaces can use Inbound Triggers. Changes apply immediately; no Triggers are deleted.",
  descriptionLines: [2, 1],
  allowedDescription:
    "Only Workspaces switched on here accept calls. Saved with the setting above; Workspace settings show the same switch.",
  countHeader: "Inbound Triggers",
  cutOffMessage: (cutOff) =>
    cutOff.length === 1
      ? `${cutOff[0].name} has Inbound Triggers but isn't allowed, so its calls will be refused.`
      : `${cutOff.length} workspaces with Inbound Triggers aren't allowed, so their calls will be refused: ${cutOff.map((ws) => ws.name).join(", ")}.`,
};

export function OrgInboundTriggerAccess({ orgId }: { orgId: string }) {
  return <OrgGateAccess orgId={orgId} copy={INBOUND_TRIGGER_GATE} />;
}

const A2A_GATE: GateCopy = {
  entity: "a2a/access",
  subject: "A2A access",
  savedMessage: "A2A access saved",
  selectLabel: "Allow A2A endpoints in",
  selectName: "a2aGate",
  selectDescription:
    "Which Workspaces can expose Agents over A2A. Changes apply immediately; no endpoints are deleted.",
  descriptionLines: [3, 1],
  allowedDescription:
    "Only Workspaces switched on here answer A2A calls. Saved with the setting above.",
  countHeader: "A2A endpoints",
  cutOffMessage: (cutOff) =>
    cutOff.length === 1
      ? `${cutOff[0].name} has A2A endpoints but isn't allowed, so they will stop answering.`
      : `${cutOff.length} workspaces with A2A endpoints aren't allowed, so their endpoints will stop answering: ${cutOff.map((ws) => ws.name).join(", ")}.`,
};

export function OrgA2aAccess({ orgId }: { orgId: string }) {
  return <OrgGateAccess orgId={orgId} copy={A2A_GATE} />;
}

const SKILL_IMPORT_GATE: GateCopy = {
  entity: "skill-import/access",
  subject: "skill import access",
  savedMessage: "Skill import access saved",
  selectLabel: "Allow importing skills in",
  selectName: "skillImportGate",
  selectDescription:
    "Which Workspaces can import Skills from a zip or GitHub, or replace a bundle. Imported Skills stay, and anyone can still write one by hand.",
  descriptionLines: [3, 2],
  allowedDescription:
    "Only Workspaces switched on here can import Skills. Saved with the setting above.",
  countHeader: "Skills",
};

export function OrgSkillImportAccess({ orgId }: { orgId: string }) {
  return <OrgGateAccess orgId={orgId} copy={SKILL_IMPORT_GATE} />;
}
