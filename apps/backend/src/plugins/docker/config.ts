import { z } from "zod";

export const dockerPluginConfigSchema = z
  .object({
    allowedNetworks: z.array(z.string().min(1)).default([]),
  })
  .strict();

export type DockerPluginConfig = z.infer<typeof dockerPluginConfigSchema>;

export function readAllowedDockerNetworks(
  pluginConfig: DockerPluginConfig | undefined,
): string[] {
  return pluginConfig?.allowedNetworks ?? [];
}
