import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { setupUser } from "@/test/test-utils";

const { authState, updateUser } = vi.hoisted(() => {
  const updateUser = vi.fn();
  return {
    updateUser,
    authState: {
      user: null as {
        id: string;
        name: string;
        email: string;
        timezone?: string | null;
      } | null,
    },
  };
});

vi.mock("@/components/auth-provider", () => ({
  useAuth: () => authState,
  useAuthClient: () => ({ updateUser }),
  useBackendUrl: () => "http://test",
}));

import UserSettingsPage from "./page";

const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;

beforeEach(() => {
  updateUser.mockReset().mockResolvedValue({ error: null });
  authState.user = { id: "u1", name: "Ada", email: "ada@example.com" };
});

function timezoneField() {
  return screen.getByRole("combobox", { name: "Timezone" });
}
function save() {
  return fireEvent.click(screen.getByRole("button", { name: "Save timezone" }));
}

describe("Profile Settings name", () => {
  it("shows an inline error for an empty name and saves a changed name on Enter", async () => {
    render(<UserSettingsPage />);

    fireEvent.click(screen.getByRole("button", { name: "Edit name" }));
    const input = screen.getByRole("textbox", { name: "Name" });
    fireEvent.change(input, { target: { value: "  " } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription("Name cannot be empty");
    expect(updateUser).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: "Grace" } });
    await setupUser().type(input, "{Enter}");

    await waitFor(() =>
      expect(updateUser).toHaveBeenCalledWith({ name: "Grace" }),
    );
  });
});

describe("Profile Settings timezone", () => {
  it("shows the saved timezone", () => {
    authState.user!.timezone = "Australia/Melbourne";
    render(<UserSettingsPage />);

    expect(timezoneField()).toHaveTextContent("Australia/Melbourne");
  });

  it("fills the detected zone without saving, then saves it on submit", async () => {
    render(<UserSettingsPage />);
    expect(timezoneField()).toHaveTextContent("Not set");

    fireEvent.click(
      screen.getByRole("button", { name: `Use detected (${detected})` }),
    );

    expect(timezoneField()).toHaveTextContent(detected);
    expect(updateUser).not.toHaveBeenCalled();

    save();
    await waitFor(() =>
      expect(updateUser).toHaveBeenCalledWith({ timezone: detected }),
    );
  });

  it("clears the timezone back to unset", async () => {
    authState.user!.timezone = "Australia/Melbourne";
    render(<UserSettingsPage />);

    fireEvent.click(screen.getByRole("button", { name: "Clear timezone" }));
    expect(timezoneField()).toHaveTextContent("Not set");

    save();
    await waitFor(() =>
      expect(updateUser).toHaveBeenCalledWith({ timezone: null }),
    );
  });

  it("does not save anything on first visit", () => {
    render(<UserSettingsPage />);
    expect(updateUser).not.toHaveBeenCalled();
  });
});
