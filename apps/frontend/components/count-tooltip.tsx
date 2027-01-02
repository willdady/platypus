import type { ReactNode } from "react";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

export function NameListTooltip({
  names,
  children,
}: {
  names: readonly string[];
  children: ReactNode;
}) {
  if (!names.length) return children;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>
        <ul className="text-left">
          {names.map((name, index) => (
            <li key={index}>{name}</li>
          ))}
        </ul>
      </TooltipContent>
    </Tooltip>
  );
}

export function CountTooltip({
  icon,
  noun,
  names,
}: {
  icon: ReactNode;
  noun: string;
  names: readonly string[];
}) {
  const count = names.length;
  const countLabel = `${count} ${noun}${count !== 1 ? "s" : ""}`;
  const label = (
    <span className="flex shrink-0 items-center gap-1 cursor-default whitespace-nowrap">
      {icon}
      {names.length > 0 ? (
        <>
          <span aria-hidden="true">{countLabel}</span>
          <span className="sr-only">
            {countLabel}: {names.join(", ")}
          </span>
        </>
      ) : (
        countLabel
      )}
    </span>
  );
  return <NameListTooltip names={names}>{label}</NameListTooltip>;
}
