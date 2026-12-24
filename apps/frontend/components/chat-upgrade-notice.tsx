import type { Chat } from "@platypus/schemas";
import { COMPOSER_NOTICE_SLOT, ComposerNotice } from "./composer-notice";

export const CHAT_UPGRADE_DOCS_URL =
  "https://docs.platypus.chat/self-hosting/upgrading#upgrading-to-50";

type ChatUpgradeNoticeInput = {
  chatData: Pick<Chat, "affectedByUpgrade"> | null | undefined;
};

export function chatUpgradeNoticeShown({
  chatData,
}: ChatUpgradeNoticeInput): boolean {
  return chatData?.affectedByUpgrade === true;
}

export function ChatUpgradeNotice({ chatData }: ChatUpgradeNoticeInput) {
  if (!chatUpgradeNoticeShown({ chatData })) return null;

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
