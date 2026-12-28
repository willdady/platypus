"use client";

import {
  FieldGroup,
  FieldSet,
  FieldDescription,
  FieldError,
  FieldTitle,
} from "@/components/ui/field";
import {
  HEADER_ROW_LABELS,
  KeyValueRowsEditor,
  duplicateHeaderErrors,
  recordToRows,
  rowsToRecord,
  type KeyValueRow,
} from "@/components/key-value-rows-editor";
import { FormTextField } from "@/components/form-text-field";
import { FormSelectField } from "@/components/form-select-field";
import { FormAdvancedSection } from "@/components/form-advanced-section";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert";
import { ReadOnlyAlert } from "@/components/read-only-alert";
import { SelectGroup, SelectItem, SelectLabel } from "@/components/ui/select";
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog";
import { DetailFormState } from "@/components/detail-form-state";
import { FormFooterButtons } from "@/components/form-footer-buttons";
import {
  FieldSkeleton,
  FooterSkeleton,
  FormSkeletonGroup,
  FormSkeletonSet,
} from "@/components/form-skeleton";
import { Skeleton } from "@/components/ui/skeleton";
import { useState, useEffect, useRef } from "react";
import { useEntityDelete, useEntityForm } from "@/hooks/use-entity-form";
import { useMutation } from "@/hooks/use-mutation";
import { useRouter } from "next/navigation";
import { type MCP, type McpResponse } from "@platypus/schemas";
import { joinUrl } from "@/lib/utils";
import { scopedPath, writeAt, type Serialized } from "@/lib/api-write";
import { toastGuidanceOrError } from "@/lib/apply-write-outcome";
import { toast } from "sonner";
import { useBackendUrl } from "@/components/auth-provider";
import { useCanConfigureWorkspaceResource } from "@/hooks/use-can-configure-workspace-resource";
import {
  Plug,
  Check,
  X,
  ExternalLink,
  ShieldCheck,
  ShieldOff,
} from "lucide-react";
import {
  OAUTH_MCP_SUCCESS_EVENT,
  OAUTH_MCP_ERROR_EVENT,
} from "@/lib/constants";
import { orgRoutes, workspaceRoutes } from "@/lib/routes";

type McpResponseView = Serialized<McpResponse>;

type McpFormData = Omit<
  MCP,
  "id" | "createdAt" | "updatedAt" | "workspaceId" | "oauthAuthorized" | "slug"
> & {
  headerRows: KeyValueRow[];
};

// why: the form shows both OAuth grants under one Auth option; authType keeps them apart
function takesOAuthClient(authType: McpFormData["authType"]) {
  return authType === "OAuth" || authType === "ClientCredentials";
}

// why: Save and Test connection send the same fields, so the two can't drift apart
function toMcpPayload(data: McpFormData, seededClientId: string) {
  return {
    name: data.name,
    url: data.url,
    headers: rowsToRecord(data.headerRows, undefined),
    authType: data.authType,
    bearerToken: data.authType === "Bearer" ? data.bearerToken : undefined,
    // why: a URL or grant change drops the saved client, so client credentials always resend the ID
    oauthClientId:
      data.authType === "ClientCredentials" ||
      (data.authType === "OAuth" && data.oauthClientId !== seededClientId)
        ? data.oauthClientId
        : undefined,
    oauthClientSecret:
      takesOAuthClient(data.authType) && data.oauthClientSecret
        ? data.oauthClientSecret
        : undefined,
    oauthIssuer:
      data.authType === "ClientCredentials" && data.oauthIssuer?.trim()
        ? data.oauthIssuer.trim()
        : undefined,
    // why: the field shows the saved scopes, so a blank one was emptied and must clear them
    oauthRequestedScope: takesOAuthClient(data.authType)
      ? (data.oauthRequestedScope?.trim() ?? "")
      : undefined,
  };
}

const RETRACTABLE_FIELDS = [
  "name",
  "url",
  "bearerToken",
  "oauthClientId",
  "oauthClientSecret",
  "oauthIssuer",
  "oauthRequestedScope",
  "headers",
] as const;

