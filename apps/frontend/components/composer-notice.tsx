import type { ReactNode } from "react";
import { Info, TriangleAlert, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

type Tone = "info" | "warning";

const TONE: Record<Tone, { icon: LucideIcon; className: string }> = {
  info: { icon: Info, className: "bg-muted/50 text-muted-foreground" },
  warning: {
    icon: TriangleAlert,
    className: "border-warning/30 bg-warning/10 text-warning-foreground",
  },
};

// why: warning only when the send is blocked or a choice was replaced; info says what will happen
export function ComposerNotice({
  tone,
  icon,
  className,
  children,
}: {
  tone: Tone;
  icon?: LucideIcon;
  className?: string;
  children: ReactNode;
}) {
  const Icon = icon ?? TONE[tone].icon;
  return (
    <div
      role="status"
      className={cn(
        "flex items-start gap-2 rounded-md border p-3 text-sm",
        TONE[tone].className,
        className,
      )}
    >
      <Icon className="mt-0.5 size-4 shrink-0" />
      <span>{children}</span>
    </div>
  );
}

// why: one inset for every notice stacked above the textarea
export const COMPOSER_NOTICE_SLOT = "mx-3 mb-2 self-stretch first:mt-3";
