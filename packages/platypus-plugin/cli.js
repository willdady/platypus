#!/usr/bin/env node
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  getPluginToolNameFault,
  OLDEST_SUPPORTED_API_VERSION,
  PLUGIN_API_VERSION,
  validatePluginManifest,
} from "@platypuschat/plugin-sdk";

const usage =
  "Usage: platypus-plugin check [built-entry] (default: dist/index.js)";
const args = process.argv.slice(2);
const [command, entry = "dist/index.js", ...extra] = args;

async function check(entry) {
  const { plugin } = await import(pathToFileURL(resolve(entry)).href);
  const manifest = validatePluginManifest(entry, plugin);
  let factoryCount = 0;

  for (const toolSet of manifest.contributes.toolSets ?? []) {
    const tools = toolSet?.tools;
    if (typeof tools === "function") {
      factoryCount++;
      continue;
    }
    if (!tools || typeof tools !== "object" || Array.isArray(tools)) {
      throw new Error(
        `Plugin "${manifest.name}": tool set "${toolSet?.id ?? "(missing id)"}" must provide a "tools" object or function.`,
      );
    }
    for (const toolName of Object.keys(tools)) {
      const fault = getPluginToolNameFault(manifest.name, toolName);
      if (fault) {
        throw new Error(
          `Plugin "${manifest.name}": tool set "${toolSet.id}" declares a tool "${toolName}" that cannot enter a turn: ${fault.reason}.`,
        );
      }
    }
  }

  console.log(
    `Checked ${manifest.name} for Plugin API v${OLDEST_SUPPORTED_API_VERSION}–v${PLUGIN_API_VERSION}.`,
  );
  if (factoryCount > 0) {
    console.log(
      `Tool names from Tool set factories are checked during Chat turns (${factoryCount} in this Plugin).`,
    );
  }
}

if (
  (args.length === 1 && (command === "--help" || command === "-h")) ||
  (command === "check" &&
    extra.length === 0 &&
    (entry === "--help" || entry === "-h"))
) {
  console.log(usage);
} else if (command !== "check" || extra.length > 0 || entry.startsWith("-")) {
  console.error(usage);
  process.exitCode = 1;
} else {
  try {
    await check(entry);
  } catch (error) {
    console.error(
      `Could not check ${entry}: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  }
}
