import type { Session, User } from "@/components/auth-provider";

export type Seed = { path: string; data: unknown };

export type SessionSeed = { user: User; session: Session };
