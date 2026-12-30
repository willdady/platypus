import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { Provider } from "@platypus/schemas";
import type { Serialized } from "@/lib/api-write";
import { selectOption, setupUser } from "@/test/test-utils";
import { ProviderPointerSelect } from "./provider-pointer-select";

const providers = [
  {
    id: "p-openai",
    name: "OpenAI",
    providerType: "OpenAI",
    memoryExtractionModelId: "",
    embeddingModelId: null,
  },
  {
    id: "p-anthropic",
    name: "Anthropic",
    providerType: "Anthropic",
    memoryExtractionModelId: "claude-haiku",
    embeddingModelId: "old-embedding",
  },
  {
    id: "p-voyage",
    name: "Voyage",
    providerType: "OpenAI",
    memoryExtractionModelId: "",
    embeddingModelId: "voyage-3",
  },
] as unknown as Serialized<Provider>[];

function renderSelect(
  props: Partial<React.ComponentProps<typeof ProviderPointerSelect>> = {},
) {
  return render(
    <ProviderPointerSelect
      kind="memoryExtraction"
      label="Provider"
      noneLabel="Disabled"
      value={null}
      onChange={vi.fn()}
      providers={providers}
      {...props}
    />,
  );
}

async function openOptions() {
  await setupUser().click(screen.getByRole("combobox", { name: "Provider" }));
  return (await screen.findAllByRole("option")).map(
    (option) => option.textContent,
  );
}

describe("ProviderPointerSelect", () => {
  it.each([
    ["memoryExtraction", ["Disabled", "Anthropic (claude-haiku)"]],
    ["embedding", ["Disabled", "Voyage (voyage-3)"]],
  ] as const)(
    "offers the providers eligible for a %s pointer",
    async (kind, expected) => {
      renderSelect({ kind });

      expect(await openOptions()).toEqual(expected);
    },
  );

  it("shows the none label with a null value", () => {
    renderSelect();

    expect(
      screen.getByRole("combobox", { name: "Provider" }),
    ).toHaveTextContent("Disabled");
  });

  it("maps a picked provider to its id and the none option to null", async () => {
    const cleared = vi.fn();
    const { unmount } = renderSelect({
      value: "p-anthropic",
      onChange: cleared,
    });
    await selectOption(
      screen.getByRole("combobox", { name: "Provider" }),
      "Disabled",
    );
    expect(cleared).toHaveBeenLastCalledWith(null);
    unmount();

    const picked = vi.fn();
    renderSelect({ value: null, onChange: picked });
    await selectOption(
      screen.getByRole("combobox", { name: "Provider" }),
      "Anthropic (claude-haiku)",
    );
    expect(picked).toHaveBeenLastCalledWith("p-anthropic");
  });

  it("describes the control with its description and error", () => {
    renderSelect({
      description: "The Provider used for memories.",
      error: "Provider is required",
    });

    const control = screen.getByRole("combobox", { name: "Provider" });
    expect(control).toHaveAttribute("aria-invalid", "true");
    expect(control).toHaveAccessibleDescription(
      "The Provider used for memories. Provider is required",
    );
  });

  it("disables itself with no eligible provider when asked", () => {
    renderSelect({ kind: "embedding", providers: [], disableWhenEmpty: true });

    expect(screen.getByRole("combobox", { name: "Provider" })).toBeDisabled();
  });

  it("lets a Blueprint clear a legacy embedding provider even when no provider is eligible", async () => {
    const onChange = vi.fn();
    renderSelect({
      kind: "embedding",
      value: "p-anthropic",
      providers: providers.filter(
        (provider) => provider.providerType === "Anthropic",
      ),
      onChange,
      disableWhenEmpty: true,
    });

    const select = screen.getByRole("combobox", { name: "Provider" });
    expect(select).toHaveTextContent("Anthropic (unavailable)");
    await selectOption(select, "Disabled");
    expect(onChange).toHaveBeenCalledWith(null);
  });

  it("stays usable with no eligible provider otherwise", () => {
    renderSelect({ kind: "embedding", providers: [] });

    expect(screen.getByRole("combobox", { name: "Provider" })).toBeEnabled();
  });
});
