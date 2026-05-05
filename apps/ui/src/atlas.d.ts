export {};

declare global {
  type FileTreeNode = { path: string; name: string; type: "file" | "directory"; children?: FileTreeNode[]; };
  type WorkspaceInfo = { path: string; name: string; children: FileTreeNode[]; };
  type CreateItemArgs = { basePath: string; baseType: "file" | "directory"; name: string; };
  type ReadFileResult = { ok: true; path: string; name: string; content: string } | { ok: false; error: string };
  type WriteFileResult = { ok: true } | { ok: false; error: string };
  type WorkspaceMutationResult = { ok: true; workspace: WorkspaceInfo; path: string; name: string } | { ok: false; error: string };
  type WriteGeneratedFileArgs = { path: string; content: string };
  type WriteGeneratedFileResult = { ok: true; workspace: WorkspaceInfo; path: string; name: string; content: string } | { ok: false; error: string };
  type RenamePathResult = { ok: true; workspace: WorkspaceInfo; path: string; name: string; type: "file" | "directory" } | { ok: false; error: string };
  type DeletePathResult = { ok: true; workspace: WorkspaceInfo } | { ok: false; error: string };
  type WorkspaceSearchMatch = { path: string; name: string; lineNumber: number; lineText: string };
  type WorkspaceSearchResult = { ok: true; matches: WorkspaceSearchMatch[] } | { ok: false; error: string };

  type TerminalCreateResult = { ok: true; sessionId: string; cwd: string } | { ok: false; error: string };
  type TerminalDataEvent = { sessionId: string; data: string };
  type TerminalExitEvent = { sessionId: string; exitCode: number | null; signal: string | null };

  type AtlasWindowAction = "minimize" | "maximize" | "unmaximize" | "toggle-maximize" | "toggleMaximize" | "close" | "reload" | "toggle-devtools" | "toggleDevTools";
  type AtlasWindowActionResult = { ok: true } | { ok: false; error: string };

  type ModelServerStatus = "stopped" | "starting" | "running" | "error";
  type ModelServerState = {
    status: ModelServerStatus;
    endpoint: string;
    modelPath: string | null;
    modelName: string | null;
    serverPath: string | null;
    error: string | null;
    lastLog: string | null;
  };
  type ModelBrowseResult = { ok: true; path: string; name: string } | { ok: false; error: string; canceled?: boolean };
  type ModelStartArgs = { modelPath: string; serverPath?: string; port?: number; ctxSize?: number; gpuLayers?: number };
  type ModelActionResult = { ok: true; state: ModelServerState } | { ok: false; error: string; state: ModelServerState };

  type ChatApiMessage = { role: "system" | "user" | "assistant"; content: string };
  type ChatSendArgs = { messages: ChatApiMessage[]; temperature?: number; maxTokens?: number };
  type ChatSendResult = { ok: true; content: string; model?: string } | { ok: false; error: string };


  type AtlasExtensionPermission =
    | "workspace:read"
    | "workspace:write"
    | "terminal:run"
    | "model:read"
    | "chat:read"
    | "chat:context"
    | "ui:commands";

  type AtlasExtensionManifest = {
    id: string;
    name: string;
    version: string;
    description?: string;
    author?: string;
    main?: string;
    permissions?: AtlasExtensionPermission[];
    contributes?: {
      commands?: Array<{
        id: string;
        title: string;
      }>;
    };
  };

  type AtlasExtensionValidation = {
    valid: boolean;
    errors: string[];
    warnings: string[];
  };

  type AtlasExtensionInfo = {
    id: string;
    path: string;
    enabled: boolean;
    manifest: AtlasExtensionManifest;
    validation: AtlasExtensionValidation;
    error?: string | null;
  };

  type AtlasExtensionListResult =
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

  type AtlasExtensionManifestReadResult =
    | { ok: true; id: string; path: string; content: string }
    | { ok: false; error: string };

  type AtlasExtensionCommandRunResult =
    | {
        ok: true;
        extensionId: string;
        commandId: string;
        title: string;
        output: string;
      }
    | {
        ok: false;
        error: string;
      };

  type AtlasExtensionCommandRunArgs = {
    activeFile?: {
      path: string;
      name: string;
    } | null;
  };

  type AtlasExtensionGeneratedFileArgs = {
    path: string;
    content: string;
  };

  type AtlasExtensionSdkDocsResult =
    | {
        ok: true;
        directory: string;
        files: string[];
        allowedPermissions: AtlasExtensionPermission[];
        extensions: AtlasExtensionInfo[];
      }
    | {
        ok: false;
        error: string;
      };


  type AtlasExtensionInstallZipResult =
    | {
        ok: true;
        directory: string;
        installedId: string;
        installedPath: string;
        allowedPermissions: AtlasExtensionPermission[];
        extensions: AtlasExtensionInfo[];
      }
    | {
        ok: false;
        error: string;
      };

  type AtlasExtensionExportZipResult =
    | {
        ok: true;
        zipPath: string;
      }
    | {
        ok: false;
        error: string;
      };


  interface Window {
    atlas?: {
      platform: string;
      versions: { electron: string; chrome: string; node: string };
      app: { windowAction: (action: AtlasWindowAction) => Promise<AtlasWindowActionResult> };
      workspace: {
        openFolder: () => Promise<WorkspaceInfo | null>;
        refresh: () => Promise<{ ok: true; workspace: WorkspaceInfo } | { ok: false; error: string }>;
        readFile: (filePath: string) => Promise<ReadFileResult>;
        writeFile: (filePath: string, content: string) => Promise<WriteFileResult>;
        saveFileAs: (content: string, suggestedName: string) => Promise<ReadFileResult>;
        createFile: (args: CreateItemArgs) => Promise<WorkspaceMutationResult>;
        createFolder: (args: CreateItemArgs) => Promise<WorkspaceMutationResult>;
        createWorkspaceFolder: (folderPath: string) => Promise<WorkspaceMutationResult>;
        createFolderPath: (folderPath: string) => Promise<WorkspaceMutationResult>;
        writeGeneratedFile: (args: WriteGeneratedFileArgs) => Promise<WriteGeneratedFileResult>;
        renamePath: (targetPath: string, newName: string) => Promise<RenamePathResult>;
        deletePath: (targetPath: string) => Promise<DeletePathResult>;
        searchText: (query: string) => Promise<WorkspaceSearchResult>;
      };
      terminal: {
        create: (args: { cwd?: string; cols?: number; rows?: number }) => Promise<TerminalCreateResult>;
        write: (sessionId: string, data: string) => Promise<{ ok: true }>;
        resize: (sessionId: string, cols: number, rows: number) => Promise<{ ok: true }>;
        close: (sessionId: string) => Promise<{ ok: true }>;
        onData: (callback: (event: TerminalDataEvent) => void) => () => void;
        onExit: (callback: (event: TerminalExitEvent) => void) => () => void;
      };
      model: {
        getState: () => Promise<ModelServerState>;
        browseModel: () => Promise<ModelBrowseResult>;
        browseServerBinary: () => Promise<ModelBrowseResult>;
        start: (args: ModelStartArgs) => Promise<ModelActionResult>;
        stop: () => Promise<ModelActionResult>;
        onState: (callback: (state: ModelServerState) => void) => () => void;
      };
      chat: {
        send: (args: ChatSendArgs) => Promise<ChatSendResult>;
      };
      extensions: {
        list: () => Promise<AtlasExtensionListResult>;
        createExample: () => Promise<AtlasExtensionListResult>;
        createSdkDocs: () => Promise<AtlasExtensionSdkDocsResult>;
        createMarkdownFormatter: () => Promise<AtlasExtensionSdkDocsResult>;
        installFromZip: () => Promise<AtlasExtensionInstallZipResult>;
        installFromFolder: () => Promise<AtlasExtensionInstallZipResult>;
        exportAsZip: (id: string) => Promise<AtlasExtensionExportZipResult>;
        createGeneratedFolder: (folderName: string) => Promise<AtlasExtensionListResult>;
        writeGeneratedFile: (args: AtlasExtensionGeneratedFileArgs) => Promise<AtlasExtensionListResult>;
        openFolder: () => Promise<{ ok: true; directory: string } | { ok: false; error: string }>;
        setEnabled: (id: string, enabled: boolean) => Promise<AtlasExtensionListResult>;
        readManifest: (id: string) => Promise<AtlasExtensionManifestReadResult>;
        writeManifest: (id: string, content: string) => Promise<AtlasExtensionListResult>;
        runCommand: (commandId: string, args?: AtlasExtensionCommandRunArgs) => Promise<AtlasExtensionCommandRunResult>;
        deleteExtension: (id: string) => Promise<AtlasExtensionListResult>;
      };
      clipboard: { readText: () => string; writeText: (text: string) => void };
    };
  }
}