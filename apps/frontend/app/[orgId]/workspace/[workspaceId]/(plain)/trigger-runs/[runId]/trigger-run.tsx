"use client";

import { use, useEffect, useMemo } from "react";
import { useRouter } from "next/navigation";
import { useTriggerRunDetail } from "@/hooks/use-trigger-run-detail";
import { TriggerRunRow } from "@/components/trigger-run-row";
import { FetchErrorNotice } from "@/components/fetch-error-notice";
import { TriggerRunRowSkeleton } from "@/components/trigger-run-row-skeleton";
import { LoadingRegion } from "@/components/list-skeletons";
import { PageHeader } from "@/components/page-header";
import { workspaceRoutes } from "@/lib/routes";

export const RUN_DETAIL_ERROR_NOTICE =
  "This run could not be read. It may have been pruned by the trigger's Max runs to keep, or it belongs to another workspace.";

function TriggerRunDetailPage({
  params,
}: {
  params: Promise<{ orgId: string; workspaceId: string; runId: string }>;
}) {
  const { orgId, workspaceId, runId } = use(params);
  const scope = useMemo(() => ({ orgId, workspaceId }), [orgId, workspaceId]);
  const router = useRouter();
  const { data, error, mutate } = useTriggerRunDetail(scope, runId);
  const hasSession = data?.run.hasSession === true;
  const sessionHref = workspaceRoutes(orgId, workspaceId).sessions.detail(
    runId,
  );

  useEffect(() => {
    if (hasSession) router.replace(sessionHref);
  }, [hasSession, router, sessionHref]);

  return (
    <div className="flex justify-center py-8">
      <div className="w-full px-4 md:px-8 xl:w-4/5 max-w-4xl">
        <PageHeader title="Trigger run" />

        {error && !data ? (
          <FetchErrorNotice
            error={error}
            subject="run"
            description={RUN_DETAIL_ERROR_NOTICE}
            backHref={workspaceRoutes(orgId, workspaceId).triggerRuns.root}
            backLabel="Trigger runs"
            onRetry={() => void mutate()}
          />
        ) : data ? (
          hasSession ? (
            <LoadingRegion
              label="Opening trigger run Session"
              className="flex flex-col gap-6"
            >
              <div className="border rounded-lg">
                <TriggerRunRowSkeleton />
              </div>
            </LoadingRegion>
          ) : (
            <div className="border rounded-lg">
              <TriggerRunRow
                run={data.run}
                orgId={orgId}
                workspaceId={workspaceId}
                linkToDetail={false}
              />
            </div>
          )
        ) : (
          <LoadingRegion
            label="Loading trigger run"
            className="flex flex-col gap-6"
          >
            <div className="border rounded-lg">
              <TriggerRunRowSkeleton />
            </div>
          </LoadingRegion>
        )}
      </div>
    </div>
  );
}

export default TriggerRunDetailPage;
