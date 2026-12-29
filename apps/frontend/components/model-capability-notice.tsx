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
        This model reads no file types natively. Text files, PDFs and DOCX are
        sent as text; other files are rejected.
      </FieldWarning>
    </FieldDescription>
  );
}
