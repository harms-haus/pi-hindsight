import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { getOrCreateProjectBankId, hindsightProjectSettingsPath } from "../src/project-settings.js";

async function temporaryProject(run: (cwd: string) => Promise<void>): Promise<void> {
  const cwd = await mkdtemp(join(tmpdir(), "pi-hindsight-settings-"));
  try {
    await run(cwd);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

describe("Hindsight project settings", () => {
  it("persists the first derived Bank ID across later origin changes", async () => {
    await temporaryProject(async (cwd) => {
      const firstDerivation = vi.fn(async () => "pi-hindsight");
      await expect(getOrCreateProjectBankId(cwd, firstDerivation)).resolves.toBe("pi-hindsight");
      expect(firstDerivation).toHaveBeenCalledOnce();
      expect(JSON.parse(await readFile(hindsightProjectSettingsPath(cwd), "utf8"))).toEqual({
        bankId: "pi-hindsight",
      });

      const changedOrigin = vi.fn(async () => "github.com:team:pi-hindsight");
      await expect(getOrCreateProjectBankId(cwd, changedOrigin)).resolves.toBe("pi-hindsight");
      expect(changedOrigin).not.toHaveBeenCalled();
    });
  });

  it("adds bankId without discarding future project settings", async () => {
    await temporaryProject(async (cwd) => {
      const path = hindsightProjectSettingsPath(cwd);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(
        path,
        `${JSON.stringify({ recall: { budget: "high" }, featureFlag: true }, null, 2)}\n`,
      );

      await expect(getOrCreateProjectBankId(cwd, async () => "project-bank")).resolves.toBe(
        "project-bank",
      );
      expect(JSON.parse(await readFile(path, "utf8"))).toEqual({
        recall: { budget: "high" },
        featureFlag: true,
        bankId: "project-bank",
      });
    });
  });

  it("keeps one Bank ID when first-use calls race", async () => {
    await temporaryProject(async (cwd) => {
      const [first, second] = await Promise.all([
        getOrCreateProjectBankId(cwd, async () => "first-bank"),
        getOrCreateProjectBankId(cwd, async () => "second-bank"),
      ]);
      expect(first).toBe(second);
      expect(["first-bank", "second-bank"]).toContain(first);
      expect(JSON.parse(await readFile(hindsightProjectSettingsPath(cwd), "utf8"))).toEqual({
        bankId: first,
      });
    });
  });

  it.each([
    ["invalid JSON", "{"],
    ["a non-object", "[]"],
    ["a non-string bankId", '{"bankId":42}'],
    ["an invalid bankId", '{"bankId":"two words"}'],
  ])("rejects %s without replacing the file", async (_label, content) => {
    await temporaryProject(async (cwd) => {
      const path = hindsightProjectSettingsPath(cwd);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, content);
      await expect(getOrCreateProjectBankId(cwd, async () => "replacement")).rejects.toThrow(
        /Hindsight project/u,
      );
      expect(await readFile(path, "utf8")).toBe(content);
    });
  });
});
