import {
  copyFileSync,
  globSync,
  lstatSync,
  mkdirSync,
  readlinkSync,
  symlinkSync,
} from "node:fs";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { dirname, join, resolve } from "node:path";
import { nodeFileTrace } from "@vercel/nft";

const [root, out] = process.argv.slice(2);
if (!root || !out) throw new Error("usage: trace-runtime.ts <root> <out>");

const backend = join(root, "apps/backend");
const daytona = join(backend, "node_modules/@daytonaio/sdk");

const { fileList } = await nodeFileTrace(
  [
    join(backend, "index.ts"),
    join(backend, "scripts/migrate.ts"),
    // why: the SDK loads these through a computed path the tracer cannot follow
    join(daytona, "cjs/ObjectStorage.js"),
    join(daytona, "esm/ObjectStorage.js"),
  ],
  {
    base: root,
    processCwd: root,
    ts: true,
    readFile: async (path) => {
      try {
        const source = await readFile(path);
        return path.endsWith(".ts")
          ? stripTypeScriptTypes(source.toString())
          : source;
      } catch (error) {
        const { code } = error as NodeJS.ErrnoException;
        if (code === "ENOENT" || code === "EISDIR") return null;
        throw error;
      }
    },
  },
);

const files = new Set(fileList);
for (const file of fileList) {
  const pkg = /^.*\/node_modules\/(?:@[^/]+\/)?[^/]+(?=\/)/.exec(file)?.[0];
  if (!pkg) continue;
  // why: licences require their text to ship with every copy of the code
  for (const name of globSync("{LICEN[CS]E,NOTICE,COPYING}*", {
    cwd: join(root, pkg),
  })) {
    files.add(join(pkg, name));
  }
}

let bytes = 0;
for (const file of files) {
  const from = resolve(root, file);
  const to = join(out, file);
  const stat = lstatSync(from);
  mkdirSync(dirname(to), { recursive: true });
  if (stat.isSymbolicLink()) {
    symlinkSync(readlinkSync(from), to);
  } else if (stat.isFile()) {
    copyFileSync(from, to);
    bytes += stat.size;
  }
}
console.log(`${files.size} files, ${(bytes / 1e6).toFixed(1)} MB`);
