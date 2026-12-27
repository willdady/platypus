"use client";

import { RouteError, type ErrorBoundaryProps } from "@/components/route-error";

export default function OrgHomeError({ error, retry }: ErrorBoundaryProps) {
  return <RouteError error={error} retry={retry} source="segment" />;
}
