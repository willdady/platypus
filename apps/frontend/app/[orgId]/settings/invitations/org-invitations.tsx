"use client";

import { useState } from "react";
import { useParams } from "next/navigation";
import { InvitationForm } from "@/components/invitation-form";
import { EmptyCard } from "@/components/empty-card";
import { writeEntity, type Serialized } from "@/lib/api-write";
import {
  type Invitation,
  type InvitationListItem,
  type Blueprint,
} from "@platypus/schemas";
import { Mail, Copy } from "lucide-react";
import { copyInvitationLink } from "@/lib/invitation-link";
import { InvitationLinkDialog } from "@/components/invitation-link-dialog";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { Button } from "@/components/ui/button";
import { useScopedList } from "@/hooks/use-scoped-list";
import { formatDate } from "@/lib/format-date";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog";
import {
  BadgeSkeleton,
  IconButtonSkeleton,
  SkeletonLine,
  TableSkeleton,
} from "@/components/list-skeletons";
import { TableList } from "@/components/table-list";
import { RowActionsMenu } from "@/components/row-actions-menu";
import { useDeleteFlow } from "@/hooks/use-delete-flow";
import { OrganizationName } from "@/components/organization-name";
import { PageHeader } from "@/components/page-header";
import { SettingsSectionHeading } from "@/components/settings-section-heading";

function BlueprintNames({ names }: { names: string }) {
  return (
    <div className="max-w-48 truncate" title={names}>
      {names}
    </div>
  );
}

function OrgInvitationsPage() {
  const { orgId } = useParams<{ orgId: string }>();
  const [createdInvitation, setCreatedInvitation] =
    useState<Serialized<Invitation> | null>(null);
  const {
    data,
    results: invitations,
    error,
    mutate,
    isLoading,
  } = useScopedList<InvitationListItem>("invitations", { orgId });
  const { results: blueprints } = useScopedList<Blueprint>("blueprints", {
    orgId,
  });
  const blueprintNameById = new Map(blueprints.map((b) => [b.id, b.name]));

  const invitationDelete = useDeleteFlow<Serialized<InvitationListItem>>({
    delete: (invite, backendUrl) =>
      writeEntity(backendUrl, "invitations", { orgId }, { id: invite.id }),
    mutate,
  });

  const getStatusBadge = (status: string) => {
    switch (status) {
      case "pending":
        return <Badge variant="warning">Pending</Badge>;
      case "accepted":
        return <Badge variant="success">Accepted</Badge>;
      case "declined":
        return <Badge variant="secondary">Declined</Badge>;
      case "expired":
        return <Badge variant="outline">Expired</Badge>;
      default:
        return <Badge variant="outline">{status}</Badge>;
    }
  };

  return (
    <div className="flex flex-col gap-8">
      <div>
        <PageHeader
          title="Invitations"
          description={
            <>
              Manage invitations for users to join{" "}
              <OrganizationName orgId={orgId} />.
            </>
          }
        />
        <InvitationForm
          orgId={orgId}
          onSuccess={(invitation) => {
            setCreatedInvitation(invitation);
            void mutate();
          }}
        />
      </div>

      <div>
        <SettingsSectionHeading>
          Pending and past invitations
        </SettingsSectionHeading>
        <TableList
          isLoading={isLoading}
          data={data}
          error={error}
          subject="invitations"
          skeleton={
            <TableSkeleton
              tableClassName="min-w-[600px]"
              columns={[
                { header: "Email", cell: <SkeletonLine className="w-44" /> },
                {
                  header: "Workspace",
                  cell: <SkeletonLine className="w-24" />,
                },
                {
                  header: "Blueprints",
                  cell: <SkeletonLine className="w-20" />,
                },
                { header: "Status", cell: <BadgeSkeleton /> },
                { header: "Expires", cell: <SkeletonLine className="w-20" /> },
                {
                  header: "Actions",
                  className: "text-right",
                  cell: (
                    <div className="flex justify-end gap-1">
                      <IconButtonSkeleton />
                      <IconButtonSkeleton />
                    </div>
                  ),
                },
              ]}
            />
          }
          empty={
            <EmptyCard
              icon={<Mail />}
              title="No invitations yet"
              description="Invitations you create with the form above appear here with their status."
            />
          }
          isEmpty={invitations.length === 0}
          onRetry={() => mutate()}
        >
          <Table bordered className="min-w-[600px]">
            <TableHeader>
              <TableRow>
                <TableHead>Email</TableHead>
                <TableHead>Workspace</TableHead>
                <TableHead>Blueprints</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Expires</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {invitations.map((invite) => (
                <TableRow key={invite.id}>
                  <TableCell>
                    <div className="max-w-64 truncate" title={invite.email}>
                      {invite.email}
                    </div>
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {invite.workspaceName ? (
                      <div
                        className="max-w-48 truncate"
                        title={invite.workspaceName}
                      >
                        {invite.workspaceName}
                      </div>
                    ) : (
                      <span className="italic">Member&apos;s name</span>
                    )}
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {invite.blueprintIds && invite.blueprintIds.length > 0 ? (
                      <BlueprintNames
                        names={invite.blueprintIds
                          .map((id) => blueprintNameById.get(id) ?? id)
                          .join(", ")}
                      />
                    ) : (
                      <span className="italic">None</span>
                    )}
                  </TableCell>
                  <TableCell>{getStatusBadge(invite.status)}</TableCell>
                  <TableCell className="text-muted-foreground">
                    {formatDate(invite.expiresAt)}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex items-center justify-end gap-1">
                      {invite.status === "pending" && (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              aria-label={`Copy invitation link for ${invite.email}`}
                              onClick={() =>
                                void copyInvitationLink(invite.token)
                              }
                            >
                              <Copy />
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent>Copy invitation link</TooltipContent>
                        </Tooltip>
                      )}
                      <RowActionsMenu
                        name={invite.email}
                        remove={{
                          onSelect: () => invitationDelete.request(invite),
                        }}
                      />
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableList>
      </div>

      <DeleteConfirmDialog
        noun="invitation"
        name={invitationDelete.target?.email}
        {...invitationDelete.dialogProps}
      />

      <InvitationLinkDialog
        invitation={createdInvitation}
        onOpenChange={(open) => {
          if (!open) setCreatedInvitation(null);
        }}
        onCloseAutoFocus={(event) => {
          // why: the submit button that opened it is disabled by then
          event.preventDefault();
          document.getElementById("email")?.focus({ preventScroll: true });
        }}
      />
    </div>
  );
}

export default OrgInvitationsPage;
