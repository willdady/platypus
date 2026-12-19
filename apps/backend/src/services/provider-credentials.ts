import { env } from "../env.ts";
import { ValidationError } from "../errors.ts";

export const BEDROCK_API_KEY_REQUIRED_MESSAGE =
  "A Bedrock Provider requires an API key unless the Operator has enabled ambient AWS credentials";

export const bedrockAmbientCredentialsAllowed = (): boolean =>
  env().BEDROCK_ALLOW_AMBIENT_CREDENTIALS;

export const requireBedrockCredentials = (provider: {
  providerType: string;
  apiKey?: string | null;
}): void => {
  if (provider.providerType !== "Bedrock") return;
  if (!provider.apiKey?.trim() && !bedrockAmbientCredentialsAllowed()) {
    throw new ValidationError(BEDROCK_API_KEY_REQUIRED_MESSAGE);
  }
};
