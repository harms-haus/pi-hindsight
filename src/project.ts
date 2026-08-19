import { createHash } from "node:crypto";
import { basename } from "node:path";

export interface GitCommandResult {
  readonly stdout: string;
  readonly code: number;
  readonly killed: boolean;
}

export type GitCommandRunner = (
  args: readonly string[],
  options: { readonly cwd: string; readonly signal?: AbortSignal; readonly timeout: number },
) => Promise<GitCommandResult>;

function fitBankId(source: string): string {
  const normalized =
    source
      .normalize("NFKD")
      .toLowerCase()
      .replace(/\.git$/u, "")
      .replace(/[\\/]+/gu, ":")
      .replace(/[^a-z0-9._:-]+/gu, "-")
      .replace(/^[^a-z0-9]+/u, "") || "project";
  if (normalized.length <= 200) return normalized;
  const hash = createHash("sha256").update(source).digest("hex").slice(0, 12);
  const prefix = normalized.slice(0, 187).replace(/[^a-z0-9]+$/u, "") || "project";
  return `${prefix}-${hash}`;
}

export function bankIdFromRemote(remote: string): string | undefined {
  const value = remote.trim();
  if (!value) return undefined;

  if (value.includes("://")) {
    try {
      const url = new URL(value);
      if (url.protocol === "file:" || !url.hostname) return undefined;
      const path = decodeURIComponent(url.pathname).replace(/^\/+|\/+$/gu, "");
      if (!path) return fitBankId(url.hostname);
      return fitBankId(`${url.hostname}:${path}`);
    } catch {
      return undefined;
    }
  }

  const scp = /^(?:[^@\s]+@)?([^:\s/]+):(.+)$/u.exec(value);
  return scp ? fitBankId(`${scp[1]}:${scp[2]}`) : undefined;
}

export function bankIdFromProjectPath(path: string): string {
  return fitBankId(basename(path) || "project");
}

export async function deriveProjectBankId(
  cwd: string,
  runGit: GitCommandRunner,
  signal?: AbortSignal,
): Promise<string> {
  signal?.throwIfAborted();
  const options = {
    cwd,
    timeout: 5_000,
    ...(signal === undefined ? {} : { signal }),
  };
  const remote = await runGit(["config", "--get", "remote.origin.url"], options).catch(
    () => undefined,
  );
  signal?.throwIfAborted();
  if (remote?.code === 0 && !remote.killed) {
    const bankId = bankIdFromRemote(remote.stdout);
    if (bankId !== undefined) return bankId;
  }

  const root = await runGit(["rev-parse", "--show-toplevel"], options).catch(() => undefined);
  signal?.throwIfAborted();
  if (root?.code === 0 && !root.killed && root.stdout.trim()) {
    return bankIdFromProjectPath(root.stdout.trim());
  }
  return bankIdFromProjectPath(cwd);
}
