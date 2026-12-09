import { copyWithToast } from "@/lib/clipboard";
import { invitationLink } from "@/lib/routes";

export function invitationUrl(token: string): string {
  return invitationLink(window.location.origin, token);
}

export function copyInvitationLink(token: string): Promise<boolean> {
  return copyWithToast(
    invitationUrl(token),
    "Invitation link copied",
    "Could not copy the invitation link",
  );
}
