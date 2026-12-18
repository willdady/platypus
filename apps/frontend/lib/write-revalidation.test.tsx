import { describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import useSWR, { SWRConfig, useSWRConfig, type ScopedMutator } from "swr";
import { scopedUrl, triggerListEntity, writeEntity } from "./api-write";
import { applyWriteOutcome } from "./apply-write-outcome";
import { stubAcceptedSave } from "@/test/test-utils";

const BACKEND_URL = "http://test";
const SCOPE = { orgId: "org1", workspaceId: "ws1" } as const;

function MountedList({
  url,
  fetcher,
  onMutate,
}: {
  url: string;
  fetcher: (url: string) => Promise<string>;
  onMutate: (mutate: ScopedMutator) => void;
}) {
  const { data } = useSWR(url, fetcher);
  onMutate(useSWRConfig().mutate);
  return <p>{data ?? "loading"}</p>;
}

describe("a write refreshes mounted query-string lists (real SWR cache)", () => {
  it("editing a Trigger refetches the mounted includeFired list without a remount", async () => {
    const url = scopedUrl(
      BACKEND_URL,
      triggerListEntity({ includeFired: true }),
      SCOPE,
    );
    const fetcher = vi
      .fn<(url: string) => Promise<string>>()
      .mockResolvedValueOnce("before")
      .mockResolvedValueOnce("after");
    let mutate!: ScopedMutator;
    render(
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
        <MountedList
          url={url}
          fetcher={fetcher}
          onMutate={(m) => (mutate = m)}
        />
      </SWRConfig>,
    );
    expect(await screen.findByText("before")).toBeInTheDocument();

    stubAcceptedSave({ id: "t1" });
    await act(async () => {
      const outcome = await writeEntity(BACKEND_URL, "triggers", SCOPE, {
        id: "t1",
        data: { name: "Renamed" },
      });
      await applyWriteOutcome(outcome, {
        mutate,
        setValidationErrors: vi.fn(),
      });
    });

    expect(await screen.findByText("after")).toBeInTheDocument();
    expect(fetcher).toHaveBeenLastCalledWith(url);
  });
});
