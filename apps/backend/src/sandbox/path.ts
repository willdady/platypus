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

export const resolveWithinWorkspaceRoot = (
  rootDir: string,
  absPath: string,
  label = absPath,
): string => {
  const root = posix.resolve(rootDir);
  const resolved = posix.resolve(absPath);
  if (!isWithinRoot(root, resolved)) {
    throw new Error(`path resolves outside the workspace root: ${label}`);
  }
  return resolved;
};

export const resolveSandboxPath = (
  rootDir: string,
  relative: string,
): string => {
  const root = posix.resolve(rootDir);
  // why: the internal seam historically tolerated a leading slash; treating it as relative keeps that behaviour without allowing an absolute escape.
  const resolved = posix.resolve(root, relative.replace(/^\/+/, ""));
  return resolveWithinWorkspaceRoot(root, resolved, relative);
};

// why: resolves symlinks and missing suffixes on the POSIX host, printing the resolved path or exiting non-zero.
export const REALPATH_FUNCTION = `
_sandbox_in_root() {
  case "$2" in
    /) return 0 ;;
    *) case "$1" in "$2"|"$2"/*) return 0 ;; *) return 1 ;; esac ;;
  esac
}
_sandbox_realpath() {
  p=$1
  if command -v realpath >/dev/null 2>&1; then
    if _resolved=$(realpath -m -- "$p" 2>/dev/null); then
      printf '%s' "$_resolved"
      return 0
    fi
    if _resolved=$(realpath -- "$p" 2>/dev/null); then
      printf '%s' "$_resolved"
      return 0
    fi
  fi
  if command -v readlink >/dev/null 2>&1; then
    if _resolved=$(readlink -f -- "$p" 2>/dev/null); then
      printf '%s' "$_resolved"
      return 0
    fi
    _candidate=$p
    _i=0
    while [ "$_i" -lt 40 ]; do
      _i=$((_i + 1))
      _changed=
      _prefix=
      _rest=\${_candidate#/}
      while [ -n "$_rest" ]; do
        _seg=\${_rest%%/*}
        if [ "$_seg" = "$_rest" ]; then _rest=; else _rest=\${_rest#*/}; fi
        [ -n "$_seg" ] || continue
        if [ -z "$_prefix" ]; then _part="/$_seg"; else _part="$_prefix/$_seg"; fi
        if [ -L "$_part" ]; then
          _target=$(readlink "$_part") || return 1
          case "$_target" in
            /*) _candidate="$_target\${_rest:+/$_rest}" ;;
            *) _candidate="\${_prefix:-/}$_target\${_rest:+/$_rest}" ;;
          esac
          _changed=1
          break
        fi
        _prefix=$_part
      done
      if [ -z "$_changed" ]; then
        printf '%s' "$_candidate"
        return 0
      fi
    done
    return 1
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
r=$(_sandbox_realpath "$1") || exit 1
p=$(_sandbox_realpath "$2") || exit 1
printf '%s\\0%s\\0' "$r" "$p"
`;

export const CHECK_WITHIN_ROOT_SCRIPT = `# platypus-realpath check
${REALPATH_FUNCTION}
r=$(_sandbox_realpath "$1") || exit 1
root=$(_sandbox_realpath "$2") || exit 1
_sandbox_in_root "$r" "$root"
`;

export const MKDIR_WITHIN_ROOT_SCRIPT = `# platypus-realpath mkdir
${REALPATH_FUNCTION}
r=$(_sandbox_realpath "$1") || exit 1
root=$(_sandbox_realpath "$2") || exit 1
_sandbox_in_root "$r" "$root" || exit 1
mkdir -p -- "$1"
`;
