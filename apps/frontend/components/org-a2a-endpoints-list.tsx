"use client";

import { Fragment } from "react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { ArchivedBadge } from "@/components/archived-badge";
import { DisabledBadge } from "@/components/disabled-badge";
import { EmptyCard } from "@/components/empty-card";
import { Network } from "lucide-react";
import { useScopedList } from "@/hooks/use-scoped-list";
import type { Serialized } from "@/lib/api-write";
import type { OrgA2aEndpoint } from "@platypus/schemas";
import { formatDate } from "@/lib/format-date";
import { TokenCells, TokenDate } from "@/components/bearer-token";
import { TableList } from "@/components/table-list";
import { RowActionsMenu } from "@/components/row-actions-menu";
import {
  OVERSIGHT_TABLE_CLASS,
  OversightTableSkeleton,
  oversightColumns,
  WorkspaceOwnerCell,
} from "@/components/org-token-oversight";
import { useOrgRevoke } from "@/hooks/use-org-revoke";

type RevokeTarget = {
  endpoint: Serialized<OrgA2aEndpoint>;
  token?: Serialized<OrgA2aEndpoint>["tokens"][number];
};

export function OrgA2aEndpointsList({ orgId }: { orgId: string }) {
  const scope = { orgId };
  const {
    data,
    results: endpoints,
    error,
    isLoading,
    mutate,
  } = useScopedList<OrgA2aEndpoint>("a2a/endpoints", scope);

  const revoke = useOrgRevoke<RevokeTarget>({
    entity: "a2a/endpoints",
    scope,
    mutate,
    revokeFor: ({ endpoint, token }) => ({
      path: token ? `/${endpoint.id}/tokens/${token.id}` : `/${endpoint.id}`,
      tokenCreatedAt: token?.tokenCreatedAt,
    }),
  });

  const owner = revoke.target?.endpoint.ownerName ?? "the workspace owner";

  return (
    <>
      <TableList
        isLoading={isLoading}
        data={data}
        error={error}
        subject="A2A endpoints"
        skeleton={<OversightTableSkeleton firstHeader="Endpoint" />}
        empty={
          <EmptyCard
            icon={<Network />}
            title="No A2A endpoints configured"
            description="A2A endpoints let outside agents and apps talk to an Agent in a Workspace. A Workspace Owner creates one in Workspace settings."
          />
        }
        isEmpty={endpoints.length === 0}
        onRetry={() => void mutate()}
      >
        <Table bordered className={OVERSIGHT_TABLE_CLASS}>
          <TableHeader>
            <TableRow>
              {oversightColumns("Endpoint").map((header) => (
                <TableHead key={header}>{header}</TableHead>
              ))}
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {endpoints.map((endpoint) => (
              <Fragment key={endpoint.id}>
                <TableRow>
                  <TableCell>
                    <div className="flex flex-col">
                      <div className="flex max-w-52 flex-wrap items-center gap-x-2 gap-y-1">
                        <span
                          className="truncate font-medium"
                          title={endpoint.name}
                        >
                          {endpoint.name}
                        </span>
                        {!endpoint.enabled && <DisabledBadge />}
                        {endpoint.agentArchived && (
                          <ArchivedBadge label="Agent archived" />
                        )}
                      </div>
                      <span
                        className="max-w-52 truncate text-xs text-muted-foreground"
                        title={endpoint.agentName}
                      >
                        Agent: {endpoint.agentName}
                      </span>
                    </div>
                  </TableCell>
                  <WorkspaceOwnerCell
                    workspaceName={endpoint.workspaceName}
                    ownerName={endpoint.ownerName}
                  />
                  <TableCell>{formatDate(endpoint.createdAt)}</TableCell>
                  <TableCell colSpan={3} />
                  <TableCell className="text-right">
                    <RowActionsMenu
                      name={endpoint.name}
                      remove={{
                        onSelect: () => revoke.request({ endpoint }),
                        label: "Revoke endpoint",
                      }}
                    />
                  </TableCell>
                </TableRow>
                {endpoint.tokens.map((token) => (
                  <TableRow key={token.id}>
                    <TableCell className="pl-8">
                      <div className="max-w-48 truncate" title={token.name}>
                        <span className="text-muted-foreground">Token: </span>
                        {token.name}
                      </div>
                    </TableCell>
                    <TableCell />
                    <TableCell>
                      <TokenDate value={token.createdAt} />
                    </TableCell>
                    <TokenCells token={token} />
                    <TableCell className="text-right">
                      <RowActionsMenu
                        name={token.name}
                        remove={{
                          onSelect: () => revoke.request({ endpoint, token }),
                          label: "Revoke token",
                        }}
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </Fragment>
            ))}
          </TableBody>
        </Table>
      </TableList>

      <ConfirmDialog
        title={revoke.target?.token ? "Revoke token" : "Revoke endpoint"}
        description={
          revoke.target?.token
            ? `Calls with the token "${revoke.target.token.name}" are refused from now on, and ${owner} gets a notification. The endpoint's other tokens keep working, and the owner can issue a new token.`
            : `The endpoint "${revoke.target?.endpoint.name}" is deleted with all of its tokens, so its URL stops working. Its sessions are kept, and ${owner} gets a notification. To stop the workspace having endpoints for good, change the organization's A2A setting.`
        }
        confirmLabel={revoke.target?.token ? "Revoke token" : "Revoke endpoint"}
        confirmVariant="destructive"
        {...revoke.dialogProps}
      />
    </>
  );
}
