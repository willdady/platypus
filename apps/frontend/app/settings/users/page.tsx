import { permanentRedirect } from "next/navigation";
import { adminRoutes } from "@/lib/routes";

export default function LegacyUsersPage() {
  permanentRedirect(adminRoutes.users);
}
