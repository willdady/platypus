import { and, eq } from "drizzle-orm";
import {
  workspaceAgentHidden as hiddenTable,
  workspaceAgentPin as pinTable,
} from "../db/schema.ts";

export const agentPinWhere = (workspaceId: string, agentId: string) =>
  and(eq(pinTable.workspaceId, workspaceId), eq(pinTable.agentId, agentId));

export const agentHiddenWhere = (workspaceId: string, agentId: string) =>
  and(
    eq(hiddenTable.workspaceId, workspaceId),
    eq(hiddenTable.agentId, agentId),
  );
