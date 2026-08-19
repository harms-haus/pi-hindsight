import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createHindsightClient } from "./client.js";
import type {
  FetchLike,
  HindsightClient,
  HindsightConfig,
  HindsightEnvironment,
} from "./contracts.js";
import { loadHindsightConfig, resolveBankId } from "./config.js";
import { getOrCreateProjectBankId } from "./project-settings.js";
import { deriveProjectBankId } from "./project.js";
import { createRecallTool, createReflectTool, createRetainTool } from "./tools.js";

export interface HindsightExtensionDependencies {
  readonly environment?: () => HindsightEnvironment;
  readonly fetch?: () => FetchLike;
  readonly client?: (config: HindsightConfig, fetch: FetchLike) => HindsightClient;
  readonly projectBankId?: (cwd: string, signal?: AbortSignal) => Promise<string>;
}

export function registerHindsightExtension(
  pi: ExtensionAPI,
  dependencies: HindsightExtensionDependencies = {},
): void {
  const environment = dependencies.environment ?? (() => process.env);
  const fetch = dependencies.fetch ?? (() => globalThis.fetch.bind(globalThis));
  const clientFactory =
    dependencies.client ??
    ((config: HindsightConfig, fetchImplementation: FetchLike) =>
      createHindsightClient(config, fetchImplementation));
  const deriveBankId =
    dependencies.projectBankId ??
    ((cwd: string, signal?: AbortSignal) =>
      deriveProjectBankId(cwd, (args, options) => pi.exec("git", [...args], options), signal));
  const projectBankIds = new Map<string, string>();

  let runtime:
    | {
        readonly config: ReturnType<typeof loadHindsightConfig>;
        readonly client: HindsightClient;
      }
    | undefined;
  const runtimeProvider = () => {
    if (runtime !== undefined) return runtime;
    const env = environment();
    const config = loadHindsightConfig(env);
    runtime = { config, client: clientFactory(config, fetch()) };
    return runtime;
  };

  const projectBankId = async (cwd: string, signal?: AbortSignal): Promise<string> => {
    const cached = projectBankIds.get(cwd);
    if (cached !== undefined) return cached;
    const bankId = await getOrCreateProjectBankId(cwd, () => deriveBankId(cwd, signal));
    projectBankIds.set(cwd, bankId);
    return bankId;
  };
  const bankIdProvider = (inputBankId: string | undefined, cwd: string, signal?: AbortSignal) =>
    resolveBankId(inputBankId, runtimeProvider().config, () => projectBankId(cwd, signal));

  pi.registerTool(createRetainTool(runtimeProvider, bankIdProvider));
  pi.registerTool(createRecallTool(runtimeProvider, bankIdProvider));
  pi.registerTool(createReflectTool(runtimeProvider, bankIdProvider));
}

export default function piHindsightExtension(pi: ExtensionAPI): void {
  registerHindsightExtension(pi);
}
