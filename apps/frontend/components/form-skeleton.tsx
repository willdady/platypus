import type { ReactNode } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
} from "@/components/ui/card";
import { cn } from "@/lib/utils";

// why: each block mirrors its atom's box, so the swap never shifts the page

export function LabelSkeleton({ className }: { className?: string }) {
  return (
    <div className="flex h-[1lh] items-center text-sm leading-snug">
      <Skeleton className={cn("h-3.5 w-24", className)} />
    </div>
  );
}

// why: help text wraps sooner on a phone, so a pair reads [phone, desktop]
type Lines = number | readonly [phone: number, desktop: number];

export function DescriptionSkeleton({
  lines = 1,
  className,
}: {
  lines?: Lines;
  className?: string;
}) {
  const [phone, desktop] = typeof lines === "number" ? [lines, lines] : lines;
  return (
    <div className={cn("flex flex-col text-sm leading-normal", className)}>
      {Array.from({ length: phone }, (_, i) => (
        <div
          key={i}
          className={cn(
            "flex h-[1lh] items-center",
            i >= desktop && "sm:hidden",
          )}
        >
          <Skeleton
            className={cn("h-3.5", i === phone - 1 ? "w-2/3" : "w-full")}
          />
        </div>
      ))}
    </div>
  );
}

export function FormSkeletonSet({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("mb-6 flex flex-col gap-6", className)}>{children}</div>
  );
}

export function FormSkeletonGroup({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("flex w-full flex-col gap-7", className)}>
      {children}
    </div>
  );
}

export function FieldSkeleton({
  className,
  boxClassName,
  description = 0,
  counter = false,
}: {
  className?: string;
  boxClassName?: string;
  description?: Lines;
  counter?: boolean;
}) {
  return (
    <div className={cn("flex w-full flex-col gap-3", className)}>
      <LabelSkeleton />
      <Skeleton className={cn("h-9 w-full", boxClassName)} />
      {description !== 0 && (
        <DescriptionSkeleton
          lines={description}
          className={counter ? "-mt-1" : undefined}
        />
      )}
      {counter && <CounterSkeleton />}
    </div>
  );
}

function CounterSkeleton() {
  return (
    <div className="mt-1 flex h-4 items-center justify-end">
      <Skeleton className="h-3 w-12" />
    </div>
  );
}

export function TextareaSkeleton({
  className,
  heightClassName = "h-16",
  counter = false,
  description = 0,
  expandable = true,
}: {
  className?: string;
  heightClassName?: string;
  counter?: boolean;
  description?: Lines;
  expandable?: boolean;
}) {
  return (
    // why: ExpandableTextarea's label sits in its own mb-2 row, not the gap
    <div className={cn("flex w-full flex-col gap-3", className)}>
      <div className="flex flex-col">
        <div className={cn("mb-2 flex items-center", expandable && "h-6")}>
          <LabelSkeleton />
        </div>
        <Skeleton className={cn("w-full", heightClassName)} />
        {counter && <CounterSkeleton />}
      </div>
      {description !== 0 && <DescriptionSkeleton lines={description} />}
    </div>
  );
}

export function SwitchToggleSkeleton() {
  return <Skeleton className="h-[1.15rem] w-8 shrink-0 rounded-full" />;
}

export function SwitchRowSkeleton({
  className,
  description = 1,
  align = "start",
  leading,
}: {
  className?: string;
  description?: Lines;
  align?: "start" | "end";
  leading?: ReactNode;
}) {
  const toggle = <SwitchToggleSkeleton />;
  return (
    <div className={cn("flex w-full items-center gap-3", className)}>
      {align === "start" && toggle}
      <div className="flex flex-1 items-center gap-2">
        {leading}
        <div className="flex flex-1 flex-col gap-1">
          <LabelSkeleton className="w-28" />
          {description !== 0 && <DescriptionSkeleton lines={description} />}
        </div>
      </div>
      {align === "end" && toggle}
    </div>
  );
}

export function SwitchCardSkeleton({
  className,
  rows = 4,
  description = false,
  leading,
}: {
  className?: string;
  rows?: number;
  description?: boolean;
  leading?: ReactNode;
}) {
  return (
    <Card className={className}>
      <CardHeader>
        <Skeleton className="h-4 w-24" />
      </CardHeader>
      <CardContent>
        {description && <DescriptionSkeleton className="mb-4" />}
        <SwitchGridSkeleton rows={rows} leading={leading} />
      </CardContent>
    </Card>
  );
}

// why: ListState's dashed frame around one line of text
export function EmptyListSkeleton() {
  return <Skeleton className="h-22 w-full rounded-lg" />;
}

export function ReferenceCardSkeleton({
  className,
  description = false,
  children,
}: {
  className?: string;
  description?: boolean;
  children?: ReactNode;
}) {
  return (
    <Card className={className}>
      <CardHeader>
        <Skeleton className="h-4 w-24" />
        {description && (
          <CardDescription className="flex h-10 flex-col sm:h-5">
            <Skeleton className="my-[3px] h-3.5 w-3/4" />
          </CardDescription>
        )}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {children}
        <EmptyListSkeleton />
        <Skeleton className="h-8 w-18" />
      </CardContent>
    </Card>
  );
}

export function SwitchGridSkeleton({
  className,
  rows = 4,
  leading,
}: {
  className?: string;
  rows?: number;
  leading?: ReactNode;
}) {
  return (
    <div className={cn("grid grid-cols-1 gap-4 sm:grid-cols-2", className)}>
      {Array.from({ length: rows }, (_, i) => (
        <SwitchRowSkeleton key={i} leading={leading} />
      ))}
    </div>
  );
}

export function CollapsibleSkeleton({ className }: { className?: string }) {
  return (
    <div className={cn("flex h-7 items-center gap-1.5", className)}>
      <Skeleton className="h-3 w-24" />
      <Skeleton className="size-3.5" />
    </div>
  );
}

export function FooterSkeleton({
  className,
  buttons = 1,
}: {
  className?: string;
  buttons?: number;
}) {
  return (
    <div className={cn("flex gap-2", className)}>
      {Array.from({ length: buttons }, (_, i) => (
        <Skeleton key={i} className={cn("h-9", i === 0 ? "w-20" : "w-24")} />
      ))}
    </div>
  );
}

export function AvatarSkeleton({ className }: { className?: string }) {
  return (
    <div className={cn("flex flex-col items-center", className)}>
      <Skeleton className="size-20 rounded-full" />
      <div className="h-7" />
    </div>
  );
}

export function SkillBundleSkeleton() {
  return (
    <Card>
      <CardHeader>
        <Skeleton className="h-4 w-20" />
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <DescriptionSkeleton lines={[4, 2]} />
        <EmptyListSkeleton />
        <div className="flex flex-wrap gap-2">
          <Skeleton className="h-9 w-24" />
          <Skeleton className="h-9 w-36" />
        </div>
      </CardContent>
    </Card>
  );
}

export function DefaultFormSkeleton() {
  return (
    <>
      <FormSkeletonSet>
        <FormSkeletonGroup>
          <FieldSkeleton />
          <TextareaSkeleton />
        </FormSkeletonGroup>
      </FormSkeletonSet>
      <FooterSkeleton />
    </>
  );
}
