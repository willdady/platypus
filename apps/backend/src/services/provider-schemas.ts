import {
  providerCreateSchema,
  providerCreateSchemaFor,
  providerTestSchema,
  providerTestSchemaFor,
  workspaceCreateSchema,
  workspaceCreateSchemaFor,
} from "@platypus/schemas";
import { bedrockAmbientCredentialsAllowed } from "./provider-credentials.ts";

const allowAmbient = { allowBedrockAmbientCredentials: true };

export const providerCreateRequestSchema = () =>
  bedrockAmbientCredentialsAllowed()
    ? providerCreateSchemaFor(allowAmbient)
    : providerCreateSchema;

export const providerUpdateRequestSchema = providerCreateRequestSchema;

export const providerTestRequestSchema = () =>
  bedrockAmbientCredentialsAllowed()
    ? providerTestSchemaFor(allowAmbient)
    : providerTestSchema;

export const workspaceCreateRequestSchema = () =>
  bedrockAmbientCredentialsAllowed()
    ? workspaceCreateSchemaFor(allowAmbient)
    : workspaceCreateSchema;
