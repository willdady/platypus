#!/usr/bin/env node
import { mkdir, open, readFile, rmdir, unlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { validateThirdPartyPluginName } from "@platypuschat/plugin-sdk";

const usage = "Usage: create-platypus-plugin <plugin-name>";
const [name, ...extra] = process.argv.slice(2);

const json = (value) => JSON.stringify(value, null, 2) + "\n";

async function scaffold(name) {
  validateThirdPartyPluginName(name);
  const directory = resolve(name);
  const packageFile = new URL("./package.json", import.meta.url);
  const { dependencies } = JSON.parse(await readFile(packageFile, "utf8"));
  let sdkVersion = dependencies["@platypuschat/plugin-sdk"];
  // pnpm pack replaces workspace:* with the exact SDK version.
  if (sdkVersion === "workspace:*") {
    const sdkPackage = new URL("../plugin-sdk/package.json", import.meta.url);
    sdkVersion = JSON.parse(await readFile(sdkPackage, "utf8")).version;
  }
  const version = "0.1.0";
  const files = {
    "package.json": json({
      name,
      version,
      type: "module",
      main: "index.ts",
      types: "index.ts",
      files: ["dist"],
      scripts: { build: "tsc -p tsconfig.json" },
      publishConfig: {
        main: "dist/index.js",
        types: "dist/index.d.ts",
        exports: {
          ".": { types: "./dist/index.d.ts", import: "./dist/index.js" },
        },
      },
      dependencies: { "@platypuschat/plugin-sdk": sdkVersion },
      devDependencies: { typescript: "^6.0.3" },
    }),
    "tsconfig.json": json({
      compilerOptions: {
        target: "ES2022",
        module: "NodeNext",
        strict: true,
        skipLibCheck: true,
        declaration: true,
        rootDir: ".",
        outDir: "dist",
      },
      include: ["index.ts"],
    }),
    "index.ts": `import { PLUGIN_API_VERSION, type PlatypusPlugin } from "@platypuschat/plugin-sdk";

export const plugin: PlatypusPlugin = {
  name: ${JSON.stringify(name)},
  version: ${JSON.stringify(version)},
  apiVersion: PLUGIN_API_VERSION,
  contributes: {},
};
`,
    ".gitignore": "node_modules/\ndist/\n",
  };

  await mkdir(directory);
  const createdFiles = [];
  try {
    for (const [file, contents] of Object.entries(files)) {
      const path = join(directory, file);
      const handle = await open(path, "wx");
      createdFiles.push(path);
      try {
        await handle.writeFile(contents);
      } finally {
        await handle.close();
      }
    }
  } catch (error) {
    await Promise.allSettled(createdFiles.map((path) => unlink(path)));
    await rmdir(directory).catch(() => {});
    throw error;
  }
  console.log(`Created ${name}. Run cd ${name}, pnpm install, and pnpm build.`);
}

if (extra.length === 0 && (name === "--help" || name === "-h")) {
  console.log(usage);
} else if (!name || extra.length > 0) {
  console.error(usage);
  process.exitCode = 1;
} else {
  try {
    await scaffold(name);
  } catch (error) {
    console.error(
      error?.code === "EEXIST"
        ? `Cannot create ${name}: a file or directory already exists there.`
        : error instanceof Error
          ? error.message
          : String(error),
    );
    process.exitCode = 1;
  }
}
