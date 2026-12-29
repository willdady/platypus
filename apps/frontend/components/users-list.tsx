"use client";

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatDate } from "@/lib/format-date";
import { Badge } from "@/components/ui/badge";
import { Users, Shield, KeyRound } from "lucide-react";
import { useEffect, useState } from "react";
import { useAuth, type User } from "@/components/auth-provider";
import { replaceSearchParam } from "@/lib/search-params";
import { joinUrl } from "@/lib/utils";
import { writeAt, type Serialized } from "@/lib/api-write";
import { useScopedSWR } from "@/hooks/use-scoped-swr";
import { useDeleteFlow } from "@/hooks/use-delete-flow";
import { useListParams } from "@/hooks/use-list-params";
import { ChangePasswordDialog } from "@/components/change-password-dialog";
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog";
import { EmptyCard } from "@/components/empty-card";
import {
  ListFooter,
  ListPagination,
  pageBounds,
  serverPage,
} from "@/components/list-pagination";
import {
  BadgeSkeleton,
  IconButtonSkeleton,
  SkeletonLine,
  TableSkeleton,
  UserCellSkeleton,
} from "@/components/list-skeletons";
import { TableList } from "@/components/table-list";
import { RowActionsMenu } from "@/components/row-actions-menu";
import { UserCell } from "@/components/user-cell";

// why: read as plain JSON, not through the auth client
export type ListedUser = Serialized<User>;

type ListUsersResponse = {
  users: ListedUser[];
  total: number;
};

const PAGE_SIZE = 25;
const PAGE_PARAM = "usersPage";

export function UsersList() {
  const { user: currentUser } = useAuth();
  const [changingPasswordUser, setChangingPasswordUser] =
    useState<ListedUser | null>(null);

  const { get } = useListParams(PAGE_PARAM);
  const requestedPage = Math.max(
    Number.parseInt(get(PAGE_PARAM) ?? "", 10) || 1,
    1,
  );
  const query = new URLSearchParams({
    limit: String(PAGE_SIZE),
    offset: String((requestedPage - 1) * PAGE_SIZE),
    // why: email is unique, so no account repeats or goes missing between pages
    sortBy: "email",
  });

  const { data, error, isLoading, mutate } = useScopedSWR<ListUsersResponse>(
    `auth/admin/list-users?${query.toString()}`,
    {},
    { keepPreviousData: true },
  );

  const { page, pageCount } = pageBounds(
    requestedPage,
    data?.total ?? 0,
    PAGE_SIZE,
  );
  const pastEnd = !!data && requestedPage > pageCount;

  // why: clamping the request during render loops when two cached pages disagree on the total
  useEffect(() => {
    if (pastEnd) {
      replaceSearchParam(PAGE_PARAM, page > 1 ? String(page) : null);
    }
  }, [pastEnd, page]);

  const deleteFlow = useDeleteFlow<ListedUser>({
    mutate,
    delete: (target, url) =>
      writeAt(joinUrl(url, "/auth/admin/remove-user"), {
        method: "POST",
        data: { userId: target.id },
        // why: better-auth's admin actions echo the browser's Origin
        headers: { Origin: window.location.origin },
      }),
  });

  const users = data?.users || [];
  const pageWindow = serverPage(users, page, pageCount, PAGE_SIZE);

  return (
    <>
      <TableList
        isLoading={(isLoading && !data) || pastEnd}
        data={data}
        error={error}
        subject="users"
        skeleton={
          <TableSkeleton
            tableClassName="min-w-[800px]"
            columns={[
              { header: "User", cell: <UserCellSkeleton /> },
              { header: "Role", cell: <BadgeSkeleton className="w-14" /> },
              { header: "Status", cell: <BadgeSkeleton /> },
              { header: "Created", cell: <SkeletonLine className="w-20" /> },
              {
                header: "Actions",
                className: "text-right",
                cell: (
                  <div className="flex justify-end">
                    <IconButtonSkeleton />
                  </div>
                ),
              },
            ]}
          />
        }
        empty={
          <EmptyCard
            icon={<Users />}
            title="No users yet"
            description="User accounts for this Platypus instance appear here when people accept an invitation or sign up."
          />
        }
        isEmpty={users.length === 0}
        onRetry={() => void mutate()}
      >
        <Table bordered className="min-w-[800px]">
          <TableHeader>
            <TableRow>
              <TableHead>User</TableHead>
              <TableHead>Role</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Created</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {users.map((user) => {
              const manageable =
                user.id !== currentUser?.id && user.role !== "admin";
              return (
                <TableRow key={user.id}>
                  <TableCell>
                    <UserCell name={user.name} email={user.email} />
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant={user.role === "admin" ? "default" : "secondary"}
                      className="capitalize"
                    >
                      {user.role === "admin" && <Shield className="size-3" />}
                      {user.role === "admin" ? "Super Admin" : "User"}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      {user.banned ? (
                        <Badge variant="destructive">Banned</Badge>
                      ) : user.emailVerified ? (
                        <Badge variant="success">Verified</Badge>
                      ) : (
                        <Badge variant="warning">Unverified</Badge>
                      )}
                    </div>
                  </TableCell>
                  <TableCell>
                    <span className="text-sm text-muted-foreground">
                      {formatDate(user.createdAt)}
                    </span>
                  </TableCell>
                  <TableCell className="text-right">
                    <RowActionsMenu
                      name={user.name}
                      actions={
                        manageable
                          ? [
                              {
                                label: "Change password",
                                icon: <KeyRound />,
                                onSelect: () => setChangingPasswordUser(user),
                              },
                            ]
                          : []
                      }
                      remove={
                        manageable
                          ? { onSelect: () => deleteFlow.request(user) }
                          : undefined
                      }
                    />
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </TableList>

      {pageCount > 1 && (
        <ListFooter
          className="mt-4"
          pagination={
            <ListPagination
              page={pageWindow}
              param={PAGE_PARAM}
              aria-label="Users pages"
            />
          }
        />
      )}

      {changingPasswordUser && (
        <ChangePasswordDialog
          user={changingPasswordUser}
          open={!!changingPasswordUser}
          onOpenChange={(open) => !open && setChangingPasswordUser(null)}
          onSuccess={() => {
            setChangingPasswordUser(null);
            void mutate();
          }}
        />
      )}

      {deleteFlow.target && (
        <DeleteConfirmDialog
          noun="user"
          name={deleteFlow.target.name}
          consequence={
            <>
              Their email is {deleteFlow.target.email}, and all of their data is
              removed from the system. Any Workspace they own is deleted too,
              stopping any running Session reply, Trigger run or A2A task in it
              first.
            </>
          }
          requireTypedConfirmation
          confirmLabel="Delete user"
          {...deleteFlow.dialogProps}
        />
      )}
    </>
  );
}
