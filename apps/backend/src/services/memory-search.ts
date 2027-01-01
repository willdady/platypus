import { eq, sql } from "drizzle-orm";
import type { ConcreteModelId } from "@platypus/schemas";
import { db } from "../index.ts";
import { workspace as workspaceTable } from "../db/schema.ts";
import { logger } from "../logger.ts";
import { callerDataBlock } from "./caller-data.ts";
import { generateEmbedding } from "./embedding.ts";
import { errorLogFields } from "./error-log-fields.ts";
import type { ProviderRow } from "./provider-write.ts";
import { resolveScoped } from "./scoped-resource.ts";
import { loadAgentSessionLabels } from "./agent-session-label.ts";

export const PAST_SESSION_SEARCH_CANDIDATES = 50;
export const PAST_SESSION_SEARCH_MAX_TERMS = 10;
const RRF_K = 60;
const MEANING_SEARCH_FAILED_WARNING =
  "Search by meaning failed, so these are keyword matches only and other relevant Sessions may be missing. Try again later, or search for exact words.";

export type MemorySearchCaller =
  { kind: "user" } | { kind: "trigger" } | { kind: "a2a"; tokenId: string };

export type PastSessionSource =
  | { kind: "user" }
  | { kind: "trigger"; name: string }
  | { kind: "a2a"; name: string };

export type PastSessionSearchResult = {
  id: string;
  lastActiveAt: string;
  recap: string;
  source: PastSessionSource;
};

export type PastSessionSearch = {
  results: PastSessionSearchResult[];
  warning?: string;
};

export type PastSessionRow = {
  id: string;
  last_active_at: string;
  recap: string;
  trigger_run_id: string | null;
  trigger_name: string | null;
  a2a_endpoint_id: string | null;
  a2a_token_id: string | null;
  a2a_client_name: string | null;
};

type PastSessionQueryRow = PastSessionRow & {
  title: string | null;
  active_leaf_id: string | null;
  created_at: string;
  last_turn_at: string | null;
  trigger_started_at: string | null;
};

export type PastSessionKeywordResult = {
  id: string;
  label: string;
  lastActiveAt: string;
};

export type SearchPastSessionsArgs = {
  orgId: string;
  workspaceId: string;
  agentId: string;
  sessionId: string;
  caller: MemorySearchCaller;
  query: string;
  limit: number;
  signal?: AbortSignal;
};

export const searchTermsOf = (query: string): string[] => {
  const seen = new Set<string>();
  const terms: string[] = [];
  for (const raw of query.trim().split(/\s+/)) {
    const term = raw.toLowerCase();
    if (!term || seen.has(term)) continue;
    seen.add(term);
    terms.push(term);
    if (terms.length >= PAST_SESSION_SEARCH_MAX_TERMS) break;
  }
  return terms;
};

