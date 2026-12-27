"use client";

import { CopyRow } from "@/components/copy-row";
import { TokenDialog } from "@/components/bearer-token";
import { formatDateTime } from "@/lib/format-date";

export function A2aTokenDialog({
  token,
  expiresAt,
  cardUrl,
  onClose,
}: {
  token: string;
  expiresAt?: string | null;
  cardUrl: string | null;
  onClose: () => void;
}) {
  return (
    <TokenDialog
      description={
        cardUrl ? (
          <>
            Paste the agent card URL and this token into the A2A client. It
            sends the token as <code>Authorization: Bearer &lt;token&gt;</code>.
          </>
        ) : (
          <>
            Paste this token into the A2A client. It sends the token as{" "}
            <code>Authorization: Bearer &lt;token&gt;</code>. The agent card URL
            appears on this page once the backend URL is configured.
          </>
        )
      }
      lostHint="This is the only time the token is shown. If you lose it, regenerate it."
      onClose={onClose}
    >
      <CopyRow
        id="a2a-token"
        label="Token"
        value={token}
        copiedMessage="Token copied to clipboard"
      />
      {cardUrl && (
        <CopyRow
          id="a2a-token-card-url"
          label="Agent card URL"
          value={cardUrl}
          copiedMessage="Agent card URL copied to clipboard"
        />
      )}
      {expiresAt && (
        <p className="text-sm text-muted-foreground">
          Expires {formatDateTime(expiresAt)}.
        </p>
      )}
    </TokenDialog>
  );
}
