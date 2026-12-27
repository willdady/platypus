"use client";

import { cn } from "@/lib/utils";
import { type CSSProperties, type ElementType, memo, useMemo } from "react";

export type TextShimmerProps = {
  children: string;
  as?: ElementType;
  className?: string;
  duration?: number;
  spread?: number;
};

function ShimmerComponent({
  children,
  as: Component = "p",
  className,
  duration = 2,
  spread = 2,
}: TextShimmerProps) {
  const dynamicSpread = useMemo(
    () => (children?.length ?? 0) * spread,
    [children, spread],
  );

  return (
    <Component
      className={cn(
        "relative inline-block animate-[shimmer_linear_infinite] bg-[length:250%_100%,auto] bg-clip-text text-transparent",
        "[--bg:linear-gradient(90deg,#0000_calc(50%-var(--spread)),var(--color-background),#0000_calc(50%+var(--spread)))] [background-image:var(--bg),linear-gradient(var(--color-muted-foreground),var(--color-muted-foreground))] [background-repeat:no-repeat,padding-box]",
        // why: under reduced motion the text stays put but muted, so it reads as working
        "motion-reduce:animate-none motion-reduce:[background-image:none] motion-reduce:text-muted-foreground",
        className,
      )}
      style={
        {
          "--spread": `${dynamicSpread}px`,
          animationDuration: `${duration}s`,
        } as CSSProperties
      }
    >
      {children}
    </Component>
  );
}

export const Shimmer = memo(ShimmerComponent);
