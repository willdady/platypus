"use client";

import Link from "next/link";
import { useParams, usePathname, useRouter } from "next/navigation";
import { useSWRConfig } from "swr";
import {
  chatListEntity,
  matchesCollection,
  writeEntity,
  type Serialized,
} from "@/lib/api-write";
import type { ChatListItem } from "@platypus/schemas";
import { chatLabel } from "@/lib/chat-label";
import { useAuth, useBackendUrl } from "@/components/auth-provider";
import { canChangeChat } from "@/lib/authorization";
import { useCanConfigureWorkspaceResource } from "@/hooks/use-can-configure-workspace-resource";
import { useScopedSWR } from "@/hooks/use-scoped-swr";
import { useDeleteFlow } from "@/hooks/use-delete-flow";
import { useHasNoProviders } from "@/hooks/use-has-no-providers";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSkeleton,
  SidebarSeparator,
  useSidebar,
} from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { LoadingRegion } from "@/components/list-skeletons";
import { ListError } from "@/components/list-state";
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useState, useRef } from "react";
import {
  BotMessageSquare,
  EllipsisVertical,
  Trash2,
  ClockFading,
  CalendarDays,
  Loader2,
  Network,
} from "lucide-react";
import { useIsMobile } from "@/hooks/use-mobile";
import {
  activeChatIdFromPathname,
  chatListPoll,
  type WatchedChat,
} from "@/lib/chat-list-poll";
import { workspaceRoutes } from "@/lib/routes";
import { WorkspaceSheetNavigation } from "@/components/workspace-sheet-navigation";

