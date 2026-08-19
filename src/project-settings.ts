import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { CONFIG_DIR_NAME, withFileMutationQueue } from "@earendil-works/pi-coding-agent";
import { normalizeBankId } from "./config.js";

const MAX_PROJECT_SETTINGS_BYTES = 64 * 1024;
const PROJECT_SETTINGS_FILE = "hindsight.json";

type ProjectSettings = Record<string, unknown>;

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error;
}

export function hindsightProjectSettingsPath(cwd: string): string {
  return join(cwd, CONFIG_DIR_NAME, PROJECT_SETTINGS_FILE);
}

async function readProjectSettings(path: string): Promise<ProjectSettings> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if (isNodeError(error) && error.code === "ENOENT") return {};
    throw new Error(`Could not read Hindsight project settings at ${path}`);
  }
  if (Buffer.byteLength(text) > MAX_PROJECT_SETTINGS_BYTES) {
    throw new Error(`Hindsight project settings exceed 64KB at ${path}`);
  }

  let value: unknown;
  try {
    value = JSON.parse(text) as unknown;
  } catch {
    throw new Error(`Hindsight project settings contain invalid JSON at ${path}`);
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`Hindsight project settings must contain a JSON object at ${path}`);
  }
  return value as ProjectSettings;
}

function configuredBankId(settings: ProjectSettings, path: string): string | undefined {
  const value = settings.bankId;
  if (value === undefined) return undefined;
  if (typeof value !== "string") {
    throw new Error(`Hindsight project setting bankId must be a string at ${path}`);
  }
  try {
    return normalizeBankId(value);
  } catch {
    throw new Error(`Hindsight project setting bankId is invalid at ${path}`);
  }
}

export async function getOrCreateProjectBankId(
  cwd: string,
  derive: () => Promise<string>,
): Promise<string> {
  const path = hindsightProjectSettingsPath(cwd);
  const existing = await withFileMutationQueue(path, async () => readProjectSettings(path));
  const existingBankId = configuredBankId(existing, path);
  if (existingBankId !== undefined) return existingBankId;

  const derivedBankId = normalizeBankId(await derive());
  return withFileMutationQueue(path, async () => {
    const current = await readProjectSettings(path);
    const currentBankId = configuredBankId(current, path);
    if (currentBankId !== undefined) return currentBankId;

    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, `${JSON.stringify({ ...current, bankId: derivedBankId }, null, 2)}\n`, {
      encoding: "utf8",
    });
    return derivedBankId;
  });
}
