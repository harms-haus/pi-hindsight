import { describe, expect, it, vi } from "vitest";
import { DEFAULT_HINDSIGHT_API_URL, DEFAULT_HINDSIGHT_TIMEOUT_MS } from "../src/contracts.js";
import { loadHindsightConfig, normalizeBankId, resolveBankId } from "../src/config.js";

describe("Hindsight configuration", () => {
  it("uses local defaults without requiring credentials or a bank", () => {
    expect(loadHindsightConfig({})).toEqual({
      baseUrl: DEFAULT_HINDSIGHT_API_URL,
      timeoutMs: DEFAULT_HINDSIGHT_TIMEOUT_MS,
    });
  });

  it("normalizes explicit configuration and keeps the API key non-enumerable", () => {
    const config = loadHindsightConfig({
      HINDSIGHT_API_URL: " https://memory.example.test/team/ ",
      HINDSIGHT_API_KEY: " secret ",
      HINDSIGHT_BANK_ID: " project:alpha ",
      HINDSIGHT_TIMEOUT_MS: "450000",
    });
    expect(config).toEqual({
      baseUrl: "https://memory.example.test/team",
      bankId: "project:alpha",
      timeoutMs: 450_000,
    });
    expect(config.apiKey).toBe("secret");
    expect(JSON.stringify(config)).not.toContain("secret");
    expect(Object.keys(config)).not.toContain("apiKey");
  });

  it.each([
    "ftp://memory.test",
    "https://user:password@memory.test",
    "https://memory.test?token=secret",
    "https://memory.test#fragment",
    "not a url",
  ])("rejects unsafe API URL %s", (url) => {
    expect(() => loadHindsightConfig({ HINDSIGHT_API_URL: url })).toThrow(/HINDSIGHT_API_URL/u);
  });

  it.each(["999", "1800001", "1.5", "nope"])("rejects invalid timeout %s", (timeout) => {
    expect(() => loadHindsightConfig({ HINDSIGHT_TIMEOUT_MS: timeout })).toThrow(
      /HINDSIGHT_TIMEOUT_MS/u,
    );
  });

  it("resolves explicit bank IDs before the configured and project defaults", async () => {
    const config = loadHindsightConfig({ HINDSIGHT_BANK_ID: "default-bank" });
    const projectBankId = vi.fn(async () => "project-bank");
    await expect(resolveBankId("call-bank", config, projectBankId)).resolves.toBe("call-bank");
    await expect(resolveBankId(undefined, config, projectBankId)).resolves.toBe("default-bank");
    expect(projectBankId).not.toHaveBeenCalled();
    expect(normalizeBankId(" project.alpha:v2 ")).toBe("project.alpha:v2");
  });

  it.each(["", "two words", "../bank", "bank/path", "_starts-wrong"])(
    "rejects invalid bank ID %j",
    (bankId) => {
      expect(() => normalizeBankId(bankId)).toThrow(/bank_id|HINDSIGHT_BANK_ID/u);
    },
  );

  it("uses the project-derived bank when no override exists", async () => {
    await expect(
      resolveBankId(undefined, loadHindsightConfig({}), async () => "github.com:team:project"),
    ).resolves.toBe("github.com:team:project");
  });
});
