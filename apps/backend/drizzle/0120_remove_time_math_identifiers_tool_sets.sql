-- The Time, Math Conversions and Identifiers Tool sets are gone (#2684). The
-- time tools are on every run without a Tool set, and the other two have no
-- replacement. jsonb `-` drops every matching element and keeps the rest in
-- order, so each Agent keeps every other grant unchanged.
UPDATE "agent"
SET "tool_set_ids" = "tool_set_ids" - 'time' - 'math-conversions' - 'identifiers'
WHERE "tool_set_ids" ? 'time'
   OR "tool_set_ids" ? 'math-conversions'
   OR "tool_set_ids" ? 'identifiers';
