import { posix } from "node:path";

export const normalizeSandboxPath = (path: string): string =>
  posix.normalize(path);

export const escapesWorkspaceRoot = (path: string): boolean => {
  const normalized = normalizeSandboxPath(path);
  return (
    posix.isAbsolute(normalized) ||
    normalized === ".." ||
    normalized.startsWith("../")
  );
};

export const isWithinRoot = (root: string, absPath: string): boolean =>
  root === "/"
    ? posix.isAbsolute(absPath)
    : absPath === root || absPath.startsWith(`${root}/`);

export const resolveSandboxPath = (
  rootDir: string,
  relative: string,
): string => {
  const root = posix.resolve(rootDir);
  // why: the internal seam historically tolerated a leading slash; treating it as relative keeps that behaviour without allowing an absolute escape.
  const resolved = posix.resolve(root, relative.replace(/^\/+/, ""));
  if (!isWithinRoot(root, resolved)) {
    throw new Error(`path resolves outside the workspace root: ${relative}`);
  }
  return resolved;
};

// why: resolves symlinks and missing suffixes on the POSIX host, printing the resolved path or exiting non-zero.
export const REALPATH_FUNCTION = `
_rp() {
  p=$1
  if command -v realpath >/dev/null 2>&1; then
    realpath -m -- "$p" 2>/dev/null && return 0
    realpath -- "$p" 2>/dev/null && return 0
  fi
  if command -v readlink >/dev/null 2>&1; then
    readlink -f -- "$p" 2>/dev/null && return 0
  fi
  suffix=
  while [ ! -e "$p" ] && [ ! -L "$p" ]; do
    suffix=/\${p##*/}$suffix
    case "$p" in
      */*) p=\${p%/*}; [ -z "$p" ] && p=/ ;;
      *) return 1 ;;
    esac
  done
  [ -d "$p" ] || return 1
  base=$(cd -P -- "$p" 2>/dev/null && pwd -P) || return 1
  printf '%s%s' "$base" "$suffix"
}
`;

export const REALPATH_SCRIPT = `# platypus-realpath resolve
${REALPATH_FUNCTION}
r=$(_rp "$1") || exit 1
p=$(_rp "$2") || exit 1
printf '%s\\0%s\\0' "$r" "$p"
`;

export const CHECK_WITHIN_ROOT_SCRIPT = `# platypus-realpath check
${REALPATH_FUNCTION}
r=$(_rp "$1") || exit 1
root=$(_rp "$2") || exit 1
case "$root" in
  /) exit 0 ;;
  *) case "$r" in "$root"|"$root"/*) exit 0 ;; *) exit 1 ;; esac ;;
esac
`;

export const MKDIR_WITHIN_ROOT_SCRIPT = `# platypus-realpath mkdir
${REALPATH_FUNCTION}
r=$(_rp "$1") || exit 1
root=$(_rp "$2") || exit 1
case "$root" in
  /) ok=1 ;;
  *) case "$r" in "$root"|"$root"/*) ok=1 ;; *) ok=0 ;; esac ;;
esac
[ "$ok" = 1 ] || exit 1
mkdir -p -- "$1"
`;
