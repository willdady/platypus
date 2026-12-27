"use client";

import { MAIN_CONTENT_ID } from "@/components/skip-link";
import { RouteError, type ErrorBoundaryProps } from "@/components/route-error";

export default function RootError({ error, retry }: ErrorBoundaryProps) {
  return (
    <main
      id={MAIN_CONTENT_ID}
      className="flex min-h-dvh items-center justify-center"
    >
      <RouteError error={error} retry={retry} source="segment" />
    </main>
  );
}
