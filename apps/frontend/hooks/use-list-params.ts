import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { pageBounds, pageOf, type Page } from "@/components/list-pagination";
import { replaceSearchParam } from "@/lib/search-params";

export function useListParams(pageParam?: string) {
  const searchParams = useSearchParams();

  const get = (key: string) => searchParams.get(key);

  const set = (key: string, value: string | null) => {
    replaceSearchParam(key, value);
    if (pageParam) replaceSearchParam(pageParam, null);
  };

  const page = <T>(items: readonly T[], pageSize: number): Page<T> =>
    pageOf(pageParam ? searchParams.get(pageParam) : null, items, pageSize);

  return { get, set, page };
}

export function useRequestedPage(pageParam: string): number {
  const requested = useSearchParams().get(pageParam);
  return Math.max(Number.parseInt(requested ?? "", 10) || 1, 1);
}

export function useServerPageBounds(
  pageParam: string,
  requestedPage: number,
  totalCount: number | undefined,
  pageSize: number,
): { page: number; pageCount: number; pastEnd: boolean } {
  const { page, pageCount } = pageBounds(
    requestedPage,
    totalCount ?? 0,
    pageSize,
  );
  const pastEnd = totalCount !== undefined && requestedPage > pageCount;

  // why: clamping the request during render loops when two cached pages disagree on the total
  useEffect(() => {
    if (pastEnd) {
      replaceSearchParam(pageParam, page > 1 ? String(page) : null);
    }
  }, [pastEnd, page, pageParam]);

  return { page, pageCount, pastEnd };
}

export function useSearchParamInput(key: string, pageParam?: string) {
  const { get, set } = useListParams(pageParam);
  // why: the URL write lands a render later, so an input bound to it drops keystrokes
  const [value, setValue] = useState(() => get(key) ?? "");

  const onValueChange = (next: string) => {
    setValue(next);
    set(key, next.trim() || null);
  };

  return { value, onValueChange };
}
