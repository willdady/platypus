import { userFactTextSchema } from "@platypus/schemas";

export type FactChange =
  | { op: "add"; text: string }
  | { op: "update"; id: string; text: string }
  | { op: "remove"; id: string };

export type ParsedMemoryReply = {
  recap: string | null;
  factChanges: FactChange[];
  droppedFactChanges: number;
};

const RECAP_PATTERN = /<recap>([\s\S]*?)<\/recap>/;
const FACTS_PATTERN = /<facts>([\s\S]*?)<\/facts>/;

const parseFactText = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const parsed = userFactTextSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
};

const parseFactChange = (
  entry: unknown,
  knownFactIds: ReadonlySet<string>,
): FactChange | null => {
  if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
    return null;
  }
  const record = entry as Record<string, unknown>;
  switch (record.op) {
    case "add": {
      const text = parseFactText(record.text);
      return text === null ? null : { op: "add", text };
    }
    case "update": {
      if (typeof record.id !== "string" || !knownFactIds.has(record.id)) {
        return null;
      }
      const text = parseFactText(record.text);
      return text === null ? null : { op: "update", id: record.id, text };
    }
    case "remove": {
      if (typeof record.id !== "string" || !knownFactIds.has(record.id)) {
        return null;
      }
      return { op: "remove", id: record.id };
    }
    default:
      return null;
  }
};

export const parseMemoryReply = (
  text: string,
  knownFactIds: ReadonlySet<string>,
): ParsedMemoryReply => {
  const recapMatch = RECAP_PATTERN.exec(text);
  const recap = recapMatch?.[1]?.trim() ?? "";
  if (!recap) {
    return { recap: null, factChanges: [], droppedFactChanges: 0 };
  }

  const factsMatch = FACTS_PATTERN.exec(text);
  if (!factsMatch) {
    return { recap, factChanges: [], droppedFactChanges: 0 };
  }

  let raw: unknown;
  try {
    raw = JSON.parse(factsMatch[1]?.trim() ?? "");
  } catch {
    return { recap, factChanges: [], droppedFactChanges: 0 };
  }
  if (!Array.isArray(raw)) {
    return { recap, factChanges: [], droppedFactChanges: 0 };
  }

  const factChanges: FactChange[] = [];
  let droppedFactChanges = 0;
  for (const entry of raw) {
    const change = parseFactChange(entry, knownFactIds);
    if (change) factChanges.push(change);
    else droppedFactChanges++;
  }
  return { recap, factChanges, droppedFactChanges };
};
