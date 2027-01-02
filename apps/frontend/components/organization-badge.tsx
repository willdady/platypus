import { Building } from "lucide-react";
import { Badge } from "@/components/ui/badge";

export function OrganizationBadge() {
  return (
    <Badge variant="pill">
      <Building
        // why: shifted so its lines land on whole pixels at 12px
        viewBox="1 1 24 24"
      />
      Organization
    </Badge>
  );
}