function McpFormSkeleton({
  className,
  editing,
}: {
  className?: string;
  editing: boolean;
}) {
  return (
    <div className={className}>
      <FormSkeletonSet>
        <FormSkeletonGroup>
          <FieldSkeleton />
          <FieldSkeleton description={1} />
          <div className="grid grid-cols-3 gap-4">
            <FieldSkeleton className="col-span-1" />
          </div>
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <Skeleton className="h-3.5 w-28" />
              <Skeleton className="h-3.5 w-2/3" />
            </div>
            <Skeleton className="h-8 w-28" />
          </div>
        </FormSkeletonGroup>
        <Skeleton className="h-9 w-40" />
      </FormSkeletonSet>
      <FooterSkeleton buttons={editing ? 2 : 1} />
    </div>
  );
}

function McpForm({
  classNames,
  orgId,
  workspaceId,
  mcpId,
}: {
  classNames?: string;
  orgId: string;
  workspaceId?: string;
  mcpId?: string;
}) {
  const backendUrl = useBackendUrl();

  const scope = workspaceId ? { orgId, workspaceId } : { orgId };
  const collectionUrl = scopedPath("mcps", scope);
  const listPath = workspaceId
    ? workspaceRoutes(orgId, workspaceId).settings.mcp
    : orgRoutes(orgId).settings.mcp;
  const editPath = (id: string) =>
    workspaceId
      ? workspaceRoutes(orgId, workspaceId).settings.mcpDetail(id)
      : orgRoutes(orgId).settings.mcpDetail(id);

  const [testResult, setTestResult] = useState<{
    success: boolean;
    toolNames?: string[];
    invalidToolNames?: string[];
    error?: string;
  } | null>(null);
  const [isAuthorizing, setIsAuthorizing] = useState(false);
  const popupPollRef = useRef<ReturnType<typeof setInterval>>(undefined);
  const stopPopupPoll = () => {
    clearInterval(popupPollRef.current);
    popupPollRef.current = undefined;
  };
  useEffect(() => stopPopupPoll, []);
  const seededClientId = useRef("");

  const router = useRouter();

  const {
    record: mcp,
    mutateRecord: mutateMcp,
    loadState,
    formData,
    setFormData,
    seedFormData,
    validationErrors,
    clearErrors,
    isSubmitting,
    canSubmit,
    toFieldChange: toFieldChangeBase,
    submit,
    runCheck,
  } = useEntityForm<
    McpFormData,
    { id: string; oauthClientId?: string | null },
    McpResponseView
  >({
    initialData: {
      name: "",
      url: "",
      authType: "None",
      bearerToken: "",
      oauthClientId: "",
      oauthClientSecret: "",
      oauthIssuer: "",
      oauthRequestedScope: "",
      headerRows: [],
    },
    entity: "mcps",
    scope,
    id: mcpId,
    fromRecord: (mcp) => ({
      name: mcp.name,
      url: mcp.url || "",
      authType: mcp.authType,
      bearerToken: mcp.bearerToken || "",
      oauthClientId: mcp.oauthClientId || "",
      oauthClientSecret: "",
      oauthIssuer: mcp.oauthIssuer || "",
      oauthRequestedScope: mcp.oauthRequestedScope || "",
      headerRows: recordToRows(mcp.headers),
    }),
    onSeed: (mcp) => {
      seededClientId.current = mcp.oauthClientId || "";
    },
    retractableFields: RETRACTABLE_FIELDS,
    check: (data) => duplicateHeaderErrors(data.headerRows),
    buildPayload: (data) => toMcpPayload(data, seededClientId.current),
    successMessage: () => (mcpId ? "MCP server updated" : "MCP server created"),
    onError: toastGuidanceOrError,
    failureMessage: "Failed to save MCP server",
  });

  const { dialogProps, openDeleteDialog } = useEntityDelete({
    entity: "mcps",
    scope,
    id: mcpId,
    successMessage: "MCP server deleted",
    onSuccess: () => router.push(listPath),
    guidanceOnForbidden: true,
  });

  const toFieldChange = (id: string) => (value: string) => {
    toFieldChangeBase(id)(value);
    setTestResult(null);
  };

  const handleSelectChange = (id: string, value: string) => {
    // why: a field that disappears can't clear its error, so authType retracts it here
    if (id === "authType") {
      clearErrors(
        id,
        "bearerToken",
        "oauthClientId",
        "oauthClientSecret",
        "oauthIssuer",
        "oauthRequestedScope",
      );
    } else clearErrors(id);

    setFormData((prevData) => ({
      ...prevData,
      [id]: value,
    }));

    setTestResult(null);
  };

  // why: a client belongs to one grant, and saving a grant change drops it, so the form drops it too
  const handleGrantChange = (value: string) => {
    clearErrors("oauthClientId", "oauthClientSecret", "oauthIssuer");
    setFormData((prevData) => ({
      ...prevData,
      authType: value as McpFormData["authType"],
      oauthClientId: "",
      oauthClientSecret: "",
    }));
    setTestResult(null);
  };

  // why: silent — the OAuth redirect that follows is the feedback, so no save toast
  const saveMcp = async ({
    silent = false,
  }: { silent?: boolean } = {}): Promise<string | null> => {
    const saved = await submit({ silent });
    if (saved) {
      const stored = saved.oauthClientId ?? "";
      seededClientId.current = stored;
      seedFormData((prev) => ({ ...prev, oauthClientId: stored }));
    }
    return saved?.id ?? null;
  };

  const handleSubmit = async () => {
    const savedId = await saveMcp();
    if (savedId) {
      router.push(listPath);
    }
  };

  const { run: handleTestConnection, pending: isTesting } = useMutation(
    async () => {
      setTestResult(null);
      if (!runCheck()) return;

      const payload = toMcpPayload(formData, seededClientId.current);

      const testUrl = mcpId
        ? joinUrl(backendUrl, `${collectionUrl}/${mcpId}/test`)
        : joinUrl(backendUrl, `${collectionUrl}/test`);

      const outcome = await writeAt<{
        success: boolean;
        toolNames?: string[];
        invalidToolNames?: string[];
        error?: string;
      }>(testUrl, {
        method: "POST",
        data: payload,
      });

      if (outcome.outcome === "success" && outcome.data.success) {
        setTestResult({
          success: true,
          toolNames: outcome.data.toolNames,
          invalidToolNames: outcome.data.invalidToolNames,
        });
      } else if (outcome.outcome === "success") {
        setTestResult({
          success: false,
          error: outcome.data.error || "Failed to connect to MCP server",
        });
      } else {
        setTestResult({
          success: false,
          error: outcome.message,
        });
      }
    },
  );

  useEffect(() => {
    const onMessage = (
      event: MessageEvent<{ type?: string; message?: string } | null>,
    ) => {
      if (event.origin !== window.location.origin) return;
      if (event.data?.type === OAUTH_MCP_SUCCESS_EVENT) {
        void mutateMcp();
        toast.success("OAuth authorization completed");
        setIsAuthorizing(false);
      } else if (event.data?.type === OAUTH_MCP_ERROR_EVENT) {
        toast.error(event.data.message || "OAuth authorization failed");
        setIsAuthorizing(false);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [mutateMcp]);

  const handleOAuthAuthorize = async () => {
    setIsAuthorizing(true);

    try {
      let resolvedMcpId = mcpId;
      if (!resolvedMcpId) {
        resolvedMcpId = (await saveMcp({ silent: true })) ?? undefined;
        if (!resolvedMcpId) {
          setIsAuthorizing(false);
          return;
        }
      } else {
        const savedId = await saveMcp({ silent: true });
        if (!savedId) {
          setIsAuthorizing(false);
          return;
        }
      }

      const authorizeUrl = joinUrl(
        backendUrl,
        `${collectionUrl}/${resolvedMcpId}/oauth/authorize${
          oauthAuthorized ? "?force=true" : ""
        }`,
      );
      const outcome = await writeAt<{
        alreadyAuthorized?: boolean;
        authorizationUrl?: string;
        error?: string;
      }>(authorizeUrl, { method: "POST" });

      if (outcome.outcome !== "success") {
        toast.error(outcome.message);
        if (!mcpId && resolvedMcpId) {
          router.replace(editPath(resolvedMcpId));
        }
        setIsAuthorizing(false);
        return;
      }
      const data = outcome.data;

      if (data.alreadyAuthorized) {
        toast.success("Already authorized");
        void mutateMcp();
        setIsAuthorizing(false);
        return;
      }

      if (data.authorizationUrl) {
        // why: adopt the edit URL after creating, so a retry updates it instead of duplicating
        if (!mcpId && resolvedMcpId) {
          router.replace(editPath(resolvedMcpId));
        }
        // why: a popup, not a redirect — Back would restore stale auth state from bfcache
        const width = 600;
        const height = 700;
        const left = window.screenX + (window.outerWidth - width) / 2;
        const top = window.screenY + (window.outerHeight - height) / 2;
        const popup = window.open(
          data.authorizationUrl,
          "mcp-oauth",
          `width=${width},height=${height},left=${left},top=${top},popup=yes`,
        );

        if (!popup) {
          window.location.replace(data.authorizationUrl);
        } else {
          // why: poll for close — a provider 400 closes the popup without a postMessage
          stopPopupPoll();
          popupPollRef.current = setInterval(() => {
            if (popup.closed) {
              stopPopupPoll();
              setIsAuthorizing(false);
            }
          }, 500);
        }
      } else {
        toast.error(data.error || "Failed to start OAuth authorization");

        if (!mcpId && resolvedMcpId) {
          router.replace(editPath(resolvedMcpId));
        }
        setIsAuthorizing(false);
      }
    } catch (error) {
      console.error("OAuth authorize error:", error);
      toast.error("Failed to start OAuth authorization");
      setIsAuthorizing(false);
    }
  };

  const { run: handleOAuthRevoke, pending: isRevoking } = useMutation(
    async () => {
      if (!mcpId) return;

      const outcome = await writeAt(
        joinUrl(backendUrl, `${collectionUrl}/${mcpId}/oauth/revoke`),
        { method: "POST" },
      );

      if (outcome.outcome === "success") {
        toast.success("OAuth authorization revoked");
        void mutateMcp();
        setTestResult(null);
      } else {
        toast.error(outcome.message);
      }
    },
  );

  const oauthAuthorized = mcp?.oauthAuthorized === true;
  const inOAuthGroup = takesOAuthClient(formData.authType);
  const isClientCredentials = formData.authType === "ClientCredentials";
  // why: the backend withholds a saved secret from a new URL, grant, client ID or issuer
  const keepsSavedSecret =
    !!mcp?.oauthClientId &&
    mcp.authType === formData.authType &&
    mcp.url === formData.url &&
    mcp.oauthClientId === formData.oauthClientId &&
    (!isClientCredentials ||
      (mcp.oauthIssuer ?? "") === (formData.oauthIssuer?.trim() ?? ""));

  const canConfigureInWorkspace = useCanConfigureWorkspaceResource("mcp");
  const isSharedReadOnly = !!workspaceId && mcp?.scope === "organization";
  const isDelegationReadOnly = !!workspaceId && !canConfigureInWorkspace;
  const readOnly = isSharedReadOnly || isDelegationReadOnly;

  const form = (
    <form
      noValidate
      className={classNames}
      onSubmit={(e) => {
        e.preventDefault();
        void handleSubmit();
      }}
    >
      {isSharedReadOnly ? (
        <ReadOnlyAlert>
          This MCP server is managed at the Organization level and cannot be
          edited from this Workspace.
        </ReadOnlyAlert>
      ) : (
        isDelegationReadOnly && (
          <ReadOnlyAlert>
            Owner-managed MCP servers are turned off for this Workspace, so only
            an Organization admin can manage its MCP servers.
          </ReadOnlyAlert>
        )
      )}
      <FieldSet className="mb-6">
        <FieldGroup>
          <FormTextField
            label="Name"
            name="name"
            placeholder="My MCP Server"
            value={formData.name}
            onChange={toFieldChange("name")}
            disabled={isSubmitting || readOnly}
            error={validationErrors.name}
            initialFocus
          />

          <FormTextField
            label="URL"
            name="url"
            type="url"
            placeholder="https://example.com/mcp"
            value={formData.url}
            onChange={toFieldChange("url")}
            disabled={isSubmitting || readOnly}
            error={validationErrors.url}
            description="The URL endpoint for the MCP integration."
          />

          <FieldGroup className="grid grid-cols-3 gap-4">
            <FormSelectField
              className="col-span-1"
              label="Auth"
              name="authType"
              value={inOAuthGroup ? "OAuth" : formData.authType}
              onValueChange={(value) => {
                // why: picking OAuth again keeps the chosen grant
                if (!(value === "OAuth" && inOAuthGroup)) {
                  handleSelectChange("authType", value);
                }
              }}
              disabled={isSubmitting || readOnly}
              placeholder="Select authentication type"
            >
              <SelectGroup>
                <SelectLabel>Authentication</SelectLabel>
                <SelectItem value="None">None</SelectItem>
                <SelectItem value="Bearer">Bearer</SelectItem>
                <SelectItem value="OAuth">OAuth</SelectItem>
              </SelectGroup>
            </FormSelectField>

            {inOAuthGroup && (
              <FormSelectField
                className="col-span-2"
                label="Grant type"
                name="oauthGrantType"
                value={formData.authType}
                onValueChange={handleGrantChange}
                disabled={isSubmitting || readOnly}
              >
                <SelectGroup>
                  <SelectLabel>Grant type</SelectLabel>
                  <SelectItem value="OAuth">
                    Authorization code (user)
                  </SelectItem>
                  <SelectItem value="ClientCredentials">
                    Client credentials (service account)
                  </SelectItem>
                </SelectGroup>
              </FormSelectField>
            )}

            {formData.authType === "Bearer" && (
              <FormTextField
                className="col-span-2"
                label="Bearer token"
                name="bearerToken"
                placeholder="Bearer token"
                value={formData.bearerToken ?? ""}
                onChange={toFieldChange("bearerToken")}
                disabled={isSubmitting || readOnly}
                error={validationErrors.bearerToken}
                // why: a password field invites the browser to fill the user's own login in
                autoComplete="new-password"
                revealable
                revealLabel="bearer token"
              />
            )}
          </FieldGroup>

          {inOAuthGroup && (
            <FieldGroup className="grid grid-cols-2 gap-4">
              {isClientCredentials && (
                <FormTextField
                  className="col-span-2"
                  label="Issuer"
                  name="oauthIssuer"
                  type="url"
                  placeholder="https://auth.example.com"
                  value={formData.oauthIssuer ?? ""}
                  onChange={toFieldChange("oauthIssuer")}
                  disabled={isSubmitting || readOnly}
                  error={validationErrors.oauthIssuer}
                  description="The authorization server that issued the client ID and secret. The secret is sent only to this issuer."
                />
              )}

              <FormTextField
                label="Client ID"
                name="oauthClientId"
                placeholder="OAuth client ID"
                value={formData.oauthClientId ?? ""}
                onChange={toFieldChange("oauthClientId")}
                disabled={isSubmitting || readOnly}
                error={validationErrors.oauthClientId}
                // why: next to the secret it reads as a username field to the browser
                autoComplete="off"
              />

              <FormTextField
                label="Client secret"
                name="oauthClientSecret"
                placeholder={
                  keepsSavedSecret
                    ? "Leave blank to keep current"
                    : "OAuth client secret"
                }
                value={formData.oauthClientSecret ?? ""}
                onChange={toFieldChange("oauthClientSecret")}
                disabled={isSubmitting || readOnly}
                error={validationErrors.oauthClientSecret}
                description={
                  isClientCredentials
                    ? "Issued to the service account by the server's provider. Changing the URL, client ID or issuer needs it again."
                    : "Leave blank if the server supports dynamic client registration."
                }
                autoComplete="new-password"
                revealable
                revealLabel="client secret"
              />

              <FormTextField
                className="col-span-2"
                label="OAuth scopes"
                name="oauthRequestedScope"
                placeholder="e.g. https://www.googleapis.com/auth/calendar"
                value={formData.oauthRequestedScope || ""}
                onChange={toFieldChange("oauthRequestedScope")}
                disabled={isSubmitting || readOnly}
                error={validationErrors.oauthRequestedScope}
                description={
                  isClientCredentials
                    ? "Space-separated list of OAuth scopes to request. Leave empty to get the scopes the provider granted the client."
                    : "Space-separated list of OAuth scopes to request. Required by some providers (e.g. Google) that reject authorize requests without an explicit scope parameter."
                }
              />
            </FieldGroup>
          )}

          <FormAdvancedSection
            defaultOpen={formData.headerRows.length > 0}
            hasError={!!validationErrors.headers}
          >
            <div
              role="group"
              aria-labelledby="mcp-headers-label"
              data-invalid={!!validationErrors.headers}
              className="flex flex-col gap-3"
            >
              <div className="flex flex-col gap-1">
                <FieldTitle id="mcp-headers-label">Custom headers</FieldTitle>
                <FieldDescription>
                  Optional HTTP headers sent with every request to the MCP
                  server.
                </FieldDescription>
              </div>
              <KeyValueRowsEditor
                rows={formData.headerRows}
                onChange={(rows, changed) => {
                  clearErrors("headers");
                  setFormData((prev) => ({ ...prev, headerRows: rows }));
                  // why: a new empty header row changes nothing, so it keeps the test result
                  if (changed) setTestResult(null);
                }}
                disabled={isSubmitting}
                readOnly={readOnly}
                keyPlaceholder="Header name"
                valuePlaceholder="Header value"
                labels={HEADER_ROW_LABELS}
                addLabel="Add header"
              />
              {validationErrors.headers && (
                <FieldError>{validationErrors.headers}</FieldError>
              )}
            </div>
          </FormAdvancedSection>

          {formData.authType === "OAuth" && (
            <div className="flex flex-col gap-3">
              {oauthAuthorized ? (
                <Alert variant="success">
                  <ShieldCheck />
                  <AlertTitle>Authorized</AlertTitle>
                  <AlertDescription>
                    This MCP server is authorized via OAuth.
                  </AlertDescription>
                </Alert>
              ) : (
                <Alert>
                  <ShieldOff />
                  <AlertTitle>Not authorized</AlertTitle>
                  <AlertDescription>
                    This MCP server requires OAuth authorization before it can
                    be used.
                  </AlertDescription>
                </Alert>
              )}

              {!readOnly && (
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant={oauthAuthorized ? "outline" : "default"}
                    onClick={handleOAuthAuthorize}
                    disabled={isAuthorizing || isSubmitting}
                  >
                    <ExternalLink />
                    {isAuthorizing
                      ? "Authorizing..."
                      : oauthAuthorized
                        ? "Re-authorize"
                        : "Authorize"}
                  </Button>

                  {oauthAuthorized && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={handleOAuthRevoke}
                      disabled={isRevoking || isSubmitting}
                    >
                      <ShieldOff />
                      {isRevoking ? "Revoking..." : "Revoke"}
                    </Button>
                  )}
                </div>
              )}
            </div>
          )}
        </FieldGroup>

        <div className="flex flex-col gap-3">
          {!readOnly && (
            <Button
              className="self-start"
              type="button"
              variant="outline"
              onClick={handleTestConnection}
              disabled={
                isTesting ||
                isSubmitting ||
                !formData.url ||
                (formData.authType === "OAuth" && (!mcpId || !oauthAuthorized))
              }
            >
              <Plug />
              {isTesting ? "Testing..." : "Test connection"}
            </Button>
          )}

          {testResult && (
            <Alert variant={testResult.success ? "success" : "destructive"}>
              {testResult.success ? <Check /> : <X />}
              <AlertTitle>
                {testResult.success
                  ? "Connection successful"
                  : "Connection failed"}
              </AlertTitle>
              <AlertDescription>
                {testResult.success ? (
                  <div className="flex flex-col gap-2">
                    <p>
                      Found {testResult.toolNames?.length || 0} tool
                      {(testResult.toolNames?.length || 0) !== 1 ? "s" : ""}
                    </p>
                    {testResult.toolNames &&
                      testResult.toolNames.length > 0 && (
                        <div>
                          <p className="text-xs font-medium mb-1">
                            Available tools:
                          </p>
                          <div className="flex flex-wrap gap-1">
                            {testResult.toolNames.map((name) => (
                              <Badge
                                key={name}
                                variant="secondary"
                                className="rounded font-mono text-xs"
                              >
                                {name}
                              </Badge>
                            ))}
                          </div>
                        </div>
                      )}
                    {testResult.invalidToolNames &&
                      testResult.invalidToolNames.length > 0 && (
                        <div>
                          <p className="text-xs font-medium mb-1 text-warning-foreground">
                            These tools&apos; names are too long once namespaced
                            and will be unavailable. Rename this MCP shorter to
                            fix this:
                          </p>
                          <div className="flex flex-wrap gap-1">
                            {testResult.invalidToolNames.map((name) => (
                              <Badge
                                key={name}
                                variant="warning"
                                className="rounded font-mono text-xs"
                              >
                                {name}
                              </Badge>
                            ))}
                          </div>
                        </div>
                      )}
                  </div>
                ) : (
                  <p>{testResult.error}</p>
                )}
              </AlertDescription>
            </Alert>
          )}
        </div>
      </FieldSet>

      {!readOnly && (
        <FormFooterButtons
          type="submit"
          submitText={mcpId ? "Update" : "Save"}
          pending={isSubmitting}
          submitDisabled={isSubmitting || isTesting || !canSubmit}
          deleteVisible={!!mcpId}
          deleteDisabled={isSubmitting || isTesting}
          onDelete={openDeleteDialog}
        />
      )}

      <DeleteConfirmDialog noun="MCP server" {...dialogProps} />
    </form>
  );

  return (
    <DetailFormState
      {...loadState}
      subject="MCP server"
      skeleton={<McpFormSkeleton className={classNames} editing={!!mcpId} />}
      backHref={listPath}
      backLabel="Back to MCP servers"
    >
      {form}
    </DetailFormState>
  );
}

export { McpForm };
