"use client";

import { MAIN_CONTENT_ID } from "@/components/skip-link";
import { RouteError, type ErrorBoundaryProps } from "@/components/route-error";

export default function RootError({ error, retry }: ErrorBoundaryProps) {
  return (
    <main id={MAIN_CONTENT_ID} className="h-dvh overflow-y-auto">
      <div className="flex min-h-full items-center justify-center">
        <RouteError error={error} retry={retry} source="segment" />
      </div>
    </main>
  );
}
