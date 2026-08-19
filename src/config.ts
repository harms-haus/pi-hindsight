import {
  DEFAULT_HINDSIGHT_API_URL,
  DEFAULT_HINDSIGHT_TIMEOUT_MS,
  type HindsightConfig,
  type HindsightEnvironment,
} from "./contracts.js";
import { HindsightConfigError } from "./errors.js";

const BANK_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/u;

export function normalizeBankId(value: string): string {
  const bankId = value.trim();
  if (!BANK_ID_PATTERN.test(bankId)) throw new HindsightConfigError("invalid-bank-id");
  return bankId;
}

export function loadHindsightConfig(env: HindsightEnvironment): HindsightConfig {
  const rawUrl = env.HINDSIGHT_API_URL?.trim() || DEFAULT_HINDSIGHT_API_URL;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new HindsightConfigError("invalid-url");
  }
  if (
    (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.search !== "" ||
    parsed.hash !== ""
  ) {
    throw new HindsightConfigError("invalid-url");
  }

  parsed.pathname = parsed.pathname.replace(/\/+$/u, "");
  const baseUrl = parsed.toString().replace(/\/$/u, "");
  const rawTimeout = env.HINDSIGHT_TIMEOUT_MS?.trim();
  const timeoutMs =
    rawTimeout === undefined || rawTimeout === ""
      ? DEFAULT_HINDSIGHT_TIMEOUT_MS
      : Number(rawTimeout);
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1_000 || timeoutMs > 1_800_000) {
    throw new HindsightConfigError("invalid-timeout");
  }

  const rawBankId = env.HINDSIGHT_BANK_ID?.trim();
  const bankId = rawBankId ? normalizeBankId(rawBankId) : undefined;
  const rawApiKey = env.HINDSIGHT_API_KEY?.trim();
  const config: HindsightConfig = {
    baseUrl,
    timeoutMs,
    ...(bankId === undefined ? {} : { bankId }),
  };
  if (rawApiKey) {
    Object.defineProperty(config, "apiKey", {
      value: rawApiKey,
      enumerable: false,
      writable: false,
      configurable: false,
    });
  }
  return config;
}

export async function resolveBankId(
  inputBankId: string | undefined,
  config: HindsightConfig,
  projectBankId: () => Promise<string>,
): Promise<string> {
  const bankId = inputBankId ?? config.bankId;
  return normalizeBankId(bankId ?? (await projectBankId()));
}
