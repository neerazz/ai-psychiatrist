import { createDeepAgent, registerHarnessProfile } from "deepagents";
import type { SupportedResponseFormat } from "deepagents";

export const AGENT_NAMES = [
  "crisis-detector",
  "assistant",
  "topic-tracker",
  "context-fetcher",
  "analyst",
] as const;

export type AgentName = (typeof AGENT_NAMES)[number];
export type ModelProviderName = "anthropic" | "openai" | "google-genai";

export interface ModelOption {
  provider: ModelProviderName;
  model: string;
  label: string;
}

type DeepAgentModel = NonNullable<
  NonNullable<Parameters<typeof createDeepAgent>[0]>["model"]
>;

function isModelOption(model: ModelOption | DeepAgentModel): model is ModelOption {
  return (
    typeof model === "object" &&
    model !== null &&
    "provider" in model &&
    "model" in model &&
    "label" in model
  );
}

function resolveAgentModel(model: ModelOption | DeepAgentModel): DeepAgentModel {
  return isModelOption(model) ? modelSpec(model) : model;
}

type Environment = Record<string, string | undefined>;

const PROVIDERS: ReadonlyArray<{
  provider: ModelProviderName;
  key: string;
  modelKey: string;
  defaultModel: string;
  defaultLabel: string;
}> = [
  {
    provider: "anthropic",
    key: "ANTHROPIC_API_KEY",
    modelKey: "ANTHROPIC_MODEL",
    defaultModel: "claude-sonnet-5",
    defaultLabel: "Claude Sonnet 5",
  },
  {
    provider: "openai",
    key: "OPENAI_API_KEY",
    modelKey: "OPENAI_MODEL",
    defaultModel: "gpt-5.6-terra",
    defaultLabel: "GPT-5.6 Terra",
  },
  {
    provider: "google-genai",
    key: "GEMINI_API_KEY",
    modelKey: "GEMINI_MODEL",
    defaultModel: "gemini-3.7-flash",
    defaultLabel: "Gemini 3.7 Flash",
  },
];

export function listAvailableModels(env: Environment = process.env): ModelOption[] {
  return PROVIDERS.flatMap((entry) => {
    if (!env[entry.key]?.trim()) return [];
    const model = env[entry.modelKey]?.trim() || entry.defaultModel;
    return [
      {
        provider: entry.provider,
        model,
        label: model === entry.defaultModel ? entry.defaultLabel : model,
      },
    ];
  });
}

export function modelSpec(option: ModelOption): string {
  return `${option.provider}:${option.model}`;
}

export function resolveModelSelection(
  requested: string | undefined,
  available = listAvailableModels(),
): ModelOption {
  if (available.length === 0) {
    throw new Error(
      "No Deep Agents model is configured. Set ANTHROPIC_API_KEY, OPENAI_API_KEY, or GEMINI_API_KEY.",
    );
  }
  const selected = available.find((option) => modelSpec(option) === requested);
  if (requested === undefined) return available[0]!;
  if (!selected) throw new Error("Unsupported model.");
  return selected;
}

const DISABLED_DEEP_AGENT_TOOLS = [
  "ls",
  "read_file",
  "write_file",
  "edit_file",
  "delete",
  "glob",
  "grep",
  "execute",
  "task",
  "write_todos",
];

let profilesRegistered = false;

function registerRestrictedProfiles(): void {
  if (profilesRegistered) return;
  for (const { provider } of PROVIDERS) {
    registerHarnessProfile(provider, {
      excludedTools: DISABLED_DEEP_AGENT_TOOLS,
      generalPurposeSubagent: { enabled: false },
    });
  }
  profilesRegistered = true;
}

export function createRoleAgent(input: {
  name: AgentName;
  model: ModelOption | DeepAgentModel;
  systemPrompt: string;
}) {
  registerRestrictedProfiles();
  return createDeepAgent({
    name: input.name,
    model: resolveAgentModel(input.model),
    systemPrompt: input.systemPrompt,
  });
}

export function createStructuredRoleAgent<Schema extends SupportedResponseFormat>(input: {
  name: AgentName;
  model: ModelOption | DeepAgentModel;
  systemPrompt: string;
  schema: Schema;
}) {
  registerRestrictedProfiles();
  return createDeepAgent({
    name: input.name,
    model: resolveAgentModel(input.model),
    systemPrompt: input.systemPrompt,
    responseFormat: input.schema,
  });
}