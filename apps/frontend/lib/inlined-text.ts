import { sliceWhole } from "@platypus/schemas";

export type InlinedTextCount = {
  total: number;
  included: number;
  cap: number;
};

// why: count the way the backend cuts — decoded UTF-8, then the cap without splitting a surrogate pair
export async function inlinedTextCount(
  url: string,
  cap: number,
): Promise<InlinedTextCount | undefined> {
  try {
    const response = await fetch(url, { credentials: "include" });
    if (!response.ok) return undefined;
    const text = new TextDecoder().decode(await response.arrayBuffer());
    return {
      total: text.length,
      included: sliceWhole(text, cap).length,
      cap,
    };
  } catch {
    return undefined;
  }
}
