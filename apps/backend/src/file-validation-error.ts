export type ImageReductionRefusal = "animated" | "cannot-shrink";

export const imageRefusalSentence = (
  reason: ImageReductionRefusal,
  files: string[],
): string => {
  const list = files.join(", ");
  const one = files.length === 1;
  switch (reason) {
    case "animated":
      return `${list} ${one ? "is" : "are"} an animated image too large to send to the model. Remove ${
        one ? "it" : "them"
      } or attach a still image.`;
    case "cannot-shrink":
      return `${list} ${one ? "is" : "are"} too large to send to the model, even after downscaling. Remove ${
        one ? "it" : "them"
      } or attach a smaller version.`;
  }
};

export type FileExtractionFailureStatus = "unextractable" | "too-large";

export type FileRejectionReason =
  "unsupported" | "animated" | FileExtractionFailureStatus;

export type FileRejection = { file: string; reason: FileRejectionReason };

const rejectionSentence = (
  reason: FileRejectionReason,
  files: string[],
): string => {
  const list = files.join(", ");
  const one = files.length === 1;
  switch (reason) {
    case "unsupported":
      return one
        ? `This model can't read the attached file "${list}". Remove it, or use an Agent whose model accepts it.`
        : `This model can't read these attached files: ${list}. Remove them, or use an Agent whose model accepts them.`;
    case "animated":
      return imageRefusalSentence("animated", files);
    case "unextractable":
      return `No readable text could be extracted from ${list} — ${
        one
          ? "it may be a scanned or image-only document"
          : "they may be scanned or image-only documents"
      }. Remove ${one ? "it" : "them"} or attach a text-based version.`;
    case "too-large":
      return `${list} ${one ? "is" : "are"} too large to extract text from. Remove ${
        one ? "it" : "them"
      } or attach a smaller version.`;
  }
};

export class FileValidationError extends Error {
  readonly files: string[];
  readonly rejections: FileRejection[];

  constructor(rejections: FileRejection[]) {
    const byReason = new Map<FileRejectionReason, string[]>();
    for (const { file, reason } of rejections) {
      byReason.set(reason, [...(byReason.get(reason) ?? []), file]);
    }
    super(
      [...byReason]
        .map(([reason, files]) => rejectionSentence(reason, files))
        .join(" "),
    );
    this.name = "FileValidationError";
    this.files = rejections.map((r) => r.file);
    this.rejections = rejections;
  }
}
