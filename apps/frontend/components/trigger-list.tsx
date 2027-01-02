"use client";

import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { CloneDialog } from "@/components/clone-dialog";
import { ALL } from "@/lib/search-params";
import { pickKeys, sortByName } from "@/lib/utils";
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog";
import { ListError, ListState } from "@/components/list-state";
import { CardGridSkeleton } from "@/components/list-skeletons";
import { CardLayoutSkeleton } from "@/components/card-layout";
import {
  hasFired,
  TRIGGER_TYPE_LABELS,
  TriggerCard,
} from "@/components/trigger-card";
import { EntityCardList } from "@/components/entity-card-list";
import { RowActionsMenu } from "@/components/row-actions-menu";
import { ListFooter, ListPagination } from "@/components/list-pagination";
import { ListToolbar } from "@/components/list-toolbar";
import { Button } from "@/components/ui/button";
import { useEnabledToggle } from "@/hooks/use-enabled-toggle";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { History, Plus } from "lucide-react";
import {
  triggerCreateSchema,
  TRIGGER_NAME_MAX_LENGTH,
  type Trigger,
  type Agent,
  type TriggerType,
  triggerTypeSchema,
} from "@platypus/schemas";
import Link from "next/link";
import {
  matchesCollection,
  triggerListEntity,
  writeEntity,
  type Scope,
  type Serialized,
  type WriteOutcome,
} from "@/lib/api-write";
import { parseCloneBody } from "@/lib/parse-write-body";
import { useAuth, useBackendUrl } from "@/components/auth-provider";
import { useSWRConfig } from "swr";
import { useScopedList } from "@/hooks/use-scoped-list";
import { useListParams } from "@/hooks/use-list-params";
import { useDeleteFlow } from "@/hooks/use-delete-flow";
import { workspaceRoutes } from "@/lib/routes";

const TRIGGERS_PAGE_SIZE = 6;

export function TriggerCardsSkeleton({ cards }: { cards?: number }) {
  return (
    <CardGridSkeleton
      cards={cards}
      body={<CardLayoutSkeleton mediaClassName="rounded-md" />}
    />
  );
}

