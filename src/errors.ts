export type HindsightConfigErrorCode = "invalid-url" | "invalid-timeout" | "invalid-bank-id";

const CONFIG_MESSAGES: Record<HindsightConfigErrorCode, string> = {
  "invalid-url":
    "HINDSIGHT_API_URL must be an HTTP or HTTPS URL without credentials, query, or fragment",
  "invalid-timeout": "HINDSIGHT_TIMEOUT_MS must be an integer between 1000 and 1800000",
  "invalid-bank-id":
    "HINDSIGHT_BANK_ID and bank_id inputs must use 1-200 letters, numbers, dots, underscores, colons, or hyphens",
};

export class HindsightConfigError extends Error {
  override readonly name = "HindsightConfigError";

  constructor(readonly code: HindsightConfigErrorCode) {
    super(CONFIG_MESSAGES[code]);
  }
}

export function hindsightError(message: string): Error {
  return new Error(`Hindsight ${message}`);
}
