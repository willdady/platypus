import { TriangleAlert } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

type ReadError = {
  readonly message?: string;
  readonly info?: { readonly error?: unknown };
};

// why: a form field slot is too short for ListError, so show a compact alert with retry
export function ReadErrorAlert({
  error,
  subject,
  onRetry,
}: {
  error: unknown;
  subject: string;
  onRetry?: () => void;
}) {
  const { message, info } = (error ?? {}) as ReadError;
  const reason = typeof info?.error === "string" ? info.error : message;

  return (
    <Alert variant="destructive">
      <TriangleAlert />
      <AlertTitle>Failed to load {subject}</AlertTitle>
      {(reason || onRetry) && (
        <AlertDescription>
          {reason && <span>{reason}</span>}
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
