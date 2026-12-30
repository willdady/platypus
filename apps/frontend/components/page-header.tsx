import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export type PageHeaderProps = {
  title: ReactNode;
  icon?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
};

export function PageHeader({
  title,
  icon,
  description,
  actions,
}: PageHeaderProps) {
  const heading = (
    <h1
      className={cn(
        "text-2xl font-bold mb-4",
        icon && "flex items-center gap-2 [&>svg]:size-6 [&>svg]:shrink-0",
      )}
    >
      {icon}
      {title}
    </h1>
  );

  return (
    <>
      {actions ? (
        <div
          data-testid="page-header"
          className="flex items-start justify-between gap-4"
        >
          {heading}
          <div className="flex shrink-0 items-center gap-2">{actions}</div>
        </div>
      ) : (
        heading
      )}
      {description && (
        <p className="text-muted-foreground mb-6">{description}</p>
      )}
    </>
  );
}
