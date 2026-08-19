import { describe, expect, it, vi } from "vitest";
import {
  bankIdFromProjectPath,
  bankIdFromRemote,
  deriveProjectBankId,
  type GitCommandResult,
} from "../src/project.js";

const result = (stdout: string, code = 0): GitCommandResult => ({ stdout, code, killed: false });

describe("project Bank IDs", () => {
  it.each([
    ["https://github.com/Vectorize-io/hindsight.git", "github.com:vectorize-io:hindsight"],
    ["git@github.com:Vectorize-io/hindsight.git", "github.com:vectorize-io:hindsight"],
    [
      "ssh://git@ssh.dev.azure.com/v3/MapLarge/Product/api-server",
      "ssh.dev.azure.com:v3:maplarge:product:api-server",
    ],
  ])("derives a stable repository ID from %s", (remote, expected) => {
    expect(bankIdFromRemote(remote)).toBe(expected);
  });

  it("does not include credentials from remote URLs", () => {
    expect(bankIdFromRemote("https://secret-token@github.com/team/project.git")).toBe(
      "github.com:team:project",
    );
  });

  it("falls back to a normalized project directory", () => {
    expect(bankIdFromProjectPath("/Users/blake/Documents/My Project")).toBe("my-project");
    expect(bankIdFromRemote("/Users/blake/project")).toBeUndefined();
  });

  it("bounds long repository identifiers with a stable hash", () => {
    const remote = `https://github.com/team/${"project-segment-".repeat(30)}.git`;
    const first = bankIdFromRemote(remote);
    expect(first).toHaveLength(200);
    expect(first).toBe(bankIdFromRemote(remote));
    expect(first).toMatch(/-[a-f0-9]{12}$/u);
  });

  it("prefers the origin remote and avoids a second Git command", async () => {
    const runGit = vi.fn(async () => result("git@github.com:Team/Project.git\n"));
    await expect(deriveProjectBankId("/work/project", runGit)).resolves.toBe(
      "github.com:team:project",
    );
    expect(runGit).toHaveBeenCalledOnce();
    expect(runGit).toHaveBeenCalledWith(["config", "--get", "remote.origin.url"], {
      cwd: "/work/project",
      timeout: 5_000,
    });
  });

  it("uses the Git root when origin is unavailable", async () => {
    const runGit = vi
      .fn()
      .mockResolvedValueOnce(result("", 1))
      .mockResolvedValueOnce(result("/work/Project Root\n"));
    await expect(deriveProjectBankId("/work/Project Root/src", runGit)).resolves.toBe(
      "project-root",
    );
    expect(runGit).toHaveBeenCalledTimes(2);
  });

  it("uses cwd outside Git and propagates cancellation", async () => {
    const runGit = vi.fn(async () => result("", 1));
    await expect(deriveProjectBankId("/work/Loose Project", runGit)).resolves.toBe("loose-project");

    const controller = new AbortController();
    controller.abort();
    await expect(
      deriveProjectBankId("/work/project", runGit, controller.signal),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});
