import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { organizationCreateSchema } from "@platypus/schemas";
import { expectSentBodyToMatchSchema } from "@/test/test-utils";
import {
  authMock,
  swrMock,
  push,
  toastSuccess,
  resetFormHarness,
  setData,
  setError,
  setLoading,
  setupUser,
  stubAcceptedSave,
} from "@/test/form-test-harness";

vi.mock("@/components/auth-provider", () => authMock);
vi.mock("swr", () => swrMock);

import { OrganizationForm } from "./organization-form";

describe("OrganizationForm record read", () => {
  beforeEach(() => resetFormHarness());

  it("shows the skeleton, not a blank editable form, while loading", () => {
    setLoading();
    render(<OrganizationForm orgId="org1" />);

    expect(screen.getByLabelText("Loading organization")).toBeInTheDocument();
    expect(screen.queryByLabelText("Name")).not.toBeInTheDocument();
  });

  it("shows the failure notice on a cold server error", () => {
    setError({ status: 500 });
    render(<OrganizationForm orgId="org1" />);

    expect(screen.getByText("Couldn't load organization")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Back to Organization" }),
    ).toHaveAttribute("href", "/org1");
    expect(screen.queryByLabelText("Name")).not.toBeInTheDocument();
  });

  it("seeds the fields from the loaded organization", () => {
    setData({ id: "org1", name: "Acme", identityContext: "We make anvils" });
    render(<OrganizationForm orgId="org1" />);

    expect(screen.getByLabelText("Name")).toHaveValue("Acme");
    expect(screen.getByLabelText("About this Organization")).toHaveValue(
      "We make anvils",
    );
  });

  it("renders the create form without waiting on a read", () => {
    setLoading();
    render(<OrganizationForm />);

    expect(screen.getByLabelText("Name")).toHaveValue("");
  });
});

describe("OrganizationForm create", () => {
  beforeEach(() => resetFormHarness());

  it("creates the organization and opens it", async () => {
    const fetchMock = stubAcceptedSave({ id: "org9", name: "Acme" });
    render(<OrganizationForm />);

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Acme" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(push).toHaveBeenCalledWith("/org9"));
    expect(toastSuccess).toHaveBeenCalledWith("Organization created");
    expect(fetchMock.mock.calls[0][0]).toBe("http://test/organizations");
    expect(
      expectSentBodyToMatchSchema(fetchMock, organizationCreateSchema),
    ).toEqual({ name: "Acme" });
  });

  it("saves on Enter in the Name field", async () => {
    const fetchMock = stubAcceptedSave({ id: "org9", name: "Acme" });
    render(<OrganizationForm />);

    await setupUser().type(screen.getByLabelText("Name"), "Acme{Enter}");

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(
      expectSentBodyToMatchSchema(fetchMock, organizationCreateSchema),
    ).toEqual({ name: "Acme" });
  });
});
