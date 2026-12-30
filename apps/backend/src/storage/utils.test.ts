import { describe, it, expect, vi } from "vitest";
import {
  extractFiles,
  rewriteStorageUrls,
  inlineFileUrls,
  deleteStoredPrefix,
  MAX_INLINE_FILE_BYTES,
} from "./utils.ts";
import { mockLogger } from "../test-setup.ts";
import { canonicalStorageKeyFromUrl, decodeDataUrl } from "./file-reference.ts";
import type { PlatypusUIMessage } from "../types.ts";
import type { FileUIPart } from "ai";
import { getStorage } from "./index.ts";
import { reducedImageStorageKey } from "./keys.ts";
import { useTempDiskStorage } from "./temp-disk.test-fixtures.ts";
import {
  bigPng,
  oversizedAnimatedGif,
  oversizedJpeg,
  tinyPng,
  transparentPng,
} from "../services/image.test-fixtures.ts";
import {
  base64Length,
  MAX_MODEL_IMAGE_BASE64_BYTES,
  MAX_MODEL_IMAGE_LONG_EDGE,
} from "../services/image-reduction.ts";
import sharp from "sharp";
import { promises as fs } from "node:fs";
import * as path from "node:path";

function createMessageWithFile(
  messageId: string,
  dataUrl: string,
): PlatypusUIMessage {
  return {
    id: messageId,
    role: "user",
    parts: [
      { type: "text", text: "Here's an image:" },
      { type: "file", url: dataUrl, mediaType: "image/png" },
    ],
  };
}

function createPngDataUrl(): string {
  const base64 =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";
  return `data:image/png;base64,${base64}`;
}

async function countPngFiles(root: string): Promise<number> {
  const files = await fs.readdir(root, { recursive: true });
  const all = files.flat();
  return all.filter((f) => String(f).endsWith(".png")).length;
}

const CONTEXT = {
  orgId: "org-1",
  workspaceId: "ws-1",
  agentSessionId: "chat-1",
};

