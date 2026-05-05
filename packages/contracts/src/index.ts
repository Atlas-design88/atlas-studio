/**
 * Atlas Studio shared contracts.
 *
 * This package contains lightweight TypeScript types and IPC channel names shared
 * between the Electron shell, preload bridge, UI, terminal service, and future
 * extension tooling.
 */

export type AtlasResult<T> =
  | {
      ok: true;
      data: T;
    }
  | {
      ok: false;
      error: string;
    };

export type AtlasVoidResult =
  | {
      ok: true;
    }
  | {
      ok: false;
      error: string;
    };

export type AtlasWindowAction =
  | "minimize"
  | "maximize"
  | "close"
  | "reload"
  | "toggle-devtools";

export type FileTreeNodeType = "file" | "directory";

export type FileTreeNode = {
  path: string;
  name: string;
  type: FileTreeNodeType;
  children?: FileTreeNode[];
};

export type WorkspaceInfo = {
  path: string;
  name: string;
  children: FileTreeNode[];
};

export type CreateItemArgs = {
  basePath: string;
  baseType: FileTreeNodeType;
  name: string;
};

export type WorkspaceOpenFolderResult = WorkspaceInfo | null;

export type WorkspaceReadFileResult =
  | {
      ok: true;
      path: string;
      name: string;
      content: string;
    }
  | {
      ok: false;
      error: string;
    };

export type WorkspaceWriteFileResult =
  | {
      ok: true;
      path: string;
      name: string;
      content?: string;
    }
  | {
      ok: false;
      error: string;
    };

export type WorkspaceRefreshResult =
  | {
      ok: true;
      workspace: WorkspaceInfo;
    }
  | {
      ok: false;
      error: string;
    };

export type WorkspaceCreateItemResult =
  | {
      ok: true;
      workspace: WorkspaceInfo;
      path: string;
      name: string;
      type: FileTreeNodeType;
    }
  | {
      ok: false;
      error: string;
    };

export type WorkspaceDeletePathResult =
  | {
      ok: true;
      workspace: WorkspaceInfo;
    }
  | {
      ok: false;
      error: string;
    };

export type WorkspaceRenamePathResult =
  | {
      ok: true;
      workspace: WorkspaceInfo;
      path: string;
      name: string;
      type: FileTreeNodeType;
    }
  | {
      ok: false;
      error: string;
    };

export type WorkspaceSaveFileAsResult =
  | {
      ok: true;
      path: string;
      name: string;
      content: string;
    }
  | {
      ok: false;
      error: string;
    };

export type WorkspaceSearchMatch = {
  path: string;
  name: string;
  lineNumber: number;
  lineText: string;
};

export type WorkspaceSearchResult =
  | {
      ok: true;
      matches: WorkspaceSearchMatch[];
    }
  | {
      ok: false;
      error: string;
    };

export type ModelServerStatus = "stopped" | "starting" | "running" | "error";

export type ModelServerState = {
  status: ModelServerStatus;
  endpoint: string;
  modelPath: string | null;
  modelName: string | null;
  serverPath: string | null;
  error: string | null;
  lastLog: string | null;
};

export type BrowseModelResult =
  | {
      ok: true;
      path: string;
      name: string;
    }
  | {
      ok: false;
      canceled?: boolean;
      error: string;
    };

export type ModelStartArgs = {
  modelPath: string;
  port?: number;
  ctxSize?: number;
  gpuLayers?: number;
};

export type ModelStartResult =
  | {
      ok: true;
      state: ModelServerState;
    }
  | {
      ok: false;
      error: string;
      state: ModelServerState;
    };

export type ModelStopResult =
  | {
      ok: true;
      state: ModelServerState;
    }
  | {
      ok: false;
      error: string;
      state: ModelServerState;
    };

export type ChatRole = "system" | "user" | "assistant";

export type ChatMessage = {
  role: ChatRole;
  content: string;
};

export type ChatSendArgs = {
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
};

export type ChatSendResult =
  | {
      ok: true;
      content: string;
    }
  | {
      ok: false;
      error: string;
    };

export type TerminalSessionId = string;

export type TerminalCreateResult =
  | {
      ok: true;
      sessionId: TerminalSessionId;
    }
  | {
      ok: false;
      error: string;
    };

