// Running Backlog.md: every call goes through sh with the usual install folders on PATH, on the
// board's machine (null: this computer), from the project's root.
import { exec } from "herdr";

const PATHS = 'PATH="$HOME/.local/share/mise/shims:$HOME/.local/bin:$HOME/.bun/bin:$HOME/.npm-global/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"; export PATH';

const sh = (script, args, { cwd, on, timeout } = {}) =>
  exec("sh", ["-c", `${PATHS}\n${script}`, "backlog-board", ...args], { cwd, on: on ?? null, timeout: timeout ?? 30000 })
    .catch((e) => ({ code: 127, stdout: "", stderr: String(e?.message ?? e) }));

/** `backlog <args...>` in `root`. Resolves { code, stdout, stderr }; never rejects. */
export function backlog(args, { root, on, timeout } = {}) {
  return sh('exec backlog "$@"', args, { cwd: root, on, timeout });
}

/**
 * The Backlog.md project at or above `folder`: { root, dir } where dir is the folder to watch,
 * or null when there is none. Prints "missing" when the CLI isn't installed.
 */
export async function findProject(folder, on) {
  const script = `
command -v backlog >/dev/null 2>&1 || { echo missing; exit 0; }
d=$(cd "$1" 2>/dev/null && pwd) || exit 0
while :; do
  for c in backlog .backlog; do
    if [ -f "$d/$c/config.yml" ]; then printf 'root\\t%s\\t%s\\n' "$d" "$d/$c"; exit 0; fi
  done
  if [ -f "$d/backlog.config.yml" ]; then printf 'root\\t%s\\t%s\\n' "$d" "$d"; exit 0; fi
  [ "$d" = / ] && exit 0
  d=$(dirname "$d")
done`;
  const r = await sh(script, [folder || "."], { on });
  const line = r.stdout.trim();
  if (line === "missing") return { missing: true };
  const [kind, root, dir] = line.split("\t");
  return kind === "root" ? { root, dir } : null;
}

/**
 * Every Markdown file under `dir` (recursively), as "\x1e<path>\n<contents>" per file, for
 * model.parseDump. A missing folder prints nothing. Files whose name or contents hold the \x1e
 * separator (or whose name holds a newline) are left out, so no file can fake another record.
 */
export function dumpFolder(dir, on) {
  const script = `[ -d "$1" ] || exit 0
sep=$(printf '\\036')
find "$1" -type f -name '*.md' | LC_ALL=C sort | while IFS= read -r f; do
  case "$f" in *"$sep"*) continue ;; esac
  [ -f "$f" ] || continue
  LC_ALL=C grep -q "$sep" "$f" && continue
  printf '%s%s\\n' "$sep" "$f"; cat "$f"
done`;
  return sh(script, [dir], { on, timeout: 30000 });
}