export function TriggerList({
  orgId,
  workspaceId,
}: {
  orgId: string;
  workspaceId: string;
}) {
  const routes = workspaceRoutes(orgId, workspaceId);
  const { get, set, page: pageItems } = useListParams("triggersPage");
  const router = useRouter();
  const [triggerToClone, setTriggerToClone] =
    useState<Serialized<Trigger> | null>(null);

  const showFired = get("triggerShowFired") === "true";
  const parsedType = triggerTypeSchema.safeParse(get("triggerType"));
  const typeFilter: TriggerType | typeof ALL = parsedType.success
    ? parsedType.data
    : ALL;

  const scope: Scope = { orgId, workspaceId };
  const { ownsWorkspace } = useAuth();

  const backendUrl = useBackendUrl();
  const { mutate: mutateCache } = useSWRConfig();

  // why: two list variants share a key, so a write revalidates every one
  const revalidateTriggerList = () =>
    mutateCache((key: unknown) =>
      matchesCollection(key, backendUrl, triggerListEntity(), scope),
    );

  const {
    data: triggersData,
    error,
    isLoading,
    mutate,
    results: triggerRows,
  } = useScopedList<Trigger>(triggerListEntity({ includeFired: true }), scope);

  const {
    data: agentsData,
    results: agents,
    error: agentsError,
    mutate: mutateAgents,
  } = useScopedList<Agent>("agents", scope);
  const agentsFailed = Boolean(agentsError && !agentsData);

  const agentsById = Object.fromEntries(agents.map((a) => [a.id, a]));

  const toggle = useEnabledToggle<Serialized<Trigger>>({
    entity: "triggers",
    scope,
    mutate: revalidateTriggerList,
  });

  const allTriggers = toggle.apply(triggerRows);
  const triggers = sortByName(
    allTriggers.filter((trigger) => showFired || !hasFired(trigger)),
  );

  const deleteFlow = useDeleteFlow<Serialized<Trigger>>({
    mutate: revalidateTriggerList,
    delete: (trigger, url) =>
      writeEntity(url, "triggers", scope, { id: trigger.id }),
  });

  const createClone = (
    original: Serialized<Trigger>,
    name: string,
    url: string,
  ): Promise<WriteOutcome<Trigger>> => {
    const createSchema = triggerCreateSchema.options.find(
      (option) => option.shape.type.value === original.type,
    );
    // why: unreachable while the create union covers every type; refuse instead
    if (!createSchema) {
      return Promise.resolve({
        outcome: "error",
        message: `This ${original.type} Trigger cannot be cloned.`,
      });
    }

    // why: unreachable while the read matches the create; never send a refused body
    const parsed = parseCloneBody(
      createSchema,
      {
        ...pickKeys(original, createSchema.shape),
        workspaceId,
        name,
        enabled: false,
        ...(original.type === "inbound" && { issueToken: false }),
      },
      `This ${original.type} Trigger cannot be cloned.`,
    );
    if (!parsed.ok) return Promise.resolve(parsed.outcome);

    return writeEntity<"triggers", Trigger>(url, "triggers", scope, {
      data: parsed.data,
    });
  };

  // why: the footer sits under every state, loading and failed included
  const withFooter = (content: ReactNode, pagination?: ReactNode) => (
    <>
      {content}
      <ListFooter pagination={pagination}>
        {ownsWorkspace && (
          <Button variant="outline" asChild>
            <Link href={routes.triggers.create}>
              <Plus /> Create trigger
            </Link>
          </Button>
        )}
        <Button variant="outline" asChild>
          <Link href={routes.triggerRuns.root}>
            <History /> Trigger runs
          </Link>
        </Button>
      </ListFooter>
    </>
  );

  const controls = (
    <ListToolbar>
      <Select
        value={typeFilter}
        onValueChange={(value) =>
          set("triggerType", value === ALL ? null : value)
        }
      >
        <SelectTrigger className="w-36" aria-label="Filter by type">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>All types</SelectItem>
          {triggerTypeSchema.options.map((type) => (
            <SelectItem key={type} value={type}>
              {TRIGGER_TYPE_LABELS[type]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <div className="flex items-center gap-2">
        <Switch
          id="show-fired-triggers"
          checked={showFired}
          onCheckedChange={(checked) =>
            set("triggerShowFired", checked ? "true" : null)
          }
          disabled={typeFilter === "event" || typeFilter === "inbound"}
        />
        <Label htmlFor="show-fired-triggers" className="text-sm font-normal">
          Show fired
        </Label>
      </div>
    </ListToolbar>
  );

  const shown =
    typeFilter === ALL
      ? triggers
      : triggers.filter((trigger) => trigger.type === typeFilter);

  const page = pageItems(shown, TRIGGERS_PAGE_SIZE);

  const showFiredDisabled = typeFilter === "event" || typeFilter === "inbound";
  const hasHiddenFiredTrigger =
    !showFired &&
    !showFiredDisabled &&
    allTriggers.some(
      (trigger) =>
        hasFired(trigger) &&
        (typeFilter === ALL || trigger.type === typeFilter),
    );

  const empty = !allTriggers.length ? (
    <ListState variant="empty">No triggers yet.</ListState>
  ) : hasHiddenFiredTrigger ? (
    <ListState variant="empty">
      Only fired triggers here. Turn on Show fired to see them.
    </ListState>
  ) : (
    <ListState variant="empty">
      No {typeFilter === ALL ? "matching" : TRIGGER_TYPE_LABELS[typeFilter]}{" "}
      triggers to show.
    </ListState>
  );

  const renderMenu = (trigger: Serialized<Trigger>) => (
    <RowActionsMenu
      name={trigger.name}
      edit={{ href: routes.triggers.detail(trigger.id) }}
      clone={
        ownsWorkspace
          ? { onSelect: () => setTriggerToClone(trigger) }
          : undefined
      }
      toggle={
        // why: a fired One-off is spent, so it has no Enable toggle
        !ownsWorkspace || hasFired(trigger)
          ? undefined
          : {
              enabled: trigger.enabled,
              onSelect: () => void toggle.toggle(trigger),
              disabled: toggle.isToggling(trigger.id),
            }
      }
      remove={
        ownsWorkspace
          ? { onSelect: () => deleteFlow.request(trigger) }
          : undefined
      }
    />
  );

  return withFooter(
    <>
      {controls}
      {agentsFailed && (
        <div className="mb-4">
          <ListError
            error={agentsError}
            subject="agents"
            onRetry={() => void mutateAgents()}
          />
        </div>
      )}
      <EntityCardList
        items={page.items}
        ghosts={page}
        isLoading={isLoading && !triggersData}
        error={error}
        data={triggersData}
        subject="triggers"
        onRetry={() => void mutate()}
        skeleton={<TriggerCardsSkeleton />}
        empty={empty}
        href={(trigger) => routes.triggerRuns.forTrigger(trigger.id)}
        body={(trigger) => (
          <TriggerCard
            trigger={trigger}
            agent={agentsById[trigger.agentId]}
            menu={renderMenu(trigger)}
          />
        )}
      />

      {triggerToClone && (
        <CloneDialog
          noun="trigger"
          original={triggerToClone.name}
          nameMaxLength={TRIGGER_NAME_MAX_LENGTH}
          onClose={() => setTriggerToClone(null)}
          create={(name, url) => createClone(triggerToClone, name, url)}
          onCreated={(id) => {
            void revalidateTriggerList();
            router.push(routes.triggers.detail(id));
          }}
        />
      )}

      <DeleteConfirmDialog
        noun="trigger"
        name={deleteFlow.target?.name}
        consequence="This will also delete all run history for this trigger."
        {...deleteFlow.dialogProps}
      />
    </>,
    <ListPagination
      page={page}
      param="triggersPage"
      aria-label="Triggers pages"
    />,
  );
}