export function AppSidebar() {
  const { orgId, workspaceId } = useParams<{
    orgId: string;
    workspaceId: string;
  }>();
  const backendUrl = useBackendUrl();
  const { ownsWorkspace } = useAuth();
  const canChange = canChangeChat(ownsWorkspace);
  const isMobile = useIsMobile();
  const { setOpenMobile } = useSidebar();
  const closeSheet = () => setOpenMobile(false);

  const routes = workspaceRoutes(orgId, workspaceId);
  const scope = { orgId, workspaceId };

  const pathname = usePathname();
  const router = useRouter();

  const { mutate } = useSWRConfig();

  const activeChatId = activeChatIdFromPathname(pathname, orgId, workspaceId);
  const watchedChatsRef = useRef<WatchedChat[]>([]);

  const revalidateChatList = () =>
    mutate((key: unknown) =>
      matchesCollection(key, backendUrl, chatListEntity(), scope),
    );

  const {
    data: chatData,
    error: chatListError,
    isLoading: isChatListLoading,
  } = useScopedSWR<{
    results: ChatListItem[];
  }>(chatListEntity({ limit: 100 }), scope, {
    // why: SWR arms this on every render and fetch, which is when the watched set changes
    refreshInterval: (latest) => {
      const { watched, intervalMs } = chatListPoll({
        watched: watchedChatsRef.current,
        listed: latest?.results,
        activeChatId,
        now: Date.now(),
      });
      watchedChatsRef.current = watched;
      return intervalMs;
    },
  });

  const hasNoProviders = useHasNoProviders(scope);
  const canAddProvider = useCanConfigureWorkspaceResource("provider");

  const chatListScopeKey = `${orgId}/${workspaceId}`;
  const [settledChatList, setSettledChatList] = useState<{
    scopeKey: string;
    data: { results: Serialized<ChatListItem>[] };
  } | null>(null);
  if (chatData && settledChatList?.data !== chatData) {
    setSettledChatList({
      scopeKey: chatListScopeKey,
      data: chatData,
    });
  }
  // why: only a failure with no data for the current query replaces the list
  const showChatListError = Boolean(chatListError && !chatData);
  const shownChatList =
    !showChatListError && settledChatList?.scopeKey === chatListScopeKey
      ? settledChatList
      : null;

  const chats = shownChatList?.data.results ?? [];

  const now = new Date();
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

  const last7Days = chats.filter(
    (chat) => new Date(chat.createdAt) >= sevenDaysAgo,
  );
  const other = chats.filter((chat) => new Date(chat.createdAt) < sevenDaysAgo);

  const hasRecent = last7Days.length > 0;

  const chatGroups = [
    ...(hasRecent
      ? [{ label: "Last 7 days", chats: last7Days, icon: ClockFading }]
      : []),
    {
      label: hasRecent ? "Other" : "Chats",
      chats: hasRecent ? other : chats,
      icon: CalendarDays,
    },
  ].filter((group) => group.chats.length > 0);

  const chatDelete = useDeleteFlow<Serialized<ChatListItem>>({
    delete: (chat) => writeEntity(backendUrl, "chat", scope, { id: chat.id }),
    mutate: revalidateChatList,
    onSuccess: (chat) => {
      if (pathname.startsWith(routes.chat.detail(chat.id))) {
        router.push(routes.chat.root);
      }
    },
  });

  return (
    <>
      <Sidebar className="group-data-[state=expanded]:left-(--workspace-rail-width)">
        {isMobile && (
          <WorkspaceSheetNavigation
            orgId={orgId}
            workspaceId={workspaceId}
            onNavigate={closeSheet}
          />
        )}
        <nav aria-label="Chats" className="flex min-h-0 flex-1 flex-col">
          <SidebarHeader>
            <SidebarMenu>
              <SidebarMenuItem>
                {hasNoProviders ? (
                  // why: a disabled button fires no pointer or focus events, so the span opens it
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span
                        tabIndex={0}
                        data-testid="new-chat-hint"
                        className="block"
                      >
                        <Button disabled className="w-full">
                          <BotMessageSquare /> New chat
                        </Button>
                      </span>
                    </TooltipTrigger>
                    <TooltipContent>
                      {canAddProvider
                        ? "Add a provider to start a chat"
                        : "Ask an organization admin to add a provider"}
                    </TooltipContent>
                  </Tooltip>
                ) : (
                  <Button asChild className="w-full">
                    <Link href={routes.chat.root} onClick={closeSheet}>
                      <BotMessageSquare /> New chat
                    </Link>
                  </Button>
                )}
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarHeader>
          <SidebarSeparator className="mx-0" />
          <div className="relative min-h-0 flex flex-col flex-1 overflow-hidden">
            <SidebarContent className="pb-16">
              {showChatListError && (
                <div className="p-2">
                  <ListError
                    error={chatListError}
                    subject="chats"
                    onRetry={() => void revalidateChatList()}
                  />
                </div>
              )}
              {!showChatListError && !shownChatList && isChatListLoading && (
                <ChatHistorySkeleton />
              )}
              {chatGroups.map((group) => (
                <SidebarGroup key={group.label}>
                  <SidebarGroupLabel>
                    <group.icon className="mr-2 size-4" />
                    {group.label}
                  </SidebarGroupLabel>
                  <SidebarGroupContent>
                    <SidebarMenu>
                      {group.chats.map((chat) => {
                        const label = chatLabel(chat);
                        return (
                          <SidebarMenuItem key={chat.id}>
                            <div className="flex items-center justify-between w-full">
                              <SidebarMenuButton
                                asChild
                                isActive={pathname.startsWith(
                                  routes.chat.detail(chat.id),
                                )}
                              >
                                <Link
                                  href={routes.chat.detail(chat.id)}
                                  onClick={closeSheet}
                                >
                                  {chat.status === "running" && (
                                    <Loader2
                                      className="size-3 shrink-0 animate-spin text-muted-foreground"
                                      aria-label="Run in progress"
                                    />
                                  )}
                                  {chat.a2aClientName && (
                                    <Network
                                      className="size-3 shrink-0 text-muted-foreground"
                                      role="img"
                                      aria-label={`Over A2A from ${chat.a2aClientName}`}
                                    >
                                      <title>{`Over A2A from ${chat.a2aClientName}`}</title>
                                    </Network>
                                  )}
                                  <p className="truncate">{label}</p>
                                </Link>
                              </SidebarMenuButton>
                              {canChange && (
                                <DropdownMenu modal={false}>
                                  <DropdownMenuTrigger asChild>
                                    <SidebarMenuAction
                                      className="text-muted-foreground"
                                      aria-label={`Actions for ${label}`}
                                    >
                                      <EllipsisVertical className="size-4" />
                                    </SidebarMenuAction>
                                  </DropdownMenuTrigger>
                                  <DropdownMenuContent
                                    className="max-w-3xs"
                                    side="right"
                                    align="start"
                                  >
                                    <DropdownMenuItem
                                      variant="destructive"
                                      onSelect={() => chatDelete.request(chat)}
                                    >
                                      <Trash2 className="size-4" /> Delete
                                    </DropdownMenuItem>
                                  </DropdownMenuContent>
                                </DropdownMenu>
                              )}
                            </div>
                          </SidebarMenuItem>
                        );
                      })}
                    </SidebarMenu>
                  </SidebarGroupContent>
                </SidebarGroup>
              ))}
            </SidebarContent>
            <div className="pointer-events-none absolute bottom-0 left-0 right-0 h-16 bg-gradient-to-t from-sidebar to-transparent" />
          </div>
        </nav>
      </Sidebar>

      <DeleteConfirmDialog
        noun="chat"
        name={chatDelete.target ? chatLabel(chatDelete.target) : undefined}
        {...chatDelete.dialogProps}
      />
    </>
  );
}

function ChatHistorySkeleton() {
  return (
    <LoadingRegion label="Loading chats">
      <SidebarGroup>
        <SidebarGroupLabel>
          <Skeleton className="mr-2 size-4" />
          <Skeleton className="h-3 w-20" />
        </SidebarGroupLabel>
        <SidebarGroupContent>
          <SidebarMenu>
            {Array.from({ length: 5 }, (_, i) => (
              <SidebarMenuItem key={i}>
                <SidebarMenuSkeleton />
              </SidebarMenuItem>
            ))}
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>
    </LoadingRegion>
  );
}
