import type { ReactNode } from "react";

// why: text only — the hint names the menu item, it never moves or uploads a file
export function SandboxHint({ children }: { children: ReactNode }) {
  return (
    <>
      {" "}
      <span className="font-medium text-foreground">Upload to Sandbox</span> in
      the + menu {children}
    </>
  );
}