export type TerminalWriteArgs = {
  sessionId: TerminalSessionId;
  data: string;
};

export type TerminalResizeArgs = {
  sessionId: TerminalSessionId;
  cols: number;
  rows: number;
};

export type TerminalDataEvent = {
  sessionId: TerminalSessionId;
  data: string;
};

export type TerminalExitEvent = {
  sessionId: TerminalSessionId;
  exitCode: number | null;
};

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
  permissions?: AtlasExtensionPermission[];
  contributes?: {
    commands?: AtlasExtensionCommandContribution[];
  };
};

export type AtlasExtensionValidation = {
  valid: boolean;
  errors: string[];
  warnings: string[];
};

export type AtlasExtensionInfo = {
  id: string;
  path: string;
  enabled: boolean;
  manifest: AtlasExtensionManifest;
  validation: AtlasExtensionValidation;
  error?: string | null;
};

export type AtlasExtensionListResult =
  | {
      ok: true;
      directory: string;
      allowedPermissions: AtlasExtensionPermission[];
      extensions: AtlasExtensionInfo[];
    }
  | {
      ok: false;
      error: string;
    };

export type AtlasExtensionWriteResult =
  | {
      ok: true;
      path: string;
      directory?: string;
      allowedPermissions?: AtlasExtensionPermission[];
      extensions: AtlasExtensionInfo[];
    }
  | {
      ok: false;
      error: string;
    };

export type AtlasExtensionInstallResult =
  | {
      ok: true;
      installedId: string;
      directory: string;
      allowedPermissions: AtlasExtensionPermission[];
      extensions: AtlasExtensionInfo[];
    }
  | {
      ok: false;
      error: string;
      canceled?: boolean;
    };

export type AtlasExtensionExportResult =
  | {
      ok: true;
      zipPath: string;
    }
  | {
      ok: false;
      error: string;
      canceled?: boolean;
    };

export type AtlasExtensionCommandRunArgs = {
  activeFile?: {
    path: string;
    name: string;
  } | null;
};

export type AtlasExtensionCommandRunResult =
  | {
      ok: true;
      commandId: string;
      extensionId: string;
      title: string;
      output: string;
    }
  | {
      ok: false;
      error: string;
    };

export const AtlasIpcChannels = {
  app: {
    windowAction: "app:window-action"
  },
  workspace: {
    openFolder: "workspace:open-folder",
    refresh: "workspace:refresh",
    readFile: "workspace:read-file",
    writeFile: "workspace:write-file",
    writeGeneratedFile: "workspace:write-generated-file",
    saveFileAs: "workspace:save-file-as",
    createFile: "workspace:create-file",
    createFolder: "workspace:create-folder",
    deletePath: "workspace:delete-path",
    renamePath: "workspace:rename-path",
    searchContents: "workspace:search-contents"
  },
  model: {
    browseModel: "model:browse-model",
    browseServerBinary: "model:browse-server-binary",
    getState: "model:get-state",
    start: "model:start",
    stop: "model:stop",
    stateChanged: "model:state-changed"
  },
  chat: {
    send: "chat:send"
  },
  terminal: {
    create: "terminal:create",
    write: "terminal:write",
    resize: "terminal:resize",
    close: "terminal:close",
    data: "terminal:data",
    exit: "terminal:exit"
  },
  extensions: {
    list: "extensions:list",
    createExample: "extensions:create-example",
    createSdkDocs: "extensions:create-sdk-docs",
    createMarkdownFormatter: "extensions:create-markdown-formatter",
    openFolder: "extensions:open-folder",
    installFromZip: "extensions:install-from-zip",
    installFromFolder: "extensions:install-from-folder",
    exportAsZip: "extensions:export-as-zip",
    setEnabled: "extensions:set-enabled",
    deleteExtension: "extensions:delete",
    readManifest: "extensions:read-manifest",
    writeManifest: "extensions:write-manifest",
    createFolder: "extensions:create-folder",
    writeFile: "extensions:write-file",
    runCommand: "extensions:run-command"
  },
  clipboard: {
    readText: "clipboard:read-text",
    writeText: "clipboard:write-text"
  }
} as const;

export type AtlasIpcChannelGroup = keyof typeof AtlasIpcChannels;