const isIdentifier = (term: string): boolean =>
  term.length >= 3 && /[\d_\-./:#]/.test(term);

export const combineSearchResults = (
  keywordRows: PastSessionRow[],
  semanticRows: PastSessionRow[],
  terms: string[],
  limit: number,
): PastSessionRow[] => {
  const rows = new Map<string, PastSessionRow>();
  const scores = new Map<string, number>();
  const add = (list: PastSessionRow[]) => {
    list.forEach((row, index) => {
      rows.set(row.id, rows.get(row.id) ?? row);
      scores.set(row.id, (scores.get(row.id) ?? 0) + 1 / (RRF_K + index + 1));
    });
  };
  add(keywordRows);
  add(semanticRows);

  const identifierTerms = terms.filter(isIdentifier);
  const sorted = [...rows.values()].sort((a, b) => {
    const byScore = (scores.get(b.id) ?? 0) - (scores.get(a.id) ?? 0);
    if (byScore !== 0) return byScore;
    const byRecent = b.last_active_at.localeCompare(a.last_active_at);
    if (byRecent !== 0) return byRecent;
    return a.id.localeCompare(b.id);
  });
  if (identifierTerms.length === 0) return sorted.slice(0, limit);

  const containsIdentifier = (row: PastSessionRow): boolean => {
    const recap = row.recap.toLowerCase();
    return identifierTerms.some((term) => recap.includes(term));
  };
  const identified = sorted.filter(containsIdentifier);
  const rest = sorted.filter((row) => !containsIdentifier(row));
  return [...identified, ...rest].slice(0, limit);
};

const scopeSql = (args: {
  workspaceId: string;
  agentId: string;
  sessionId: string;
  caller: MemorySearchCaller;
}) => {
  const conditions = [
    sql`s."workspace_id" = ${args.workspaceId}`,
    sql`s."agent_id" = ${args.agentId}`,
    sql`s."parent_agent_session_id" IS NULL`,
    sql`s."id" <> ${args.sessionId}`,
    sql`(s."trigger_run_id" IS NULL OR s."trigger_run_id" <> ${args.sessionId})`,
  ];
  if (args.caller.kind === "a2a") {
    conditions.push(sql`(
      s."trigger_run_id" IS NOT NULL
      OR (
        s."a2a_endpoint_id" IS NULL
        AND s."a2a_token_id" IS NULL
        AND s."a2a_client_name" IS NULL
      )
      OR s."a2a_token_id" = ${args.caller.tokenId}
    )`);
  }
  return sql.join(conditions, sql` AND `);
};

const rowColumns = sql`
  s."id" AS id,
  s."title" AS title,
  to_char(
    COALESCE(s."last_turn_at", s."created_at"),
    'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'
  ) AS last_active_at,
  r."recap" AS recap,
  s."trigger_run_id" AS trigger_run_id,
  t."name" AS trigger_name,
  s."a2a_endpoint_id" AS a2a_endpoint_id,
  s."a2a_token_id" AS a2a_token_id,
  s."a2a_client_name" AS a2a_client_name,
  s."active_leaf_id" AS active_leaf_id,
  to_char(s."created_at", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
  to_char(s."last_turn_at", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS last_turn_at,
  to_char(tr."started_at", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS trigger_started_at
`;

const sessionJoins = sql`
  FROM "agent_session_recap" r
  JOIN "agent_session" s ON s."id" = r."agent_session_id"
  LEFT JOIN "trigger_run" tr ON tr."id" = s."trigger_run_id"
  LEFT JOIN "trigger" t ON t."id" = tr."trigger_id"
`;

const keywordRows = async (
  args: Omit<SearchPastSessionsArgs, "signal">,
  terms: string[],
  options: { allTerms?: boolean; limit?: number } = {},
): Promise<PastSessionQueryRow[]> => {
  if (terms.length === 0) return [];
  const score = sql`(${sql.join(
    terms.map(
      (term) =>
        sql`CASE WHEN strpos(lower(r."recap"), lower(${term})) > 0 THEN 1 ELSE 0 END`,
    ),
    sql` + `,
  )})`;
  const allTerms = options.allTerms ?? false;
  const result = await db.execute(sql`
    SELECT ${rowColumns}, ${score} AS score
    ${sessionJoins}
    WHERE ${scopeSql(args)} AND ${score} > 0
      ${allTerms ? sql`AND ${score} = ${terms.length}` : sql``}
    ORDER BY score DESC, last_active_at DESC, id ASC
    LIMIT ${options.limit ?? PAST_SESSION_SEARCH_CANDIDATES}
  `);
  return result.rows as unknown as PastSessionQueryRow[];
};

const embeddingProviderFor = async (
  orgId: string,
  workspaceId: string,
): Promise<ProviderRow | null> => {
  const [workspace] = await db
    .select({ providerId: workspaceTable.memoryEmbeddingProviderId })
    .from(workspaceTable)
    .where(eq(workspaceTable.id, workspaceId))
    .limit(1);
  const providerId = workspace?.providerId;
  if (!providerId) return null;
  const found = await resolveScoped(db, "provider", providerId, {
    orgId,
    workspaceId,
  });
  if (!found || !found.row.embeddingModelId) return null;
  return found.row;
};

// why: null when the search failed, so the caller can say so; empty when it found nothing or isn't set up
const semanticRows = async (
  args: SearchPastSessionsArgs,
  query: string,
): Promise<PastSessionRow[] | null> => {
  if (!query.trim()) return [];
  const provider = await embeddingProviderFor(args.orgId, args.workspaceId);
  if (!provider || !provider.embeddingModelId) return [];
  let vector: number[];
  try {
    vector = await generateEmbedding(
      provider,
      provider.embeddingModelId as ConcreteModelId,
      query,
      args.sessionId,
      args.signal,
    );
  } catch (error) {
    logger.warn(
      {
        ...errorLogFields(error),
        workspaceId: args.workspaceId,
        agentSessionId: args.sessionId,
        providerId: provider.id,
      },
      "Memory search could not embed the query; using keyword search only",
    );
    return null;
  }
  try {
    const result = await db.execute(sql`
      WITH eligible AS MATERIALIZED (
        SELECT ${rowColumns}, r."embedding" AS embedding
        ${sessionJoins}
        WHERE ${scopeSql(args)}
          AND r."embedding" IS NOT NULL
          AND r."embedding_provider_id" = ${provider.id}
          AND r."embedding_model_id" = ${provider.embeddingModelId}
          AND vector_dims(r."embedding") = ${vector.length}
      )
      SELECT
        id, last_active_at, recap, trigger_run_id, trigger_name,
        a2a_endpoint_id, a2a_token_id, a2a_client_name,
        "embedding" <=> ${JSON.stringify(vector)}::vector AS distance
      FROM eligible
      ORDER BY distance ASC, last_active_at DESC, id ASC
      LIMIT ${PAST_SESSION_SEARCH_CANDIDATES}
    `);
    return result.rows as unknown as PastSessionRow[];
  } catch (error) {
    logger.warn(
      {
        ...errorLogFields(error),
        workspaceId: args.workspaceId,
        agentSessionId: args.sessionId,
        providerId: provider.id,
      },
      "Memory search by meaning failed; using keyword search only",
    );
    return null;
  }
};

const sourceOf = (row: PastSessionRow): PastSessionSource => {
  if (row.trigger_run_id) {
    return { kind: "trigger", name: row.trigger_name ?? "Trigger" };
  }
  if (
    row.a2a_endpoint_id !== null ||
    row.a2a_token_id !== null ||
    row.a2a_client_name !== null
  ) {
    return { kind: "a2a", name: row.a2a_client_name ?? "A2A client" };
  }
  return { kind: "user" };
};

const formatResult = (row: PastSessionRow): PastSessionSearchResult => {
  const source = sourceOf(row);
  const recap =
    source.kind === "user"
      ? row.recap
      : callerDataBlock(
          source.kind === "trigger" ? "Trigger run recap" : "A2A Session recap",
          [row.recap],
        );
  return {
    id: row.id,
    lastActiveAt: row.last_active_at,
    recap,
    source,
  };
};

export const searchPastSessionRecaps = async (
  args: SearchPastSessionsArgs,
): Promise<PastSessionSearch> => {
  const { signal: _signal, ...queryArgs } = args;
  const terms = searchTermsOf(args.query);
  if (terms.length === 0) return { results: [] };
  const [byKeyword, byMeaning] = await Promise.all([
    keywordRows(queryArgs, terms),
    semanticRows(args, args.query),
  ]);
  const results = combineSearchResults(
    byKeyword,
    byMeaning ?? [],
    terms,
    args.limit,
  ).map(formatResult);
  return byMeaning === null
    ? { results, warning: MEANING_SEARCH_FAILED_WARNING }
    : { results };
};

export const searchPastSessionRecapsByKeyword = async (
  args: Omit<SearchPastSessionsArgs, "signal">,
): Promise<PastSessionKeywordResult[]> => {
  const terms = searchTermsOf(args.query);
  if (terms.length === 0) return [];
  const rows = await keywordRows(args, terms, {
    allTerms: true,
    limit: args.limit,
  });
  if (rows.length === 0) return [];
  const labels = await loadAgentSessionLabels(
    rows.map((row) => ({
      id: row.id,
      activeLeafId: row.active_leaf_id,
      title: row.title,
      createdAt: new Date(row.created_at),
      lastTurnAt: row.last_turn_at ? new Date(row.last_turn_at) : null,
      triggerLabel:
        row.trigger_run_id && row.trigger_name
          ? {
              triggerName: row.trigger_name,
              startedAt: row.trigger_started_at
                ? new Date(row.trigger_started_at)
                : null,
            }
          : null,
    })),
  );
  return rows.map((row) => ({
    id: row.id,
    label: labels.get(row.id)?.label ?? row.id,
    lastActiveAt: row.last_active_at,
  }));
};
