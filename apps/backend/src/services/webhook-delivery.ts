import crypto from "node:crypto";
import { logger } from "../logger.ts";
import { checkEgress } from "../utils/egress-guard.ts";
import { errorMessage } from "../utils/error-message.ts";

const TIMEOUT_MS = 10_000;

function computeSignature(payload: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(payload).digest("hex");
}

export type DeliveryOutcome = "delivered" | "refused" | "unknown";

export async function deliverWebhook(
  url: string,
  payload: string,
  signingSecret: string,
  timestamp: string,
  customHeaders: Record<string, string> | null,
): Promise<DeliveryOutcome> {
  return postWithRetries({
    url,
    body: payload,
    headers: {
      "Content-Type": "application/json",
      "X-Webhook-Signature": computeSignature(payload, signingSecret),
      "X-Webhook-Timestamp": timestamp,
      ...customHeaders,
    },
    label: "Webhook",
  });
}

export async function postWithRetries(params: {
  url: string;
  body: string;
  headers: Record<string, string>;
  label: string;
  allowPrivateNetworks?: boolean;
}): Promise<DeliveryOutcome> {
  const { url, body, headers, label, allowPrivateNetworks } = params;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    // why: every attempt, since a user-supplied URL's DNS can change between attempts
    const egress = await checkEgress(url, { allowPrivateNetworks });
    if (!egress.allowed) {
      logger.warn(
        { url, reason: egress.reason },
        `${label} delivery blocked by network policy`,
      );
      return "refused";
    }

    const response = await fetch(url, {
      method: "POST",
      headers,
      body,
      redirect: "manual",
      signal: controller.signal,
    });

    if (response.ok) {
      logger.info({ url }, `${label} delivered successfully`);
      return "delivered";
    }

    logger.warn(
      { url, status: response.status },
      `${label} delivery failed with non-OK status`,
    );
    return "refused";
  } catch (error) {
    logger.warn(
      { url, error: errorMessage(error) },
      `${label} delivery attempt failed`,
    );
    return "unknown";
  } finally {
    clearTimeout(timeoutId);
  }
}
