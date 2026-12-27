import type { BearerTokenStatus } from "@platypus/schemas";

export const TOKEN_STATUS_LABELS: Record<BearerTokenStatus, string> = {
  none: "No token",
  active: "Active",
  expiring: "Expiring soon",
  expired: "Expired",
};

export const TOKEN_STATUS_VARIANTS: Record<
  BearerTokenStatus,
  "secondary" | "outline" | "destructive" | "warning"
> = {
  none: "destructive",
  active: "outline",
  expiring: "warning",
  expired: "destructive",
};
