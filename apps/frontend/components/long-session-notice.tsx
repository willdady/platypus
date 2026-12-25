"use client";

import Link from "next/link";
import { COMPOSER_NOTICE_SLOT, ComposerNotice } from "./composer-notice";

export const LONG_SESSION_NOTICE_MESSAGE =
  "This is a long session, and continuing resends all of it. If you're starting something new, a new session costs less.";

export function LongSessionNotice({ href }: { href: string }) {
  return (
    <ComposerNotice tone="info" className={COMPOSER_NOTICE_SLOT}>
      {LONG_SESSION_NOTICE_MESSAGE}{" "}
      <Link
        href={href}
        className="underline underline-offset-2 hover:text-foreground"
      >
        New session
      </Link>
    </ComposerNotice>
  );
}
