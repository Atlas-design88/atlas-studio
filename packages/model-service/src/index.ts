/**
 * Atlas Studio model service contracts and helpers.
 *
 * This package defines model-server state, llama-server launch configuration,
 * and small helpers shared by the desktop shell and future model tooling.
 */

export type AtlasModelServerStatus =
  | "stopped"
  | "starting"
  | "running"
  | "error";

export type AtlasModelServerState = {
  status: AtlasModelServerStatus;
  endpoint: string;
  modelPath: string | null;
  modelName: string | null;
  serverPath: string | null;
  error: string | null;
  lastLog: string | null;
};

export type AtlasModelStartOptions = {
  modelPath: string;
  serverPath?: string | null;
  host?: string;
  port?: number;
  ctxSize?: number;
  gpuLayers?: number;
  threads?: number;
};

export type AtlasModelLaunchPlan = {
  serverPath: string;
  args: string[];
  endpoint: string;
  chatCompletionsEndpoint: string;
};

export const DEFAULT_MODEL_HOST = "127.0.0.1";
export const DEFAULT_MODEL_PORT = 8080;
export const DEFAULT_CONTEXT_SIZE = 4096;
export const DEFAULT_GPU_LAYERS = 999;

export const DEFAULT_LLAMA_SERVER_CANDIDATES = [
  "/usr/local/bin/llama-server",
  "/usr/bin/llama-server",
  "~/llama.cpp/build/bin/llama-server"
] as const;

export function createStoppedModelState(): AtlasModelServerState {
  return {
    status: "stopped",
    endpoint: `http://${DEFAULT_MODEL_HOST}:${DEFAULT_MODEL_PORT}`,
    modelPath: null,
    modelName: null,
    serverPath: null,
    error: null,
    lastLog: null
  };
}

export function getModelFileName(modelPath: string) {
  return modelPath.replace(/\\/g, "/").split("/").filter(Boolean).pop() ?? modelPath;
}

export function buildLlamaServerArgs(options: AtlasModelStartOptions) {
  const host = options.host ?? DEFAULT_MODEL_HOST;
  const port = options.port ?? DEFAULT_MODEL_PORT;
  const ctxSize = options.ctxSize ?? DEFAULT_CONTEXT_SIZE;
  const gpuLayers = options.gpuLayers ?? DEFAULT_GPU_LAYERS;

  const args = [
    "--model",
    options.modelPath,
    "--host",
    host,
    "--port",
    String(port),
    "--ctx-size",
    String(ctxSize),
    "--n-gpu-layers",
    String(gpuLayers)
  ];

  if (typeof options.threads === "number" && Number.isFinite(options.threads)) {
    args.push("--threads", String(options.threads));
  }

  return args;
}

export function buildModelLaunchPlan(input: {
  serverPath: string;
  options: AtlasModelStartOptions;
}): AtlasModelLaunchPlan {
  const host = input.options.host ?? DEFAULT_MODEL_HOST;
  const port = input.options.port ?? DEFAULT_MODEL_PORT;
  const endpoint = `http://${host}:${port}`;

  return {
    serverPath: input.serverPath,
    args: buildLlamaServerArgs(input.options),
    endpoint,
    chatCompletionsEndpoint: `${endpoint}/v1/chat/completions`
  };
}

export function isLikelyGgufModel(path: string) {
  return path.toLowerCase().endsWith(".gguf");
}

export function createStartingModelState(input: {
  modelPath: string;
  serverPath: string;
  endpoint?: string;
}): AtlasModelServerState {
  return {
    status: "starting",
    endpoint: input.endpoint ?? `http://${DEFAULT_MODEL_HOST}:${DEFAULT_MODEL_PORT}`,
    modelPath: input.modelPath,
    modelName: getModelFileName(input.modelPath),
    serverPath: input.serverPath,
    error: null,
    lastLog: null
  };
}

export function createRunningModelState(
  state: AtlasModelServerState
): AtlasModelServerState {
  return {
    ...state,
    status: "running",
    error: null
  };
}

export function createErroredModelState(
  state: AtlasModelServerState,
  error: string
): AtlasModelServerState {
  return {
    ...state,
    status: "error",
    error
  };
}

export function summariseModelCommand(plan: AtlasModelLaunchPlan) {
  return [plan.serverPath, ...plan.args].join(" ");
}
