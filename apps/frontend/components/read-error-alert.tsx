import type { ReactNode } from "react";
import { TriangleAlert } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { readErrorReason } from "@/lib/read-error";

// why: a form field slot is too short for ListError, so show a compact alert with retry
export function ReadErrorAlert({
  error,
  subject,
  onRetry,
  note,
}: {
  error: unknown;
  subject: string;
  onRetry?: () => void;
  note?: ReactNode;
}) {
  const reason = readErrorReason(error);

  return (
    <Alert variant="destructive">
      <TriangleAlert />
      <AlertTitle>Failed to load {subject}</AlertTitle>
      {(reason || note || onRetry) && (
        <AlertDescription>
          {reason && <span>{reason}</span>}
          {note && <span>{note}</span>}
          {onRetry && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onRetry()}
            >
              Retry
            </Button>
          )}
        </AlertDescription>
      )}
    </Alert>
  );
}
