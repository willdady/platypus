import { env } from "../env.ts";

export const turnPerRunTimeoutMs = (): number => env().CHAT_PER_RUN_TIMEOUT_MS;

export const turnTimeouts = () => ({
  perStepTimeoutMs: env().CHAT_PER_STEP_TIMEOUT_MS,
  perRunTimeoutMs: turnPerRunTimeoutMs(),
});
