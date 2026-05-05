/**
 * Public Atlas Studio extension API.
 *
 * Extension authors can import these types when building local Atlas Studio
 * extensions. Runtime access is controlled by the permissions declared in
 * the extension manifest.
 */

export type AtlasExtensionPermission =
  | "ui:commands"
  | "workspace:read"
  | "workspace:write"
  | "terminal:run"
  | "chat:context"
  | "model:read";

export type AtlasExtensionCommandContribution = {
  id: string;
  title: string;
  description?: string;
};

export type AtlasExtensionManifest = {
  id: string;
  name: string;
  version: string;
  description: string;
  author: string;
  main: string;
  permissions: AtlasExtensionPermission[];
  contributes?: {
    commands?: AtlasExtensionCommandContribution[];
  };
};

export type AtlasCommandResult =
  | {
      ok: true;
      message?: string;
      output?: string;
    }
  | {
      ok: false;
      error: string;
    };

export type AtlasWorkspaceFile = {
  path: string;
  name: string;
  content?: string;
};

export type AtlasModelState = {
  status: "stopped" | "starting" | "running" | "error";
  endpoint: string;
  modelPath: string | null;
  modelName: string | null;
  error: string | null;
};

export type AtlasTerminalCommandProposal = {
  command: string;
  reason?: string;
};

export type AtlasExtensionApi = {
  ui: {
    showMessage(message: string): Promise<void>;
  };

  workspace: {
    getActiveFile(): Promise<AtlasWorkspaceFile | null>;
    readFile(path: string): Promise<AtlasWorkspaceFile>;
    writeFile(path: string, content: string): Promise<void>;
  };

  terminal: {
    proposeCommand(
      command: string,
      reason?: string
    ): Promise<AtlasTerminalCommandProposal>;
  };

  model: {
    getState(): Promise<AtlasModelState>;
  };
};

export type AtlasExtensionCommandHandler = (
  api: AtlasExtensionApi
) => Promise<AtlasCommandResult> | AtlasCommandResult;

export type AtlasExtensionActivationResult = {
  commands?: Record<string, AtlasExtensionCommandHandler>;
};

export type AtlasExtensionModule = {
  activate(
    api: AtlasExtensionApi
  ): Promise<AtlasExtensionActivationResult> | AtlasExtensionActivationResult;
};

export function defineAtlasExtension(
  extension: AtlasExtensionModule
): AtlasExtensionModule {
  return extension;
}
