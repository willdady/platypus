"use client";

import { use, useCallback } from "react";
import { useListParams } from "@/hooks/use-list-params";
import { useScopedList } from "@/hooks/use-scoped-list";
import { useRevalidateOnRestore } from "@/hooks/use-revalidate-on-restore";
import { scopedUrl, triggerListEntity, type Serialized } from "@/lib/api-write";
import useSWRInfinite from "swr/infinite";
import { History, TriangleAlert } from "lucide-react";
import {
  triggerRunStatusSchema,
  TRIGGER_RUN_STATUS_LABELS,
  type Trigger,
  type TriggerRunWithTriggerList,
} from "@platypus/schemas";
import { TriggerRunRow } from "@/components/trigger-run-row";
import { Button } from "@/components/ui/button";
import { EmptyCard } from "@/components/empty-card";
import { ReadErrorAlert } from "@/components/read-error-alert";
import { ListState } from "@/components/list-state";
import { ListToolbar } from "@/components/list-toolbar";
import { ALL } from "@/lib/search-params";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { TriggerRunRowSkeleton } from "@/components/trigger-run-row-skeleton";
import { LoadingRegion } from "@/components/list-skeletons";
import { useAuth, useBackendUrl } from "@/components/auth-provider";
import { fetcher } from "@/lib/utils";
import { PageHeader } from "@/components/page-header";

// why: the endpoint caps a page at 100 and runs are pruned, so offset paging is enough
const PAGE_SIZE = 50;

type RunPage = Serialized<TriggerRunWithTriggerList>;

function TriggerRunsPage({
  params,
}: {
  params: Promise<{ orgId: string; workspaceId: string }>;
}) {
  const { orgId, workspaceId } = use(params);

  const { user } = useAuth();
  const backendUrl = useBackendUrl();
  const { get, set } = useListParams();

  const triggerFilter = get("triggerId") ?? "";
  const statusFilter = get("status") ?? "";
  const isFiltered = Boolean(triggerFilter || statusFilter);

  const {
    data: triggersData,
    results: triggers,
    error: triggersError,
    mutate: mutateTriggers,
  } = useScopedList<Trigger>(
    triggerListEntity({ includeFired: true }),
    { orgId, workspaceId },
  );
  const triggersFailed = Boolean(triggersError && !triggersData);

  const getKey = useCallback(
    (index: number, previous: RunPage | null) => {
      if (!backendUrl || !user) return null;
      if (previous && previous.results.length < PAGE_SIZE) return null;
      const query = new URLSearchParams({
        limit: String(PAGE_SIZE),
        offset: String(index * PAGE_SIZE),
      });
      if (triggerFilter) query.set("triggerId", triggerFilter);
      if (statusFilter) query.set("status", statusFilter);
      // why: useSWRInfinite owns its keys; scopedUrl still supplies the path shape
      return scopedUrl(backendUrl, `trigger-runs?${query.toString()}`, {
        orgId,
        workspaceId,
      });
    },
    [backendUrl, user, orgId, workspaceId, triggerFilter, statusFilter],
  );

  const { data, error, size, setSize, isLoading, mutate } = useSWRInfinite<
    RunPage,
    unknown
  >(getKey, fetcher, {
    refreshInterval: 10000,
    refreshWhenHidden: false,
    revalidateAll: true,
  });

  useRevalidateOnRestore(() => void mutate());

  const runs = data?.flatMap((page) => page.results) ?? [];
  const lastPage = data?.[data.length - 1];
  const hasMore = lastPage ? lastPage.results.length === PAGE_SIZE : false;
  const isLoadingMore =
    isLoading ||
    (size > 0 && data !== undefined && data[size - 1] === undefined);

  const unlistedTrigger =
    triggerFilter && !triggers.some((trigger) => trigger.id === triggerFilter)
      ? {
          id: triggerFilter,
          name: runs[0]?.triggerName ?? "Selected trigger",
        }
      : null;

  const setFilter = (key: "triggerId" | "status", value: string) =>
    set(key, value === ALL ? null : value);

  const clearFilters = () => {
    set("triggerId", null);
    set("status", null);
  };

  return (
    <div className="flex justify-center py-8">
      <div className="w-full px-4 md:px-8 xl:w-4/5 max-w-4xl">
        <PageHeader
          title="Trigger runs"
          description="Recent runs from every trigger in this workspace, newest first."
        />

        {triggersFailed && (
          <div className="mb-4">
            <ReadErrorAlert
              error={triggersError}
              subject="triggers"
              onRetry={() => void mutateTriggers()}
            />
          </div>
        )}

        <div className="mb-4">
          <ListToolbar>
            <Select
              value={triggerFilter || ALL}
              onValueChange={(value) => setFilter("triggerId", value)}
            >
              <SelectTrigger className="w-56" aria-label="Filter by trigger">
                <SelectValue placeholder="All triggers" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All triggers</SelectItem>
                {unlistedTrigger && (
                  <SelectItem value={unlistedTrigger.id}>
                    {unlistedTrigger.name}
                  </SelectItem>
                )}
                {triggers.map((trigger) => (
                  <SelectItem key={trigger.id} value={trigger.id}>
                    {trigger.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select
              value={statusFilter || ALL}
              onValueChange={(value) => setFilter("status", value)}
            >
              <SelectTrigger className="w-40" aria-label="Filter by status">
                <SelectValue placeholder="All statuses" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All statuses</SelectItem>
                {triggerRunStatusSchema.options.map((status) => (
                  <SelectItem key={status} value={status}>
                    {TRIGGER_RUN_STATUS_LABELS[status]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </ListToolbar>
        </div>

        {!data && !error ? (
          <LoadingRegion
            label="Loading trigger runs"
            className="border rounded-lg divide-y"
          >
            {Array.from({ length: 3 }).map((_, i) => (
              <TriggerRunRowSkeleton key={i} />
            ))}
          </LoadingRegion>
        ) : error && runs.length === 0 ? (
          <EmptyCard
            icon={<TriangleAlert />}
            title="Couldn't load runs"
            description={
              isFiltered
                ? "The list could not be read. Clearing the filters may fix it."
                : "The list could not be read. Try again in a moment."
            }
            action={
              <>
                <Button onClick={() => void mutate()}>Retry</Button>
                {isFiltered && (
                  <Button variant="outline" onClick={clearFilters}>
                    Clear filters
                  </Button>
                )}
              </>
            }
          />
        ) : runs.length === 0 ? (
          isFiltered ? (
            <ListState
              variant="empty"
              action={
                <Button variant="outline" onClick={clearFilters}>
                  Clear filters
                </Button>
              }
            >
              No runs match these filters.
            </ListState>
          ) : (
            <EmptyCard
              icon={<History />}
              title="No runs yet"
              description="Runs appear here as the triggers in this workspace fire."
            />
          )
        ) : (
          <>
            <div className="border rounded-lg divide-y">
              {runs.map((run) => (
                <TriggerRunRow
                  key={run.id}
                  run={run}
                  orgId={orgId}
                  workspaceId={workspaceId}
                />
              ))}
            </div>
            {hasMore && (
              <div className="flex justify-center mt-4">
                <Button
                  variant="outline"
                  disabled={isLoadingMore}
                  onClick={() => setSize((current) => current + 1)}
                >
                  Load more
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export default TriggerRunsPage;
