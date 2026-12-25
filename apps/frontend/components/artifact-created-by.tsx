"use client";

import Link from "next/link";
import { cn } from "@/lib/utils";

export function ArtifactCreatedBy({
  name,
  href,
  className,
}: {
  name?: string | null;
  href?: string;
  className?: string;
}) {
  if (!name) return null;
  return (
    <span
      className={cn(
        "inline-block max-w-full truncate align-bottom text-muted-foreground text-xs",
        className,
      )}
    >
      Created by{" "}
      {href ? (
        <Link
          href={href}
          title={name}
          className="text-foreground hover:underline"
        >
          {name}
        </Link>
      ) : (
        <span title={name} className="text-foreground">
          {name}
        </span>
      )}
    </span>
  );
}
