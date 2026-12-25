-- The `memory` Tool set is gone (#2545). An Agent still granting it would hit
-- an MCP lookup every turn and fail the Shared Agent reference check.
-- jsonb `-` drops every matching element and keeps the rest in order.
UPDATE "agent"
SET "tool_set_ids" = "tool_set_ids" - 'memory'
WHERE "tool_set_ids" ? 'memory';--> statement-breakpoint
ALTER TABLE "workspace" DROP COLUMN "max_daily_summaries";
