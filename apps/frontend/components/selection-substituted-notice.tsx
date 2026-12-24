import { COMPOSER_NOTICE_SLOT, ComposerNotice } from "./composer-notice";
import type { SelectionSubstitution } from "@/lib/restore-selection";

const MISSING_LABEL: Record<SelectionSubstitution["missing"], string> = {
  agent: "Agent",
  provider: "Provider",
  model: "model",
};

function sentence({ missing, source }: SelectionSubstitution) {
  const label = MISSING_LABEL[missing];
  const gone =
    missing === "model"
      ? "was removed from its Provider"
      : "is no longer available in this Workspace";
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
    <ComposerNotice tone="warning" className={COMPOSER_NOTICE_SLOT}>
      {sentence(substitution)}
    </ComposerNotice>
  );
}
