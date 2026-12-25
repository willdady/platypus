import { FieldDescription } from "@/components/ui/field";
import { FieldWarning } from "@/components/field-warning";

export function ModelCapabilityNotice({
  passthroughFileTypes,
}: {
  passthroughFileTypes: string[];
}) {
  if (passthroughFileTypes.length > 0) return null;

  return (
    <FieldDescription>
      <FieldWarning>
        This model doesn&apos;t natively accept file attachments. Non-text files
        sent to this Agent in a Session will be rejected — PDFs and DOCX are
        still readable, sent as extracted text.
      </FieldWarning>
    </FieldDescription>
  );
}
