import type { Chat } from "@platypus/schemas";
import { COMPOSER_NOTICE_SLOT, ComposerNotice } from "./composer-notice";

export const CHAT_UPGRADE_DOCS_URL =
  "https://docs.platypus.chat/self-hosting/upgrading#upgrading-to-50";

type ChatUpgradeNoticeInput = {
  chatData: Pick<Chat, "agentId" | "affectedByUpgrade"> | null | undefined;
  agentId: string;
  isResolved: boolean;
};

export function chatUpgradeNoticeShown({
  chatData,
  agentId,
  isResolved,
}: ChatUpgradeNoticeInput): boolean {
  if (chatData === undefined) return false;
  if (chatData === null) return isResolved && !agentId;
  return chatData.affectedByUpgrade ?? !chatData.agentId;
}

export function ChatUpgradeNotice(props: ChatUpgradeNoticeInput) {
  if (!chatUpgradeNoticeShown(props)) return null;

  return (
    <ComposerNotice tone="info" className={COMPOSER_NOTICE_SLOT}>
      This Chat is deleted on upgrading to 5.0.{" "}
      <a
        href={CHAT_UPGRADE_DOCS_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="underline underline-offset-2 hover:text-foreground"
      >
        Read the upgrade docs
      </a>{" "}
      to prepare.
    </ComposerNotice>
  );
}
