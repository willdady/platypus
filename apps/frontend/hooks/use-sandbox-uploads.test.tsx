import { describe, it, expect } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { stubSaveSequence } from "@/test/list-test-harness";

import { isSilentSubmitError } from "@/lib/silent-submit-error";
import { toast } from "sonner";
import { useSandboxUploads } from "./use-sandbox-uploads";

const FILE_URL = "http://test/organizations/org1/workspaces/ws1/sandbox/file";

function harness() {
  let upload!: ReturnType<typeof useSandboxUploads>["upload"];
  const Harness = () => {
    const sandbox = useSandboxUploads(FILE_URL);
    upload = sandbox.upload;
    return <>{sandbox.dialog}</>;
  };
  render(<Harness />);
  return (files: File[]) => upload(files);
}

function file(name: string, body = "a,b") {
  return new File([body], name);
}

describe("useSandboxUploads", () => {
  it("puts each file at the Sandbox root under its own name", async () => {
    const fetchMock = stubSaveSequence(
      { status: 200, body: {} },
      { status: 200, body: {} },
    );
    const upload = harness();
    const a = file("a.csv");
    const b = file("b.txt", "hello");

    await expect(upload([a, b])).resolves.toEqual([
      { path: "a.csv", size: 3 },
      { path: "b.txt", size: 5 },
    ]);
    const calls = fetchMock.mock.calls as [string, RequestInit][];
    expect(calls.map(([url]) => url)).toEqual([
      `${FILE_URL}?path=a.csv`,
      `${FILE_URL}?path=b.txt`,
    ]);
    expect(fetchMock.mock.calls[0][1]).toMatchObject({
      method: "PUT",
      body: a,
    });
  });

  it("asks before overwriting a taken path, then re-sends with the flag", async () => {
    const fetchMock = stubSaveSequence(
      { status: 409, body: { error: "Path already exists: a.csv" } },
      { status: 200, body: {} },
    );
    const upload = harness();

    let result: Promise<unknown>;
    act(() => {
      result = upload([file("a.csv")]);
    });
    fireEvent.click(await screen.findByRole("button", { name: "Overwrite" }));

    await expect(result!).resolves.toHaveLength(1);
    expect(fetchMock.mock.calls[1][0]).toBe(
      `${FILE_URL}?path=a.csv&overwrite=true`,
    );
  });

  it("sends nothing more when the overwrite is cancelled", async () => {
    const fetchMock = stubSaveSequence({
      status: 409,
      body: { error: "Path already exists: a.csv" },
    });
    const upload = harness();

    let result: Promise<unknown>;
    act(() => {
      result = upload([file("a.csv")]);
    });
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));

    await expect(result!).rejects.toSatisfy(isSilentSubmitError);
    expect(toast.error).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("refuses a second Send while the first is still uploading", async () => {
    const fetchMock = stubSaveSequence({ status: 200, body: {} });
    const upload = harness();
    const files = [file("a.csv")];

    const first = upload(files);
    await expect(upload(files)).rejects.toSatisfy(isSilentSubmitError);
    expect(toast.info).toHaveBeenCalledWith("Still uploading to the Sandbox");
    await expect(first).resolves.toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("fails on any other error, and a retry sends only what has not landed", async () => {
    const fetchMock = stubSaveSequence(
      { status: 200, body: {} },
      { status: 500, body: { error: "Sandbox unreachable" } },
      { status: 200, body: {} },
    );
    const upload = harness();
    const files = [file("a.csv"), file("b.csv")];

    await expect(upload(files)).rejects.toSatisfy(isSilentSubmitError);
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledWith("Sandbox unreachable");

    await expect(upload(files)).resolves.toHaveLength(2);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(fetchMock.mock.calls[2][0]).toBe(`${FILE_URL}?path=b.csv`);
  });
});
