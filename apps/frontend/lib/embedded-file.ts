import { toast } from "sonner";

const EMBEDDED_TEXT = /^data:text\/[^,]*;base64,/i;

export function isEmbeddedFile(url: string): boolean {
  return /^data:/i.test(url);
}

export function isEmbeddedText(url: string): boolean {
  return EMBEDDED_TEXT.test(url);
}

// why: browsers refuse to open a data: URL in a tab. A blob: page runs with this app's origin, so an uploaded HTML file must open as plain text, never as a page
export function openEmbeddedText(url: string): void {
  try {
    const bytes = Uint8Array.from(
      atob(url.slice(url.indexOf(",") + 1)),
      (char) => char.charCodeAt(0),
    );
    const blobUrl = URL.createObjectURL(
      new Blob([bytes], { type: "text/plain;charset=utf-8" }),
    );
    window.open(blobUrl, "_blank", "noopener");
    // why: the new tab reads the blob after this returns
    setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
  } catch {
    toast.error("Could not open this file");
  }
}
