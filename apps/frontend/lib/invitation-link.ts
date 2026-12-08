import { copyWithToast } from "@/lib/clipboard";
import { invitationLink } from "@/lib/routes";

// why: the row's button and the create dialog must copy the same link and say the same thing
export function copyInvitationLink(token: string): Promise<boolean> {
  return copyWithToast(
    invitationLink(window.location.origin, token),
    "Invitation link copied",
    "Could not copy the invitation link",
  );
}
