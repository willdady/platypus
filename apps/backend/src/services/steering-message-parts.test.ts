import { describe, expect, it } from "vitest";
import type { Tx } from "../index.ts";
import type { PlatypusUIMessage } from "../types.ts";
import { partsHaveDataUrl } from "./agent-session-inbox-files.ts";
import { deliverEntriesInReply } from "./agent-session-inbox.ts";

const entryParts = [
  {
    type: "file",
    mediaType: "image/png",
    filename: "pixel.png",
    url: "storage://org-1/ws-1/session-1/entry-1/1-aaaaaaaa.png",
  },
  { type: "text", text: "look" },
];

const tx = {
  update: () => ({ set: () => ({ where: () => Promise.resolve() }) }),
  select: () => ({
    from: () => ({
      where: () => Promise.resolve([{ id: "entry-1", parts: entryParts }]),
    }),
  }),
} as unknown as Tx;

describe("stored steering parts", () => {
  it("restores the entry's storage reference and original file metadata", async () => {
    const parts = [
      {
        type: "steering-message",
        id: "entry-1",
        parts: [
          {
            type: "file",
            mediaType: "image/jpeg",
            filename: "reduced.jpg",
            url: "data:image/jpeg;base64,AAAA",
          },
          { type: "text", text: "look" },
        ],
      },
    ] as unknown as PlatypusUIMessage["parts"];

    const stored = await deliverEntriesInReply(
      tx,
      "session-1",
      parts,
      "turn-1",
    );

    expect(stored).toEqual([
      {
        type: "steering-message",
        id: "entry-1",
        parts: [
          {
            type: "file",
            mediaType: "image/png",
            filename: "pixel.png",
            url: "storage://org-1/ws-1/session-1/entry-1/1-aaaaaaaa.png",
          },
          { type: "text", text: "look" },
        ],
      },
    ]);
  });

  it("sees a data URL inside a steering-message part", () => {
    expect(
      partsHaveDataUrl([
        {
          type: "steering-message",
          id: "entry-1",
          parts: [{ type: "file", url: "data:image/png;base64,AAAA" }],
        },
      ]),
    ).toBe(true);
    expect(
      partsHaveDataUrl([
        {
          type: "steering-message",
          id: "entry-1",
          parts: [{ type: "text", text: "no bytes" }],
        },
      ]),
    ).toBe(false);
  });
});
