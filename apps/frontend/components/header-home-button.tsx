import { appRoutes } from "@/lib/routes";
import { IconAction } from "@/components/icon-action";
import { Home } from "lucide-react";

type HeaderHomeButtonProps = {
  href?: string;
  label?: string;
};

export function HeaderHomeButton({
  href = appRoutes.home,
  label = "Home",
}: HeaderHomeButtonProps) {
  return (
    <IconAction label={label} href={href} size="icon-xs">
      <Home />
    </IconAction>
  );
}
