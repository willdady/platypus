import { describe, expect, it } from "vitest";
import type { Tx } from "../index.ts";
import type { Database } from "./transaction.ts";
import { afterCommit, transactionWithFollowUp } from "./transaction.ts";
import { enqueueA2aPushes, enqueueWebhookEvents } from "../services/outbox.ts";
import { debounceTriggerExecution } from "../services/event-trigger-debounce.ts";
import {
  dispatchEvent,
  dispatchWebhookEvent,
} from "../services/event-dispatch.ts";
import { announceTriggerRunsEnded } from "../services/trigger-run-announce.ts";
import { triggerRunsEnded } from "../services/trigger-run-lifecycle.ts";
import {
  createNotification,
  createPlatypusNotification,
  deleteNotification,
  markAllRead,
  markRead,
  updateNotification,
} from "../services/notification.ts";
import { applyWorkspaceTransfer } from "../services/workspace-transfer.ts";
import { endTurnIn } from "../services/a2a-task-lifecycle.ts";

declare const plainTransaction: Tx;
declare const plainDatabase: Database;
declare const orgId: string;
declare const workspaceId: string;
declare const webhookInput: Parameters<typeof enqueueWebhookEvents>[1];
declare const a2aTask: Parameters<typeof enqueueA2aPushes>[1];
declare const debounceInput: Parameters<typeof debounceTriggerExecution>[1];
declare const eventPayload: Parameters<typeof dispatchEvent>[3];
declare const webhookPayload: Parameters<typeof dispatchWebhookEvent>[3];
declare const endedRuns: Parameters<typeof announceTriggerRunsEnded>[1];
declare const endingRuns: Parameters<typeof triggerRunsEnded>[1];
declare const notificationContext: Parameters<typeof createNotification>[1];
declare const notificationData: Parameters<typeof createNotification>[2];
declare const platypusNotificationData: Parameters<
  typeof createPlatypusNotification
>[1];
declare const updateData: Parameters<typeof updateNotification>[3];
declare const markReadContext: Parameters<typeof markRead>[1];
declare const markAllReadContext: Parameters<typeof markAllRead>[1];
declare const transferInput: Parameters<typeof applyWorkspaceTransfer>[1];

const typeChecks = async () => {
  // @ts-expect-error a plain Tx is not a follow-up transaction
  await transactionWithFollowUp(plainTransaction, async () => {});
  // @ts-expect-error a plain Tx is not a follow-up transaction
  afterCommit(plainTransaction, () => {});
  // @ts-expect-error the database handle is not a follow-up transaction
  afterCommit(plainDatabase, () => {});
  // @ts-expect-error a plain Tx cannot queue outbox work
  await enqueueWebhookEvents(plainTransaction, webhookInput);
  // @ts-expect-error a plain Tx cannot queue outbox work
  await enqueueA2aPushes(plainTransaction, a2aTask);
  // @ts-expect-error a plain Tx cannot debounce an event Trigger
  await debounceTriggerExecution(plainTransaction, debounceInput);
  // @ts-expect-error the database handle cannot debounce an event Trigger
  await debounceTriggerExecution(plainDatabase, debounceInput);
  // @ts-expect-error a plain Tx cannot dispatch events
  await dispatchEvent(plainTransaction, orgId, workspaceId, eventPayload);
  await dispatchWebhookEvent(
    // @ts-expect-error a plain Tx cannot dispatch webhook events
    plainTransaction,
    orgId,
    workspaceId,
    webhookPayload,
  );
  // @ts-expect-error a plain Tx cannot announce Trigger runs
  await announceTriggerRunsEnded(plainTransaction, endedRuns);
  // @ts-expect-error a plain Tx cannot end Trigger runs
  await triggerRunsEnded(plainTransaction, endingRuns);
  await createNotification(
    // @ts-expect-error a plain Tx cannot write a dispatching Notification
    plainTransaction,
    notificationContext,
    notificationData,
  );
  // @ts-expect-error a plain Tx cannot write a Platypus Notification
  await createPlatypusNotification(plainTransaction, platypusNotificationData);
  await updateNotification(
    // @ts-expect-error a plain Tx cannot update a Notification
    plainTransaction,
    notificationContext,
    "id",
    updateData,
  );
  // @ts-expect-error a plain Tx cannot delete a Notification
  await deleteNotification(plainTransaction, notificationContext, "id");
  // @ts-expect-error a plain Tx cannot mark a Notification read
  await markRead(plainTransaction, markReadContext, "id", "user-1");
  // @ts-expect-error a plain Tx cannot mark Notifications read
  await markAllRead(plainTransaction, markAllReadContext, "user-1");
  // @ts-expect-error a plain Tx cannot transfer a Workspace
  await applyWorkspaceTransfer(plainTransaction, transferInput);
  // @ts-expect-error a plain Tx cannot record an A2A Task end
  await endTurnIn(plainTransaction, "session-1", "turn-1", "succeeded");
};
void typeChecks;

describe("follow-up transaction types", () => {
  it("has compile-time assertions enforced by typecheck", () => {
    expect(typeof typeChecks).toBe("function");
  });
});
