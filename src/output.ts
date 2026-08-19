import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_LINES,
  formatSize,
  truncateHead,
  withFileMutationQueue,
} from "@earendil-works/pi-coding-agent";

export type HindsightOperation = "retain" | "recall" | "reflect";

export interface HindsightToolDetails extends Record<string, unknown> {
  readonly operation: HindsightOperation;
  readonly bankId: string;
  readonly truncated: boolean;
  readonly fullOutputPath?: string;
}

export interface HindsightToolOutput {
  readonly content: [{ readonly type: "text"; readonly text: string }];
  readonly details: HindsightToolDetails;
}

export async function formatHindsightOutput(
  operation: HindsightOperation,
  bankId: string,
  value: unknown,
  summary: Readonly<Record<string, unknown>> = {},
): Promise<HindsightToolOutput> {
  const json = JSON.stringify(value, null, 2);
  const truncation = truncateHead(json, {
    maxLines: DEFAULT_MAX_LINES,
    maxBytes: DEFAULT_MAX_BYTES,
  });
  let text = truncation.content;
  let fullOutputPath: string | undefined;
  if (truncation.truncated) {
    const directory = await mkdtemp(join(tmpdir(), "pi-hindsight-"));
    const outputPath = join(directory, `${operation}.json`);
    fullOutputPath = outputPath;
    await withFileMutationQueue(outputPath, async () => {
      await writeFile(outputPath, json, { encoding: "utf8", mode: 0o600 });
    });
    text += `\n\n[Output truncated at ${truncation.outputLines} of ${truncation.totalLines} lines`;
    text += ` (${formatSize(truncation.outputBytes)} of ${formatSize(truncation.totalBytes)}).`;
    text += ` Full response saved to: ${fullOutputPath}]`;
  }
  return {
    content: [{ type: "text", text }],
    details: {
      operation,
      bankId,
      truncated: truncation.truncated,
      ...summary,
      ...(fullOutputPath === undefined ? {} : { fullOutputPath }),
    },
  };
}
