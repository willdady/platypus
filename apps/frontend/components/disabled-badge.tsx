import { Badge } from "@/components/ui/badge";

export function DisabledBadge() {
  return (
    <Badge variant="pill">
      <svg
        // why: lucide's CirclePause blurs or sits off centre at 12px; this one lands on whole pixels
        viewBox="0 0 12 12"
        fill="none"
        stroke="currentColor"
        aria-hidden="true"
      >
        <circle cx="6" cy="6" r="5.5" />
        <path d="M4.5 4v4M7.5 4v4" />
      </svg>
      Disabled
    </Badge>
  );
}
