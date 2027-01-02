"use client";

import { appRoutes, withBasePath, workspaceRoutes } from "@/lib/routes";
import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import useSWR, { useSWRConfig } from "swr";
import { useInitialFocus } from "@/hooks/use-initial-focus";
import {
  useAuth,
  useAuthClient,
  useBackendUrl,
} from "@/components/auth-provider";
import { optionalFetcher, joinUrl } from "@/lib/utils";
import {
  ownWorkspacesUrl,
  scopedUrl,
  writeAt,
  type Serialized,
} from "@/lib/api-write";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Input } from "@/components/ui/input";
import { RevealableInput } from "@/components/ui/revealable-input";
import { Label } from "@/components/ui/label";
import { AuthShell } from "@/components/auth-shell";
import { LoadingRegion, SkeletonLine } from "@/components/list-skeletons";
import { Skeleton } from "@/components/ui/skeleton";
import type {
  InvitationAcceptResult,
  InvitationLinkResolution,
} from "@platypus/schemas";

export default function InviteTokenPage() {
  const { token } = useParams<{ token: string }>();
  const router = useRouter();
  const { user, refreshSession, isPending: isAuthPending } = useAuth();
  const authClient = useAuthClient();
  const backendUrl = useBackendUrl();
  const { mutate } = useSWRConfig();

  const [redeemToken] = useState(token);

  useEffect(() => {
    window.history.replaceState(null, "", withBasePath(appRoutes.invite));
  }, []);

  const {
    data,
    isLoading,
    mutate: refetchInvitation,
  } = useSWR<Serialized<InvitationLinkResolution> | null, unknown>(
    backendUrl && redeemToken
      ? joinUrl(backendUrl, `/invitation-links/${redeemToken}`)
      : null,
    optionalFetcher,
    { onError: () => {} },
  );

  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const nameInput = useInitialFocus<HTMLInputElement>(!isSigningIn);

  const enterWorkspace = ({
    organizationId,
    workspaceId,
  }: InvitationAcceptResult) =>
    router.push(workspaceRoutes(organizationId, workspaceId).root);

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setIsSubmitting(true);
    try {
      const outcome = await writeAt<InvitationAcceptResult>(
        joinUrl(backendUrl, `/invitation-links/${redeemToken}/register`),
        { method: "POST", data: { name, password } },
      );
      if (outcome.outcome !== "success") {
        setFormError(outcome.message);
        if (outcome.outcome === "conflict") {
          setIsSigningIn(true);
          setPassword("");
        }
        return;
      }
      await refreshSession();
      void mutate(ownWorkspacesUrl(backendUrl));
      enterWorkspace(outcome.data);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data) return;
    setFormError(null);
    setIsSubmitting(true);
    try {
      const result = await authClient.signIn.email({
        email: data.email,
        password,
      });
      if (result.error) {
        setFormError(result.error.message || "Sign in failed");
        return;
      }
      await refreshSession();
      setPassword("");
    } catch {
      setFormError("Sign in failed. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleAccept = async () => {
    setFormError(null);
    setIsSubmitting(true);
    const outcome = await writeAt<InvitationAcceptResult>(
      joinUrl(backendUrl, `/invitation-links/${redeemToken}/accept`),
      { method: "POST" },
    );
    setIsSubmitting(false);
    if (outcome.outcome !== "success") {
      setFormError(outcome.message);
      return;
    }
    void mutate(scopedUrl(backendUrl, "organizations", {}));
    void mutate(ownWorkspacesUrl(backendUrl));
    enterWorkspace(outcome.data);
  };

  const handleSignOut = async () => {
    await authClient.signOut();
  };

  if (isLoading || isAuthPending) {
    return (
      <AuthShell>
        <LoadingRegion
          label="Loading invitation"
          className="flex flex-col gap-8"
        >
          <div className="flex flex-col items-center">
            <SkeletonLine lineClassName="h-8" className="h-6 w-44" />
            <SkeletonLine
              lineClassName="mt-2 h-6"
              className="h-4 w-64 max-w-full"
            />
          </div>
          <div className="flex flex-col gap-4">
            {["w-10", "w-12", "w-16"].map((width) => (
              <div key={width} className="flex flex-col gap-2">
                <SkeletonLine lineClassName="h-3.5" className={width} />
                <Skeleton className="h-9 w-full" />
              </div>
            ))}
            <Skeleton className="h-9 w-full" />
          </div>
          <div className="flex h-9 items-center justify-center">
            <Skeleton className="h-3.5 w-52" />
          </div>
        </LoadingRegion>
      </AuthShell>
    );
  }

  if (data === null) {
    return (
      <AuthShell title="Invitation not found" className="gap-4 text-center">
        <p className="text-muted-foreground">
          This invitation link is not valid. It may have already been used,
          declined, or expired. Ask whoever invited you to send a new one.
        </p>
      </AuthShell>
    );
  }

  if (!data) {
    return (
      <AuthShell title="Couldn't load invitation" className="gap-4 text-center">
        <p className="text-muted-foreground">
          This invitation couldn&apos;t be loaded. Try again in a moment.
        </p>
        <Button onClick={() => void refetchInvitation()} className="w-full">
          Retry
        </Button>
      </AuthShell>
    );
  }

  if (user && user.email !== data.email) {
    return (
      <AuthShell title="Wrong account" className="gap-4 text-center">
        <p className="text-muted-foreground">
          This invitation to join{" "}
          <span className="font-bold">{data.organizationName}</span> was sent to{" "}
          <span className="font-bold">{data.email}</span>, but you are signed in
          as <span className="font-bold">{user.email}</span>.
        </p>
        <Button onClick={handleSignOut} className="w-full">
          Sign out
        </Button>
      </AuthShell>
    );
  }

  if (user && user.email === data.email) {
    return (
      <AuthShell
        title="You're invited"
        description={
          <>
            Join <span className="font-bold">{data.organizationName}</span> as{" "}
            {data.email}.
          </>
        }
        className="gap-6 text-center"
      >
        {formError && (
          <Alert variant="destructive">
            <AlertDescription>{formError}</AlertDescription>
          </Alert>
        )}
        <Button
          onClick={handleAccept}
          className="w-full"
          disabled={isSubmitting}
        >
          {isSubmitting ? "Accepting invitation..." : "Accept invitation"}
        </Button>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="You're invited"
      description={
        <>
          {isSigningIn ? "Sign in to join " : "Create an account to join "}
          <span className="font-bold">{data.organizationName}</span>.
        </>
      }
    >
      <form
        onSubmit={isSigningIn ? handleSignIn : handleRegister}
        className="flex flex-col gap-4"
      >
        {formError && (
          <Alert variant="destructive">
            <AlertDescription>{formError}</AlertDescription>
          </Alert>
        )}

        <div className="flex flex-col gap-2">
          <Label htmlFor="email">Email</Label>
          <Input id="email" type="email" value={data.email} disabled readOnly />
        </div>

        {!isSigningIn && (
          <div className="flex flex-col gap-2">
            <Label htmlFor="name">Name</Label>
            <Input
              id="name"
              ref={nameInput}
              type="text"
              placeholder="Your name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </div>
        )}

        <div className="flex flex-col gap-2">
          <Label htmlFor="password">Password</Label>
          <RevealableInput
            id="password"
            placeholder={
              isSigningIn ? "Your password" : "At least 8 characters"
            }
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            minLength={isSigningIn ? undefined : 8}
            required
            disabled={isSubmitting}
          />
        </div>

        <Button type="submit" className="w-full" disabled={isSubmitting}>
          {isSubmitting
            ? isSigningIn
              ? "Signing in..."
              : "Accepting invitation..."
            : isSigningIn
              ? "Sign in"
              : "Accept invitation"}
        </Button>
      </form>
      <Button
        variant="link"
        className="w-full"
        disabled={isSubmitting}
        onClick={() => {
          setIsSigningIn(!isSigningIn);
          setFormError(null);
          setPassword("");
        }}
      >
        {isSigningIn
          ? "Need an account? Create one"
          : "Already have an account? Sign in"}
      </Button>
    </AuthShell>
  );
}