describe("Storage Utils", () => {
  const storage = useTempDiskStorage();

  describe("extractFiles", () => {
    it("should extract data URLs and replace with storage URLs", async () => {
      const dataUrl = createPngDataUrl();
      const messages: PlatypusUIMessage[] = [
        createMessageWithFile("msg-1", dataUrl),
      ];

      const result = await extractFiles(messages, CONTEXT);

      expect(result).toHaveLength(1);
      expect(result[0].parts).toHaveLength(2);
      expect(result[0].parts[0].type).toBe("text");

      const filePart = result[0].parts[1];
      expect(filePart.type).toBe("file");
      expect((filePart as FileUIPart).url).toMatch(/^storage:\/\//);

      const key = canonicalStorageKeyFromUrl((filePart as FileUIPart).url);
      expect(key).toMatch(/^org-1\/ws-1\/chat-1\/msg-1\/1-[a-f0-9]{8}\.png$/);
    });

    it.each([
      [
        "a URL-encoded body",
        "data:text/plain,hello%20world",
        /\.txt$/,
        "hello world",
      ],
      ["an omitted media type", "data:;base64,aGVsbG8=", /\.bin$/, "hello"],
      [
        "a body split across lines",
        "data:text/plain;base64,aGVs\nbG8=",
        /\.txt$/,
        "hello",
      ],
    ])(
      "should persist a data URL carrying %s",
      async (_label, dataUrl, keyPattern, content) => {
        const [result] = await extractFiles(
          [createMessageWithFile("msg-1", dataUrl)],
          { orgId: "org-1", workspaceId: "ws-1", agentSessionId: "chat-1" },
        );

        const url = (result.parts[1] as FileUIPart).url;
        expect(url).toMatch(/^storage:\/\//);
        const key = canonicalStorageKeyFromUrl(url)!;
        expect(key).toMatch(keyPattern);
        expect(await fs.readFile(path.join(storage.dir, key), "utf8")).toBe(
          content,
        );
      },
    );

    it("should leave non-data URLs unchanged", async () => {
      const httpUrl = "https://example.com/image.png";
      const messages: PlatypusUIMessage[] = [
        createMessageWithFile("msg-1", httpUrl),
      ];

      const result = await extractFiles(messages, CONTEXT);

      const filePart = result[0].parts[1];
      expect((filePart as FileUIPart).url).toBe(httpUrl);
    });

    it("should handle messages without parts", async () => {
      const messages: PlatypusUIMessage[] = [
        { id: "msg-1", role: "user", parts: [] },
      ];

      const result = await extractFiles(messages, CONTEXT);
      expect(result).toHaveLength(1);
      expect(result[0].parts).toHaveLength(0);
    });

    it("should store files on disk", async () => {
      const dataUrl = createPngDataUrl();
      const messages: PlatypusUIMessage[] = [
        createMessageWithFile("msg-1", dataUrl),
      ];

      await extractFiles(messages, CONTEXT);

      const files = await fs.readdir(storage.dir, { recursive: true });
      expect(files.length).toBeGreaterThan(0);

      const allFiles = files.flat();
      const pngFiles = allFiles.filter((f) => String(f).endsWith(".png"));
      const metaFiles = allFiles.filter((f) => String(f).endsWith(".meta"));
      expect(pngFiles.length).toBe(1);
      expect(metaFiles.length).toBe(1);
    });
  });

  describe("rewriteStorageUrls", () => {
    it("should rewrite storage URLs to HTTP URLs", () => {
      const storageUrl = "storage://org-1/ws-1/chat-1/msg-1/1-abc12345.png";
      const messages: PlatypusUIMessage[] = [
        {
          id: "msg-1",
          role: "assistant",
          parts: [{ type: "file", url: storageUrl, mediaType: "image/png" }],
        },
      ];

      const result = rewriteStorageUrls(messages, "http://localhost:4000");

      const filePart = result[0].parts[0];
      expect((filePart as FileUIPart).url).toBe(
        "http://localhost:4000/files/org-1/ws-1/chat-1/msg-1/1-abc12345.png",
      );
    });

    it("should use STORAGE_PUBLIC_URL when set", () => {
      process.env.STORAGE_PUBLIC_URL = "https://my-bucket.s3.amazonaws.com";

      const storageUrl = "storage://org-1/ws-1/chat-1/msg-1/1-abc12345.png";
      const messages: PlatypusUIMessage[] = [
        {
          id: "msg-1",
          role: "assistant",
          parts: [{ type: "file", url: storageUrl, mediaType: "image/png" }],
        },
      ];

      const result = rewriteStorageUrls(messages, "http://localhost:4000");

      const filePart = result[0].parts[0];
      expect((filePart as FileUIPart).url).toBe(
        "https://my-bucket.s3.amazonaws.com/org-1/ws-1/chat-1/msg-1/1-abc12345.png",
      );

      delete process.env.STORAGE_PUBLIC_URL;
    });

    it("should leave non-storage URLs unchanged", () => {
      const httpUrl = "https://example.com/image.png";
      const messages: PlatypusUIMessage[] = [
        {
          id: "msg-1",
          role: "assistant",
          parts: [{ type: "file", url: httpUrl, mediaType: "image/png" }],
        },
      ];

      const result = rewriteStorageUrls(messages, "http://localhost:4000");

      const filePart = result[0].parts[0];
      expect((filePart as FileUIPart).url).toBe(httpUrl);
    });
  });

  describe("inlineFileUrls", () => {
    const backendOrigin = "http://localhost:4000";
    const agentSession = {
      orgId: "org-1",
      workspaceId: "ws-1",
      agentSessionId: "chat-1",
    };

    it("should inline storage:// URLs as data URLs", async () => {
      const dataUrl = createPngDataUrl();
      const messages: PlatypusUIMessage[] = [
        createMessageWithFile("msg-1", dataUrl),
      ];

      const storedMessages = await extractFiles(messages, CONTEXT);

      const inlined = await inlineFileUrls(
        storedMessages,
        backendOrigin,
        agentSession,
      );

      const filePart = inlined[0].parts[1];
      expect((filePart as FileUIPart).url).toMatch(/^data:image\/png;base64,/);
    });

    it("should inline /files/ HTTP URLs as data URLs", async () => {
      const dataUrl = createPngDataUrl();
      const storeMessages: PlatypusUIMessage[] = [
        createMessageWithFile("msg-1", dataUrl),
      ];

      const storedMessages = await extractFiles(storeMessages, CONTEXT);

      const httpMessages = rewriteStorageUrls(storedMessages, backendOrigin);

      const inlined = await inlineFileUrls(
        httpMessages,
        backendOrigin,
        agentSession,
      );

      const filePart = inlined[0].parts[1];
      expect((filePart as FileUIPart).url).toMatch(/^data:image\/png;base64,/);
    });

    it("should leave existing data URLs unchanged", async () => {
      const dataUrl = createPngDataUrl();
      const messages: PlatypusUIMessage[] = [
        createMessageWithFile("msg-1", dataUrl),
      ];

      const inlined = await inlineFileUrls(
        messages,
        backendOrigin,
        agentSession,
      );

      const filePart = inlined[0].parts[1];
      expect((filePart as FileUIPart).url).toBe(dataUrl);
    });

    it("should leave unrecognized URLs unchanged", async () => {
      const externalUrl = "https://example.com/image.png";
      const messages: PlatypusUIMessage[] = [
        createMessageWithFile("msg-1", externalUrl),
      ];

      const inlined = await inlineFileUrls(
        messages,
        backendOrigin,
        agentSession,
      );

      const filePart = inlined[0].parts[1];
      expect((filePart as FileUIPart).url).toBe(externalUrl);
    });

    it("should handle messages without parts", async () => {
      const messages: PlatypusUIMessage[] = [
        { id: "msg-1", role: "user", parts: [] },
      ];

      const inlined = await inlineFileUrls(
        messages,
        backendOrigin,
        agentSession,
      );
      expect(inlined).toHaveLength(1);
      expect(inlined[0].parts).toHaveLength(0);
    });

    it("should leave part unchanged when file is not found in storage", async () => {
      const storageUrl = "storage://org-1/ws-1/chat-1/msg-1/0-nonexist.png";
      const messages: PlatypusUIMessage[] = [
        {
          id: "msg-1",
          role: "user",
          parts: [{ type: "file", url: storageUrl, mediaType: "image/png" }],
        },
      ];

      const inlined = await inlineFileUrls(
        messages,
        backendOrigin,
        agentSession,
      );

      const filePart = inlined[0].parts[0];
      expect((filePart as FileUIPart).url).toBe(storageUrl);
    });

    describe("size cap", () => {
      const key = "org-1/ws-1/chat-1/msg-1/0-abc12345.png";
      const messages: PlatypusUIMessage[] = [
        {
          id: "msg-1",
          role: "user",
          parts: [
            { type: "file", url: `storage://${key}`, mediaType: "image/png" },
          ],
        },
      ];

      const storeOfSize = async (size: number) => {
        await getStorage().put(key, Buffer.from("x"), "image/png");
        await fs.truncate(path.join(storage.dir, key), size);
      };

      it("should leave a file over the cap un-inlined and warn", async () => {
        await storeOfSize(MAX_INLINE_FILE_BYTES + 1);

        const inlined = await inlineFileUrls(
          messages,
          backendOrigin,
          agentSession,
        );

        expect((inlined[0].parts[0] as FileUIPart).url).toBe(
          `storage://${key}`,
        );
        expect(mockLogger.warn).toHaveBeenCalledWith(
          { key, size: MAX_INLINE_FILE_BYTES + 1 },
          "File too large to inline, leaving as-is",
        );
      });

      it("should inline a file exactly at the cap", async () => {
        await storeOfSize(MAX_INLINE_FILE_BYTES);

        const inlined = await inlineFileUrls(
          messages,
          backendOrigin,
          agentSession,
        );

        expect((inlined[0].parts[0] as FileUIPart).url).toMatch(
          /^data:image\/png;base64,/,
        );
      });
    });

    it("should not inline a file reached by traversing out of the storage root", async () => {
      const secretPath = path.join(storage.dir, "..", "outside-secret.txt");
      await fs.writeFile(secretPath, "SUPER_SECRET_VALUE");
      await fs.writeFile(
        `${secretPath}.meta`,
        JSON.stringify({ contentType: "text/plain" }),
      );

      const traversalUrl = "storage://../outside-secret.txt";
      const messages: PlatypusUIMessage[] = [
        {
          id: "msg-1",
          role: "user",
          parts: [{ type: "file", url: traversalUrl, mediaType: "text/plain" }],
        },
      ];

      const inlined = await inlineFileUrls(
        messages,
        backendOrigin,
        agentSession,
      );

      const filePart = inlined[0].parts[0] as FileUIPart;
      expect(filePart.url).toBe(traversalUrl);
      expect(filePart.url).not.toContain("data:");
    });

    it("should not inline a traversal key arriving in the HTTP URL form", async () => {
      const secretPath = path.join(
        storage.dir,
        "..",
        "outside-secret-http.txt",
      );
      await fs.writeFile(secretPath, "SUPER_SECRET_VALUE");
      await fs.writeFile(
        `${secretPath}.meta`,
        JSON.stringify({ contentType: "text/plain" }),
      );

      const traversalUrl = `${backendOrigin}/files/../outside-secret-http.txt`;
      const messages: PlatypusUIMessage[] = [
        {
          id: "msg-1",
          role: "user",
          parts: [{ type: "file", url: traversalUrl, mediaType: "text/plain" }],
        },
      ];

      const inlined = await inlineFileUrls(
        messages,
        backendOrigin,
        agentSession,
      );

      expect((inlined[0].parts[0] as FileUIPart).url).toBe(traversalUrl);
    });

    it("should not inline a /files/ URL under a foreign host", async () => {
      const messages: PlatypusUIMessage[] = [
        {
          id: "msg-1",
          role: "user",
          parts: [
            { type: "file", url: createPngDataUrl(), mediaType: "image/png" },
          ],
        },
      ];
      const stored = await extractFiles(messages, {
        orgId: "org-1",
        workspaceId: "ws-1",
        agentSessionId: "chat-1",
      });
      const key = canonicalStorageKeyFromUrl(
        (stored[0].parts[0] as FileUIPart).url,
      )!;
      const foreignUrl = `https://attacker.example.com/x/files/${key}`;

      const inlined = await inlineFileUrls(
        [
          {
            id: "msg-2",
            role: "user",
            parts: [{ type: "file", url: foreignUrl, mediaType: "image/png" }],
          },
        ],
        backendOrigin,
        agentSession,
      );

      expect((inlined[0].parts[0] as FileUIPart).url).toBe(foreignUrl);
    });

    it("inlines a non-image file from the original even when a reduced variant exists", async () => {
      const key = "org-1/ws-1/chat-1/msg-1/0-abc12345.txt";
      await getStorage().put(key, Buffer.from("hello"), "text/plain");
      await getStorage().put(
        reducedImageStorageKey(key),
        await tinyPng(),
        "image/png",
      );
      const messages: PlatypusUIMessage[] = [
        {
          id: "msg-1",
          role: "user",
          parts: [
            { type: "file", url: `storage://${key}`, mediaType: "text/plain" },
          ],
        },
      ];

      const inlined = await inlineFileUrls(
        messages,
        backendOrigin,
        agentSession,
      );

      const url = (inlined[0].parts[0] as FileUIPart).url;
      expect(url).toMatch(/^data:text\/plain;base64,/);
      expect(Buffer.from(decodeDataUrl(url)!.bytes).toString()).toBe("hello");
    });

    it("leaves an image stored for another Session unchanged even with a reduced variant", async () => {
      const foreignKey = "org-2/ws-2/chat-2/msg-1/0-abc12345.png";
      await getStorage().put(foreignKey, await tinyPng(), "image/png");
      await getStorage().put(
        reducedImageStorageKey(foreignKey),
        await tinyPng(),
        "image/png",
      );
      const foreignUrl = `storage://${foreignKey}`;
      const messages: PlatypusUIMessage[] = [
        {
          id: "msg-1",
          role: "user",
          parts: [{ type: "file", url: foreignUrl, mediaType: "image/png" }],
        },
      ];

      const inlined = await inlineFileUrls(
        messages,
        backendOrigin,
        agentSession,
      );

      expect((inlined[0].parts[0] as FileUIPart).url).toBe(foreignUrl);
    });

    it("should not inline a file stored for another Session", async () => {
      const [stored] = await extractFiles(
        [createMessageWithFile("msg-1", createPngDataUrl())],
        { orgId: "org-2", workspaceId: "ws-2", agentSessionId: "chat-2" },
      );
      const storedUrl = (stored.parts[1] as FileUIPart).url;
      const servedUrl = (
        rewriteStorageUrls([stored], backendOrigin)[0].parts[1] as FileUIPart
      ).url;

      for (const url of [storedUrl, servedUrl]) {
        const inlined = await inlineFileUrls(
          [
            {
              id: "msg-2",
              role: "user",
              parts: [{ type: "file", url, mediaType: "image/png" }],
            },
          ],
          backendOrigin,
          agentSession,
        );

        expect((inlined[0].parts[0] as FileUIPart).url).toBe(url);
      }
    });
  });

  describe("inlineFileUrls - images over the model cap", () => {
    const backendOrigin = "http://localhost:4000";
    const agentSession = {
      orgId: "org-1",
      workspaceId: "ws-1",
      agentSessionId: "chat-1",
    };

    const storeImage = async (
      bytes: Buffer,
      mediaType: string,
      filename?: string,
    ): Promise<{ key: string; message: PlatypusUIMessage }> => {
      const key = `org-1/ws-1/chat-1/msg-1/0-abc12345.${
        mediaType === "image/png" ? "png" : "img"
      }`;
      await getStorage().put(key, bytes, mediaType);
      return {
        key,
        message: {
          id: "msg-1",
          role: "user",
          parts: [
            {
              type: "file",
              url: `storage://${key}`,
              mediaType,
              ...(filename ? { filename } : {}),
            },
          ],
        },
      };
    };

    const inlinedBytes = (message: PlatypusUIMessage): Buffer => {
      const url = (message.parts[0] as FileUIPart).url;
      const decoded = decodeDataUrl(url);
      if (!decoded) throw new Error(`not a data URL: ${url.slice(0, 40)}`);
      return Buffer.from(decoded.bytes);
    };

    const storedFiles = async (): Promise<string[]> => {
      const entries = await fs.readdir(storage.dir, {
        recursive: true,
        withFileTypes: true,
      });
      return entries
        .filter((entry) => entry.isFile() && !entry.name.endsWith(".meta"))
        .map((entry) =>
          path.relative(storage.dir, path.join(entry.parentPath, entry.name)),
        );
    };

    it("sends an image within both limits byte-for-byte", async () => {
      const bytes = await tinyPng();
      const { message } = await storeImage(bytes, "image/png");

      const inlined = await inlineFileUrls(
        [message],
        backendOrigin,
        agentSession,
      );

      expect(inlinedBytes(inlined[0]).equals(bytes)).toBe(true);
      expect(await storedFiles()).toHaveLength(1);
    });

    it("downscales an oversized image and leaves the original untouched", async () => {
      const bytes = await oversizedJpeg();
      const { key, message } = await storeImage(bytes, "image/jpeg");

      const inlined = await inlineFileUrls(
        [message],
        backendOrigin,
        agentSession,
      );

      const sent = inlinedBytes(inlined[0]);
      const meta = await sharp(sent).metadata();
      expect(Math.max(meta.width, meta.height)).toBeLessThanOrEqual(
        MAX_MODEL_IMAGE_LONG_EDGE,
      );
      expect((await getStorage().get(key))!.data.equals(bytes)).toBe(true);
      expect(
        (rewriteStorageUrls([message], backendOrigin)[0].parts[0] as FileUIPart)
          .url,
      ).toContain(key);
    });

    it("downscales an oversized image that is still a data URL, storing nothing", async () => {
      const url = `data:image/jpeg;base64,${(await oversizedJpeg()).toString("base64")}`;

      const inlined = await inlineFileUrls(
        [createMessageWithFile("msg-1", url)],
        backendOrigin,
        agentSession,
      );

      const sent = decodeDataUrl((inlined[0].parts[1] as FileUIPart).url);
      const meta = await sharp(sent?.bytes).metadata();
      expect(meta.width).toBe(MAX_MODEL_IMAGE_LONG_EDGE);
      expect(await storedFiles()).toHaveLength(0);
    });

    it("sends an oversized animated GIF that is still a data URL unchanged", async () => {
      const url = `data:image/gif;base64,${(await oversizedAnimatedGif()).toString("base64")}`;

      const inlined = await inlineFileUrls(
        [createMessageWithFile("msg-1", url)],
        backendOrigin,
        agentSession,
      );

      expect((inlined[0].parts[1] as FileUIPart).url).toBe(url);
    });

    it("brings a within-dimension image under the byte cap", async () => {
      const bytes = await bigPng();
      const { message } = await storeImage(bytes, "image/png");

      const inlined = await inlineFileUrls(
        [message],
        backendOrigin,
        agentSession,
      );

      const sent = inlinedBytes(inlined[0]);
      expect(base64Length(sent.length)).toBeLessThanOrEqual(
        MAX_MODEL_IMAGE_BASE64_BYTES,
      );
    });

    it("keeps an oversized transparent PNG as PNG", async () => {
      const bytes = await transparentPng();
      const { message } = await storeImage(bytes, "image/png");

      const inlined = await inlineFileUrls(
        [message],
        backendOrigin,
        agentSession,
      );

      const url = (inlined[0].parts[0] as FileUIPart).url;
      expect(url).toMatch(/^data:image\/png;base64,/);
      expect((await sharp(inlinedBytes(inlined[0])).metadata()).hasAlpha).toBe(
        true,
      );
    });

    it("reuses the stored variant on a later turn", async () => {
      const bytes = await oversizedJpeg();
      const { key, message } = await storeImage(bytes, "image/jpeg");
      await inlineFileUrls([message], backendOrigin, agentSession);

      const variant = (await storedFiles()).find((file) => file !== key);
      expect(variant).toBeDefined();
      const replacement = await tinyPng();
      await fs.writeFile(path.join(storage.dir, variant!), replacement);

      const inlined = await inlineFileUrls(
        [message],
        backendOrigin,
        agentSession,
      );

      expect(inlinedBytes(inlined[0]).equals(replacement)).toBe(true);
    });

    it("does not read the original on a later turn when a reduced variant is stored", async () => {
      const bytes = await oversizedJpeg();
      const { key, message } = await storeImage(bytes, "image/jpeg");
      await inlineFileUrls([message], backendOrigin, agentSession);

      const variant = (await storedFiles()).find((file) => file !== key);
      expect(variant).toBeDefined();
      const replacement = await tinyPng();
      await fs.writeFile(path.join(storage.dir, variant!), replacement);

      const getStream = vi.spyOn(getStorage(), "getStream");
      try {
        const inlined = await inlineFileUrls(
          [message],
          backendOrigin,
          agentSession,
        );

        expect(inlinedBytes(inlined[0]).equals(replacement)).toBe(true);
        expect(getStream).not.toHaveBeenCalled();
      } finally {
        getStream.mockRestore();
      }
    });

    it("reads the reduced variant once when there is none", async () => {
      const { key, message } = await storeImage(
        await oversizedJpeg(),
        "image/jpeg",
      );
      const get = vi.spyOn(getStorage(), "get");
      try {
        await inlineFileUrls([message], backendOrigin, agentSession);

        const variantReads = get.mock.calls.filter(
          ([storedKey]) => storedKey === reducedImageStorageKey(key),
        );
        expect(variantReads).toHaveLength(1);
      } finally {
        get.mockRestore();
      }
    });

    it("treats a reduced variant over the model cap as missing", async () => {
      const bytes = await oversizedJpeg();
      const { key, message } = await storeImage(bytes, "image/jpeg");
      await inlineFileUrls([message], backendOrigin, agentSession);

      const variant = (await storedFiles()).find((file) => file !== key);
      expect(variant).toBeDefined();
      const oversizedVariant = Buffer.alloc(
        Math.floor(MAX_MODEL_IMAGE_BASE64_BYTES / 4) * 3 + 3,
      );
      await fs.writeFile(path.join(storage.dir, variant!), oversizedVariant);

      const inlined = await inlineFileUrls(
        [message],
        backendOrigin,
        agentSession,
      );

      const sent = inlinedBytes(inlined[0]);
      const meta = await sharp(sent).metadata();
      expect(sent.equals(oversizedVariant)).toBe(false);
      expect(Math.max(meta.width, meta.height)).toBeLessThanOrEqual(
        MAX_MODEL_IMAGE_LONG_EDGE,
      );
      expect(mockLogger.warn).toHaveBeenCalledWith(
        { key },
        "Reduced image variant over the image cap, re-encoding",
      );
    });

    it("deletes the variant with the Session's files", async () => {
      const { message } = await storeImage(await oversizedJpeg(), "image/jpeg");
      await inlineFileUrls([message], backendOrigin, agentSession);
      expect(await storedFiles()).toHaveLength(2);

      await deleteStoredPrefix("org-1/ws-1/chat-1/");

      expect(await storedFiles()).toHaveLength(0);
    });

    it("sends an oversized animated GIF already in history unchanged", async () => {
      const bytes = await oversizedAnimatedGif();
      const { message } = await storeImage(bytes, "image/gif", "loop.gif");

      const inlined = await inlineFileUrls(
        [message],
        backendOrigin,
        agentSession,
      );

      expect(inlinedBytes(inlined[0]).equals(bytes)).toBe(true);
    });

    it("leaves an image it cannot decode unchanged", async () => {
      const bytes = Buffer.from("not really an image");
      const { message } = await storeImage(bytes, "image/png", "broken.png");

      const inlined = await inlineFileUrls(
        [message],
        backendOrigin,
        agentSession,
      );

      expect(inlinedBytes(inlined[0]).equals(bytes)).toBe(true);
    });
  });

  describe("extractFiles - untrusted media type", () => {
    it("should not store a file whose media type is outside the expected set", async () => {
      const htmlDataUrl = `data:text/html;base64,${Buffer.from(
        "<script>alert(1)</script>",
      ).toString("base64")}`;
      const messages: PlatypusUIMessage[] = [
        {
          id: "msg-1",
          role: "user",
          parts: [{ type: "file", url: htmlDataUrl, mediaType: "text/html" }],
        },
      ];

      const processed = await extractFiles(messages, {
        orgId: "org-1",
        workspaceId: "ws-1",
        agentSessionId: "chat-1",
      });

      expect((processed[0].parts[0] as FileUIPart).url).toBe(htmlDataUrl);
      const stored = (
        await fs.readdir(storage.dir, { recursive: true })
      ).flat();
      expect(stored.filter((f) => !String(f).endsWith(".meta"))).toHaveLength(
        0,
      );
    });

    it("should store a file whose media type is expected", async () => {
      const messages: PlatypusUIMessage[] = [
        {
          id: "msg-1",
          role: "user",
          parts: [
            { type: "file", url: createPngDataUrl(), mediaType: "image/png" },
          ],
        },
      ];

      const processed = await extractFiles(messages, {
        orgId: "org-1",
        workspaceId: "ws-1",
        agentSessionId: "chat-1",
      });

      expect((processed[0].parts[0] as FileUIPart).url).toMatch(
        /^storage:\/\/org-1\/ws-1\/chat-1\/msg-1\/0-[a-f0-9]{8}\.png$/,
      );
      expect(await countPngFiles(storage.dir)).toBe(1);
    });

    it("should store an unnamed binary type as .bin", async () => {
      const dataUrl = `data:application/octet-stream;base64,${Buffer.from(
        "binary",
      ).toString("base64")}`;
      const messages: PlatypusUIMessage[] = [
        {
          id: "msg-1",
          role: "user",
          parts: [
            {
              type: "file",
              url: dataUrl,
              mediaType: "application/octet-stream",
              filename: "report.pdf",
            },
          ],
        },
      ];

      const processed = await extractFiles(messages, {
        orgId: "org-1",
        workspaceId: "ws-1",
        agentSessionId: "chat-1",
      });

      expect((processed[0].parts[0] as FileUIPart).url).toMatch(
        /^storage:\/\/org-1\/ws-1\/chat-1\/msg-1\/0-[a-f0-9]{8}\.bin$/,
      );
    });
  });

  describe("extractFiles - untrusted message id", () => {
    it("should not store a file under a key escaping its session prefix", async () => {
      const messages: PlatypusUIMessage[] = [
        {
          id: "../../pwned",
          role: "user",
          parts: [
            { type: "file", url: createPngDataUrl(), mediaType: "image/png" },
          ],
        },
      ];

      const processed = await extractFiles(messages, {
        orgId: "org-1",
        workspaceId: "ws-1",
        agentSessionId: "chat-1",
      });

      expect((processed[0].parts[0] as FileUIPart).url).toBe(
        createPngDataUrl(),
      );
      expect(await countPngFiles(storage.dir)).toBe(0);
    });

    it("should store a file under a well-formed message id", async () => {
      const messages: PlatypusUIMessage[] = [
        {
          id: "msg-1",
          role: "user",
          parts: [
            { type: "file", url: createPngDataUrl(), mediaType: "image/png" },
          ],
        },
      ];

      const processed = await extractFiles(messages, {
        orgId: "org-1",
        workspaceId: "ws-1",
        agentSessionId: "chat-1",
      });

      expect((processed[0].parts[0] as FileUIPart).url).toMatch(
        /^storage:\/\/org-1\/ws-1\/chat-1\/msg-1\/0-[0-9a-f]{8}\.png$/,
      );
    });
  });
});
