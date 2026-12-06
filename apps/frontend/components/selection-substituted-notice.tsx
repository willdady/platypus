import { TriangleAlert } from "lucide-react";
import type { SelectionSubstitution } from "@/lib/restore-selection";

const MISSING_LABEL: Record<SelectionSubstitution["missing"], string> = {
  agent: "Agent",
  provider: "Provider",
  model: "model",
};

function sentence({ missing, source }: SelectionSubstitution) {
  const label = MISSING_LABEL[missing];
  const gone =
    missing === "model" ? "was removed from its Provider" : "was deleted";
  const subject =
    source === "chat" ? `This chat's ${label}` : `The ${label} you last used`;
  return `${subject} ${gone}. Pick a model or Agent below to continue.`;
}

export function SelectionSubstitutedNotice({
  substitution,
}: {
  substitution: SelectionSubstitution | undefined;
}) {
  if (!substitution) return null;

  return (
    <div
      role="status"
      className="mx-3 mb-2 flex items-start self-stretch first:mt-3 gap-2 rounded-md border border-warning/30 bg-warning/10 p-3 text-sm text-warning-foreground"
    >
      <TriangleAlert className="mt-0.5 size-4 shrink-0" />
      <span>{sentence(substitution)}</span>
    </div>
  );
}
