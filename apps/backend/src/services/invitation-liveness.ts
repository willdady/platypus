export type InvitationLiveness = {
  status: string;
  expiresAt: Date | string;
};

export const isInvitationLive = (
  invitation: InvitationLiveness,
  now: Date = new Date(),
): boolean =>
  invitation.status === "pending" &&
  new Date(invitation.expiresAt).getTime() > now.getTime();
