import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

type PackageManifest = {
  readonly files?: readonly string[];
  readonly pi?: {
    readonly skills?: readonly string[];
  };
};

describe("package resources", () => {
  it("ships and registers the remembering skill", async () => {
    const manifest = JSON.parse(
      await readFile(new URL("../package.json", import.meta.url), "utf8"),
    ) as PackageManifest;
    const skill = await readFile(
      new URL("../skills/remembering/SKILL.md", import.meta.url),
      "utf8",
    );

    expect(manifest.files).toContain("skills");
    expect(manifest.pi?.skills).toContain("./skills/remembering");
    expect(skill).toMatch(/^---\nname: remembering\ndescription: .+\n---\n/);
  });
});
