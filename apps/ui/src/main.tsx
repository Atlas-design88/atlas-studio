import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import Editor, { type BeforeMount, type OnMount } from "@monaco-editor/react";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import "./styles.css";

type RightTab = "Model" | "Context" | "Chat";
type ActivityView = "files" | "search" | "source" | "run" | "ai" | "extensions";
type MenuName = "File" | "Edit" | "Window" | "Help";
type NameDialogState =
  | {
      mode: "file" | "folder";
      title: string;
      defaultName: string;
    }
  | {
      mode: "rename";
      title: string;
      defaultName: string;
      node: FileTreeNode;
    }
  | null;

type ManifestEditorState = {
  extensionId: string;
  extensionName: string;
  manifestPath: string;
  content: string;
  error: string | null;
} | null;

type ExtensionCommandRegistryItem = {
  extensionId: string;
  extensionName: string;
  extensionPath: string;
  enabled: boolean;
  valid: boolean;
  id: string;
  title: string;
};

type ExtensionCommandRunState = {
  commandId: string;
  extensionId: string;
  title: string;
  output: string;
  ranAt: string;
} | null;
type ActivityIconName =
  | "files"
  | "search"
  | "source"
  | "run"
  | "ai"
  | "extensions"
  | "account"
  | "settings";

type EditorJumpTarget = {
  path: string;
  lineNumber: number;
  searchQuery: string;
  nonce: number;
};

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

type AtlasProposedActionStatus = "pending" | "applied" | "rejected" | "error";

type AtlasProposedAction = {
  id: string;
  type:
    | "create_workspace"
    | "create_folder"
    | "write_file"
    | "run_terminal"
    | "create_extension_folder"
    | "write_extension_file";
  description?: string;
  path?: string;
  content?: string;
  command?: string;
  status: AtlasProposedActionStatus;
  error?: string | null;
};

type TerminalCommandRequest = {
  id: number;
  command: string;
};

type UiChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: number;
  actions?: AtlasProposedAction[];
};

let persistedAtlasChatMessages: UiChatMessage[] = [];
let persistedAtlasChatInput = "";
let persistedAtlasChatError: string | null = null;

const MAX_CHAT_CONTEXT_FILE_CHARS = 12000;
const LARGE_CONTEXT_TOKEN_WARNING = 12000;

const configureMonaco: BeforeMount = (monaco) => {
  monaco.editor.defineTheme("atlas-dark", {
    base: "vs-dark",
    inherit: true,
    rules: [
      { token: "comment", foreground: "6b8095", fontStyle: "italic" },
      { token: "keyword", foreground: "20dfae" },
      { token: "string", foreground: "b594ff" },
      { token: "number", foreground: "7fd7ff" }
    ],
    colors: {
      "editor.background": "#030910",
      "editor.foreground": "#dce8f4",
      "editorLineNumber.foreground": "#405266",
      "editorLineNumber.activeForeground": "#20dfae",
      "editorCursor.foreground": "#20dfae",
      "editor.selectionBackground": "#1ef0c733",
      "editor.lineHighlightBackground": "#12223588",
      "editorGutter.background": "#030910"
    }
  });
};

function getEditorLanguage(fileName: string) {
  const ext = fileName.toLowerCase().split(".").pop();

  if (ext === "py") return "python";
  if (ext === "ts" || ext === "tsx") return "typescript";
  if (ext === "js" || ext === "jsx") return "javascript";
  if (ext === "json") return "json";
  if (ext === "css") return "css";
  if (ext === "html") return "html";
  if (ext === "md") return "markdown";
  if (ext === "rs") return "rust";
  if (ext === "go") return "go";
  if (ext === "cpp" || ext === "cc" || ext === "cxx" || ext === "hpp") return "cpp";
  if (ext === "c" || ext === "h") return "c";
  if (ext === "sh" || ext === "bash") return "shell";
  if (ext === "yaml" || ext === "yml") return "yaml";
  if (ext === "xml") return "xml";

  return "plaintext";
}

function flattenFileNodes(nodes: FileTreeNode[]) {
  const files: FileTreeNode[] = [];

  function walk(items: FileTreeNode[]) {
    for (const item of items) {
      if (item.type === "file") {
        files.push(item);
      }

      if (item.type === "directory" && item.children) {
        walk(item.children);
      }
    }
  }

  walk(nodes);
  return files;
}

function relativeWorkspacePath(filePath: string, workspacePath: string) {
  if (filePath === workspacePath) {
    return ".";
  }

  if (filePath.startsWith(`${workspacePath}/`)) {
    return filePath.slice(workspacePath.length + 1);
  }

  return filePath;
}

function renderHighlightedText(text: string, query: string) {
  const cleanQuery = query.trim();

  if (!cleanQuery) {
    return text;
  }

  const lowerText = text.toLowerCase();
  const lowerQuery = cleanQuery.toLowerCase();
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  let index = lowerText.indexOf(lowerQuery);

  while (index !== -1) {
    if (index > cursor) {
      parts.push(text.slice(cursor, index));
    }

    parts.push(
      <mark key={`${index}-${parts.length}`} className="search-highlight">
        {text.slice(index, index + cleanQuery.length)}
      </mark>
    );

    cursor = index + cleanQuery.length;
    index = lowerText.indexOf(lowerQuery, cursor);
  }

  if (cursor < text.length) {
    parts.push(text.slice(cursor));
  }

  return parts;
}


function stripAtlasActionBlocks(content: string) {
  return content
    .replace(/```atlas-actions\s*[\s\S]*?```/gi, "")
    .replace(/```atlas-action\s*[\s\S]*?```/gi, "")
    .replace(/```json\s*(?:\[\s*)?\{\s*"type"\s*:\s*"(?:create_workspace|create_folder|write_file|run_terminal|create_extension_folder|write_extension_file)"[\s\S]*?```/gi, "")
    .replace(/```json\s*\[\s*\{\s*"type"\s*:\s*"(?:create_workspace|create_folder|write_file|run_terminal|create_extension_folder|write_extension_file)"[\s\S]*?```/gi, "")
    .trim();
}

function parseLegacyJsonActionBlock(block: string): AtlasProposedAction[] {
  const actions: AtlasProposedAction[] = [];

  try {
    const parsed = JSON.parse(block.trim()) as unknown;
    const items = Array.isArray(parsed) ? parsed : [parsed];

    for (const item of items) {
      if (!item || typeof item !== "object") continue;

      const candidate = item as {
        type?: unknown;
        description?: unknown;
        path?: unknown;
        content?: unknown;
        command?: unknown;
      };

      if (
        candidate.type !== "create_workspace" &&
        candidate.type !== "create_folder" &&
        candidate.type !== "write_file" &&
        candidate.type !== "run_terminal" &&
        candidate.type !== "create_extension_folder" &&
        candidate.type !== "write_extension_file"
      ) {
        continue;
      }

      actions.push({
        id: `action-${Date.now()}-${actions.length}-${Math.random().toString(16).slice(2)}`,
        type: candidate.type,
        description:
          typeof candidate.description === "string" ? candidate.description : undefined,
        path: typeof candidate.path === "string" ? candidate.path : undefined,
        content: typeof candidate.content === "string" ? candidate.content : undefined,
        command: typeof candidate.command === "string" ? candidate.command : undefined,
        status: "pending",
        error: null
      });
    }
  } catch {
    // Ignore malformed JSON blocks. The newer atlas-action format below is preferred.
  }

  return actions;
}

function stripNestedCodeFence(value: string) {
  const trimmed = value.trimEnd();
  const fenceMatch = /^```[a-zA-Z0-9_-]*\n([\s\S]*?)\n```\s*$/.exec(trimmed.trim());

  if (fenceMatch) {
    return fenceMatch[1].trimEnd();
  }

  return trimmed;
}

function normaliseBlockScalar(value: string) {
  const lines = value.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");

  while (lines.length > 0 && lines[0].trim() === "") {
    lines.shift();
  }

  while (lines.length > 0 && lines[lines.length - 1].trim() === "") {
    lines.pop();
  }

  const indents = lines
    .filter((line) => line.trim().length > 0)
    .map((line) => line.match(/^\s*/)?.[0].length ?? 0);

  const minIndent = indents.length > 0 ? Math.min(...indents) : 0;

  return lines.map((line) => line.slice(minIndent)).join("\n").trimEnd();
}

function parseLineBasedActionBlock(block: string): AtlasProposedAction | null {
  const normalised = block.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
  const lines = normalised.split("\n");
  const values = new Map<string, string>();

  let content: string | undefined;
  let command: string | undefined;
  let bodyKey: "content" | "command" | null = null;
  let bodyLines: string[] = [];

  for (const rawLine of lines) {
    if (bodyKey) {
      bodyLines.push(rawLine);
      continue;
    }

    const match = /^([a-zA-Z_][a-zA-Z0-9_-]*)\s*:\s*(.*)$/.exec(rawLine.trimEnd());

    if (!match) continue;

    const key = match[1].toLowerCase();
    const value = match[2] ?? "";

    if (key === "content" || key === "command") {
      const sameLineValue = value.trim();

      if (sameLineValue && sameLineValue !== "|" && sameLineValue !== ">") {
        if (key === "content") {
          content = stripNestedCodeFence(sameLineValue);
        } else {
          command = sameLineValue;
        }
      } else {
        bodyKey = key;
        bodyLines = [];
      }

      continue;
    }

    values.set(key, value.trim());
  }

  if (bodyKey) {
    const body = stripNestedCodeFence(normaliseBlockScalar(bodyLines.join("\n")));

    if (bodyKey === "content") {
      content = body;
    } else {
      command = body.trim();
    }
  }

  const type = values.get("type");

  if (
    type !== "create_workspace" &&
    type !== "create_folder" &&
    type !== "write_file" &&
    type !== "run_terminal" &&
    type !== "create_extension_folder" &&
    type !== "write_extension_file"
  ) {
    return null;
  }

  return {
    id: `action-${Date.now()}-${type}-${Math.random().toString(16).slice(2)}`,
    type,
    description: values.get("description"),
    path: values.get("path"),
    content,
    command: command ?? values.get("command"),
    status: "pending",
    error: null
  };
}

function inferMarkdownFileActions(content: string): AtlasProposedAction[] {
  const actions: AtlasProposedAction[] = [];
  const pathPattern = String.raw`(?:^|\n)(?:File|Path|Filename|Create file|Write file)\s*[:\-]?\s*\`?([A-Za-z0-9_./-]+\.[A-Za-z0-9_+-]+)\`?[^\n]*\n[\s\S]{0,260}?\`\`\`[A-Za-z0-9_-]*\n([\s\S]*?)\n\`\`\``;
  const regex = new RegExp(pathPattern, "gi");
  let match: RegExpExecArray | null;

  while ((match = regex.exec(content)) !== null) {
    const path = match[1]?.trim();
    const fileContent = match[2]?.trimEnd() ?? "";

    if (!path || !fileContent) continue;

    actions.push({
      id: `action-${Date.now()}-markdown-file-${Math.random().toString(16).slice(2)}`,
      type: "write_file",
      description: `Write ${path}`,
      path,
      content: fileContent,
      status: "pending",
      error: null
    });
  }

  return actions;
}

function parseAtlasActions(content: string): AtlasProposedAction[] {
  const actions: AtlasProposedAction[] = [];

  const addUniqueActions = (nextActions: AtlasProposedAction[]) => {
    for (const action of nextActions) {
      const key = `${action.type}:${action.path ?? ""}:${action.command ?? ""}`;
      const exists = actions.some(
        (existing) => `${existing.type}:${existing.path ?? ""}:${existing.command ?? ""}` === key
      );

      if (!exists) {
        actions.push(action);
      }
    }
  };

  const lineBlockRegex = /```atlas-action\s*([\s\S]*?)```/gi;
  let lineMatch: RegExpExecArray | null;

  while ((lineMatch = lineBlockRegex.exec(content)) !== null) {
    const action = parseLineBasedActionBlock(lineMatch[1]);

    if (action) {
      addUniqueActions([action]);
    }
  }

  const legacyBlockRegex = /```atlas-actions\s*([\s\S]*?)```/gi;
  let legacyMatch: RegExpExecArray | null;

  while ((legacyMatch = legacyBlockRegex.exec(content)) !== null) {
    addUniqueActions(parseLegacyJsonActionBlock(legacyMatch[1]));
  }

  const jsonBlockRegex = /```json\s*([\s\S]*?)```/gi;
  let jsonMatch: RegExpExecArray | null;

  while ((jsonMatch = jsonBlockRegex.exec(content)) !== null) {
    addUniqueActions(parseLegacyJsonActionBlock(jsonMatch[1]));
  }

  // Fallback: if the model writes "File: path" followed by a normal code fence,
  // convert that into a write_file action instead of losing the file content.
  addUniqueActions(inferMarkdownFileActions(content));

  const trimmed = content.trim();

  if (
    (trimmed.startsWith("[") && trimmed.endsWith("]")) ||
    (trimmed.startsWith("{") && trimmed.endsWith("}"))
  ) {
    addUniqueActions(parseLegacyJsonActionBlock(trimmed));
  }

  // If a write_file action has no content, keep it visible but mark it as an error
  // instead of silently applying an empty file.
  return actions.map((action) => {
    if ((action.type === "write_file" || action.type === "write_extension_file") && (!action.content || action.content.trim().length === 0)) {
      return {
        ...action,
        status: "error" as AtlasProposedActionStatus,
        error: "Atlas parsed a write-file action, but the model did not include file content. Ask it to regenerate the file content."
      };
    }

    return action;
  });
}

function actionTypeLabel(action: AtlasProposedAction) {
  if (action.type === "create_workspace") return "Create workspace";
  if (action.type === "create_folder") return "Create folder";
  if (action.type === "write_file") return "Write file";
  if (action.type === "create_extension_folder") return "Create extension folder";
  if (action.type === "write_extension_file") return "Write extension file";
  return "Run terminal command";
}


function extensionActionDisplayPath(value: string | undefined) {
  if (!value) return "No extension path";

  const cleaned = value.replace(/\\/g, "/").trim();

  if (
    cleaned.startsWith("~/.atlas-studio/extensions") ||
    cleaned.startsWith(".atlas-studio/extensions") ||
    cleaned.startsWith("/home/")
  ) {
    return cleaned;
  }

  return `~/.atlas-studio/extensions/${cleaned}`;
}

function actionTargetLabel(action: AtlasProposedAction) {
  if (action.type === "create_workspace") return action.path ?? "New workspace";
  if (action.type === "run_terminal") return action.command ?? "No command";
  if (action.type === "create_extension_folder") return extensionActionDisplayPath(action.path);
  if (action.type === "write_extension_file") return extensionActionDisplayPath(action.path);
  return action.path ?? "No path";
}

function isRiskyTerminalCommand(command: string) {
  const lower = command.toLowerCase();

  return (
    /\brm\s+-rf\b/.test(lower) ||
    /\bsudo\b/.test(lower) ||
    /\bmkfs\b/.test(lower) ||
    /\bdd\s+/.test(lower) ||
    /curl\b[\s\S]*\|\s*(bash|sh)/.test(lower) ||
    /wget\b[\s\S]*\|\s*(bash|sh)/.test(lower) ||
    /git\s+reset\s+--hard/.test(lower) ||
    /git\s+clean\s+-fd/.test(lower)
  );
}

function App() {
  const [rightTab, setRightTab] = useState<RightTab>("Model");
  const [activeActivity, setActiveActivity] = useState<ActivityView>("files");
  const [workspace, setWorkspace] = useState<WorkspaceInfo | null>(null);
  const [selectedNode, setSelectedNode] = useState<FileTreeNode | null>(null);
  const [selectedFile, setSelectedFile] = useState<FileTreeNode | null>(null);
  const [fileContent, setFileContent] = useState("");
  const [savedContent, setSavedContent] = useState("");
  const [editorError, setEditorError] = useState<string | null>(null);
  const [openMenu, setOpenMenu] = useState<MenuName | null>(null);
  const [showAbout, setShowAbout] = useState(false);
  const [showLocalProfile, setShowLocalProfile] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [nameDialog, setNameDialog] = useState<NameDialogState>(null);
  const [editorJumpTarget, setEditorJumpTarget] = useState<EditorJumpTarget | null>(null);
  const [attachedFiles, setAttachedFiles] = useState<FileTreeNode[]>([]);
  const [modelState, setModelState] = useState<ModelServerState>({
    status: "stopped",
    endpoint: "http://127.0.0.1:8080",
    modelPath: null,
    modelName: null,
    serverPath: null,
    error: null,
    lastLog: null
  });
  const [modelBusy, setModelBusy] = useState(false);
  const [terminalCommandQueue, setTerminalCommandQueue] = useState<TerminalCommandRequest[]>([]);
  const [extensions, setExtensions] = useState<AtlasExtensionInfo[]>([]);
  const [extensionsDirectory, setExtensionsDirectory] = useState<string | null>(null);
  const [extensionPermissions, setExtensionPermissions] = useState<AtlasExtensionPermission[]>([]);
  const [extensionsBusy, setExtensionsBusy] = useState(false);
  const [extensionsError, setExtensionsError] = useState<string | null>(null);
  const [extensionsLastValidated, setExtensionsLastValidated] = useState<string | null>(null);
  const [extensionCommandRunningId, setExtensionCommandRunningId] = useState<string | null>(null);
  const [extensionCommandResult, setExtensionCommandResult] = useState<ExtensionCommandRunState>(null);
  const [manifestEditor, setManifestEditor] = useState<ManifestEditorState>(null);
  const [manifestEditorSaving, setManifestEditorSaving] = useState(false);

  const isDirty = fileContent !== savedContent;

  useEffect(() => {
    let mounted = true;

    void window.atlas?.model.getState().then((state) => {
      if (mounted && state) {
        setModelState(state);
      }
    });

    const removeStateListener = window.atlas?.model.onState((state) => {
      setModelState(state);
    });

    return () => {
      mounted = false;
      removeStateListener?.();
    };
  }, []);

  useEffect(() => {
    void refreshExtensions();
  }, []);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ path?: string; name?: string }>).detail;

      if (!detail?.path) {
        return;
      }

      void selectNode({
        path: detail.path,
        name: detail.name ?? detail.path.split("/").pop() ?? "updated-file",
        type: "file"
      });
    };

    window.addEventListener("atlas:open-written-file", handler);

    return () => {
      window.removeEventListener("atlas:open-written-file", handler);
    };
  }, []);

  async function refreshExtensions() {
    const api = window.atlas?.extensions;

    if (!api) {
      setExtensionsError("Extensions API is not available. Rebuild Electron after replacing preload/main files.");
      return;
    }

    setExtensionsBusy(true);
    const result = await api.list();
    setExtensionsBusy(false);

    if (!result.ok) {
      setExtensionsError(result.error);
      return;
    }

    setExtensions(result.extensions);
    setExtensionsDirectory(result.directory);
    setExtensionPermissions(result.allowedPermissions ?? []);
    setExtensionsLastValidated(new Date().toLocaleTimeString());
    setExtensionsError(null);
  }

  async function createExampleExtension() {
    const api = window.atlas?.extensions;

    if (!api) {
      setExtensionsError("Extensions API is not available. Rebuild Electron after replacing preload/main files.");
      return;
    }

    setExtensionsBusy(true);

    const result = await api.createExample();

    setExtensionsBusy(false);

    if (!result.ok) {
      setExtensionsError(result.error);
      return;
    }

    setExtensions(result.extensions);
    setExtensionsDirectory(result.directory);
    setExtensionPermissions(result.allowedPermissions ?? []);
    setExtensionsLastValidated(new Date().toLocaleTimeString());
    setExtensionsError(null);
    setActiveActivity("extensions");
  }

  async function createExtensionSdkDocs() {
    const api = window.atlas?.extensions;

    if (!api?.createSdkDocs) {
      setExtensionsError("Extension SDK docs API is not available. Rebuild Electron after replacing preload/main files.");
      return;
    }

    setExtensionsBusy(true);

    const result = await api.createSdkDocs();

    setExtensionsBusy(false);

    if (!result.ok) {
      setExtensionsError(result.error);
      return;
    }

    setExtensions(result.extensions);
    setExtensionsDirectory(result.directory);
    setExtensionPermissions(result.allowedPermissions ?? []);
    setExtensionsLastValidated(new Date().toLocaleTimeString());
    setExtensionsError(`Created SDK docs: ${result.files.length} file(s).`);
    setActiveActivity("extensions");
  }

  async function createMarkdownFormatterExtension() {
    const api = window.atlas?.extensions;

    if (!api?.createMarkdownFormatter) {
      setExtensionsError("Markdown Formatter extension API is not available. Rebuild Electron after replacing preload/main files.");
      return;
    }

    setExtensionsBusy(true);

    const result = await api.createMarkdownFormatter();

    setExtensionsBusy(false);

    if (!result.ok) {
      setExtensionsError(result.error);
      return;
    }

    setExtensions(result.extensions);
    setExtensionsDirectory(result.directory);
    setExtensionPermissions(result.allowedPermissions ?? []);
    setExtensionsLastValidated(new Date().toLocaleTimeString());
    setExtensionsError(`Created Markdown Formatter extension: ${result.files.length} file(s).`);
    setActiveActivity("extensions");
  }

  async function openExtensionsFolder() {
    const api = window.atlas?.extensions;

    if (!api) {
      setExtensionsError("Extensions API is not available. Rebuild Electron after replacing preload/main files.");
      return;
    }

    const result = await api.openFolder();

    if (!result.ok) {
      setExtensionsError(result.error);
      return;
    }

    setExtensionsError(null);
  }


  async function installExtensionFromZip() {
    const api = window.atlas?.extensions;

    if (!api?.installFromZip) {
      setExtensionsError("Install extension from ZIP API is not available. Rebuild Electron after replacing preload/main files.");
      return;
    }

    setExtensionsBusy(true);
    const result = await api.installFromZip();
    setExtensionsBusy(false);

    if (!result.ok) {
      setExtensionsError(result.error);
      return;
    }

    setExtensions(result.extensions);
    setExtensionsDirectory(result.directory);
    setExtensionPermissions(result.allowedPermissions ?? []);
    setExtensionsLastValidated(new Date().toLocaleTimeString());
    setExtensionsError(`Installed extension: ${result.installedId}`);
    setActiveActivity("extensions");
  }


  async function installExtensionFromFolder() {
    const api = window.atlas?.extensions;

    if (!api?.installFromFolder) {
      setExtensionsError("Install extension from folder API is not available. Rebuild Electron after replacing preload/main files.");
      return;
    }

    setExtensionsBusy(true);
    const result = await api.installFromFolder();
    setExtensionsBusy(false);

    if (!result.ok) {
      setExtensionsError(result.error);
      return;
    }

    setExtensions(result.extensions);
    setExtensionsDirectory(result.directory);
    setExtensionPermissions(result.allowedPermissions ?? []);
    setExtensionsLastValidated(new Date().toLocaleTimeString());
    setExtensionsError(`Installed extension folder: ${result.installedId}`);
    setActiveActivity("extensions");
  }

  async function exportExtensionAsZip(id: string) {
    const api = window.atlas?.extensions;

    if (!api?.exportAsZip) {
      setExtensionsError("Export extension as ZIP API is not available. Rebuild Electron after replacing preload/main files.");
      return;
    }

    setExtensionsBusy(true);
    const result = await api.exportAsZip(id);
    setExtensionsBusy(false);

    if (!result.ok) {
      setExtensionsError(result.error);
      return;
    }

    setExtensionsError(`Exported extension ZIP: ${result.zipPath}`);
  }

  async function setExtensionEnabled(id: string, enabled: boolean) {
    const api = window.atlas?.extensions;

    if (!api) {
      setExtensionsError("Extensions API is not available. Rebuild Electron after replacing preload/main files.");
      return;
    }

    setExtensionsBusy(true);

    const result = await api.setEnabled(id, enabled);

    setExtensionsBusy(false);

    if (!result.ok) {
      setExtensionsError(result.error);
      return;
    }

    setExtensions(result.extensions);
    setExtensionsDirectory(result.directory);
    setExtensionPermissions(result.allowedPermissions ?? []);
    setExtensionsLastValidated(new Date().toLocaleTimeString());
    setExtensionsError(null);
  }


  async function deleteExtension(id: string) {
    const target = extensions.find((extension) => extension.id === id);
    const label = target?.manifest.name ?? id;

    const confirmed = window.confirm(
      `Delete extension "${label}"?\n\nThis removes the extension folder from ~/.atlas-studio/extensions. This cannot be undone.`
    );

    if (!confirmed) {
      return;
    }

    const api = window.atlas?.extensions;

    if (!api?.deleteExtension) {
      setExtensionsError("Delete extension API is not available. Rebuild Electron after replacing preload/main files.");
      return;
    }

    setExtensionsBusy(true);
    const result = await api.deleteExtension(id);
    setExtensionsBusy(false);

    if (!result.ok) {
      setExtensionsError(result.error);
      return;
    }

    setExtensions(result.extensions);
    setExtensionsDirectory(result.directory);
    setExtensionPermissions(result.allowedPermissions ?? []);
    setExtensionsLastValidated(new Date().toLocaleTimeString());
    setExtensionsError(null);

    if (extensionCommandResult?.extensionId === id) {
      setExtensionCommandResult(null);
    }
  }

  async function openExtensionManifestEditor(extension: AtlasExtensionInfo) {
    const api = window.atlas?.extensions;

    if (!api?.readManifest) {
      setExtensionsError("Manifest editor API is not available. Rebuild Electron after replacing preload/main files.");
      return;
    }

    setExtensionsBusy(true);
    const result = await api.readManifest(extension.id);
    setExtensionsBusy(false);

    if (!result.ok) {
      setExtensionsError(result.error);
      return;
    }

    setManifestEditor({
      extensionId: extension.id,
      extensionName: extension.manifest.name,
      manifestPath: result.path,
      content: result.content,
      error: null
    });
    setExtensionsError(null);
  }

  async function saveExtensionManifest(content: string) {
    if (!manifestEditor) return;

    const api = window.atlas?.extensions;

    if (!api?.writeManifest) {
      setManifestEditor((current) =>
        current
          ? { ...current, error: "Manifest save API is not available. Rebuild Electron after replacing preload/main files." }
          : current
      );
      return;
    }

    setManifestEditorSaving(true);
    const result = await api.writeManifest(manifestEditor.extensionId, content);
    setManifestEditorSaving(false);

    if (!result.ok) {
      setManifestEditor((current) =>
        current ? { ...current, error: result.error } : current
      );
      return;
    }

    setExtensions(result.extensions);
    setExtensionsDirectory(result.directory);
    setExtensionPermissions(result.allowedPermissions ?? []);
    setExtensionsLastValidated(new Date().toLocaleTimeString());
    setManifestEditor(null);
    setExtensionsError(null);
  }

  async function runExtensionCommand(commandId: string) {
    const api = window.atlas?.extensions;

    if (!api?.runCommand) {
      setExtensionsError("Extension command runner API is not available. Rebuild Electron after replacing preload/main files.");
      return;
    }

    setExtensionCommandRunningId(commandId);
    setExtensionsError(null);

    const result = await api.runCommand(commandId, {
      activeFile: selectedFile
        ? {
            path: selectedFile.path,
            name: selectedFile.name
          }
        : null
    });

    setExtensionCommandRunningId(null);

    if (!result.ok) {
      setExtensionsError(result.error);
      return;
    }

    setExtensionCommandResult({
      commandId: result.commandId,
      extensionId: result.extensionId,
      title: result.title,
      output: result.output,
      ranAt: new Date().toLocaleTimeString()
    });
    setActiveActivity("extensions");
  }

  function runApprovedTerminalCommand(command: string) {
    const cleanCommand = command.trim();

    if (!cleanCommand) {
      setEditorError("Terminal command is empty.");
      return;
    }

    setTerminalOpen(true);
    setTerminalCommandQueue((commands) => [
      ...commands,
      {
        id: Date.now(),
        command: cleanCommand
      }
    ]);
    setEditorError(null);
  }

  async function openFolder() {
    const selected = await window.atlas?.workspace.openFolder();

    if (selected) {
      setWorkspace(selected);
      setSelectedNode(null);
      setSelectedFile(null);
      setFileContent("");
      setSavedContent("");
      setAttachedFiles([]);
      setEditorError(null);
      setActiveActivity("files");
    }

    setOpenMenu(null);
  }

  function closeWorkspace() {
    setWorkspace(null);
    setSelectedNode(null);
    setSelectedFile(null);
    setFileContent("");
    setSavedContent("");
    setAttachedFiles([]);
    setEditorError(null);
    setOpenMenu(null);
  }

  async function selectNode(
    node: FileTreeNode,
    jumpTarget?: { lineNumber: number; searchQuery: string }
  ) {
    setSelectedNode(node);

    if (node.type !== "file") {
      return;
    }

    const result = await window.atlas?.workspace.readFile(node.path);

    if (!result) {
      setSelectedFile(node);
      setFileContent("");
      setSavedContent("");
      setEditorError("Atlas preload is not available.");
      return;
    }

    if (!result.ok) {
      setSelectedFile(node);
      setFileContent("");
      setSavedContent("");
      setEditorError(result.error);
      return;
    }

    setSelectedFile(node);
    setFileContent(result.content);
    setSavedContent(result.content);
    setEditorError(null);

    if (jumpTarget) {
      setEditorJumpTarget({
        path: node.path,
        lineNumber: jumpTarget.lineNumber,
        searchQuery: jumpTarget.searchQuery,
        nonce: Date.now()
      });
    }
  }

  async function openSearchMatch(match: WorkspaceSearchMatch, searchQuery: string) {
    await selectNode(
      {
        path: match.path,
        name: match.name,
        type: "file"
      },
      {
        lineNumber: match.lineNumber,
        searchQuery
      }
    );
  }

  function attachContextFile(file: FileTreeNode | null, label: string) {
    if (!file || file.type !== "file") {
      setEditorError(`No ${label} file available to attach.`);
      setRightTab("Context");
      return;
    }

    setAttachedFiles((files) => {
      if (files.some((existing) => existing.path === file.path)) {
        return files;
      }

      return [...files, file];
    });

    setRightTab("Context");
    setEditorError(null);
  }

  function addActiveFileToContext() {
    attachContextFile(selectedFile, "active");
  }

  function addSelectedFileToContext() {
    attachContextFile(selectedNode?.type === "file" ? selectedNode : null, "selected");
  }

  function addOpenFileToContext() {
    attachContextFile(selectedFile, "open");
  }

  function removeAttachedFile(pathToRemove: string) {
    setAttachedFiles((files) => files.filter((file) => file.path !== pathToRemove));
  }

  function clearAttachedFiles() {
    setAttachedFiles([]);
  }

  async function openAttachedFile(file: FileTreeNode) {
    await selectNode(file);
    setRightTab("Context");
  }

  async function saveActiveFile() {
    if (!selectedFile) return;

    if (selectedFile.path.startsWith("untitled://")) {
      const result = await window.atlas?.workspace.saveFileAs(
        fileContent,
        selectedFile.name
      );

      if (!result) {
        setEditorError("Save As API is not available.");
        return;
      }

      if (!result.ok) {
        setEditorError(result.error);
        return;
      }

      const oldPath = selectedFile.path;
      const savedFile: FileTreeNode = {
        path: result.path,
        name: result.name,
        type: "file"
      };

      setSelectedNode(savedFile);
      setSelectedFile(savedFile);
      setAttachedFiles((files) =>
        files.map((file) => (file.path === oldPath ? savedFile : file))
      );
      setFileContent(result.content);
      setSavedContent(result.content);
      setEditorError(null);

      const refreshed = await window.atlas?.workspace.refresh();
      if (refreshed?.ok) {
        setWorkspace(refreshed.workspace);
      }

      return;
    }

    const result = await window.atlas?.workspace.writeFile(
      selectedFile.path,
      fileContent
    );

    if (!result) {
      setEditorError("Atlas preload is not available.");
      return;
    }

    if (!result.ok) {
      setEditorError(result.error);
      return;
    }

    setSavedContent(fileContent);
    setEditorError(null);
  }

  async function refreshWorkspace() {
    const result = await window.atlas?.workspace.refresh();

    if (!result) {
      setEditorError("Atlas preload is not available.");
      return;
    }

    if (!result.ok) {
      setEditorError(result.error);
      return;
    }

    setWorkspace(result.workspace);
    setEditorError(null);
  }

  function createTarget(): CreateItemArgs | null {
    if (!workspace) {
      setEditorError("Open a workspace first.");
      return null;
    }

    return {
      basePath: selectedNode?.path ?? workspace.path,
      baseType: selectedNode?.type ?? "directory",
      name: ""
    };
  }

  function createNewFile() {
    setOpenMenu(null);
    setActiveActivity("files");
    setNameDialog({
      mode: "file",
      title: "New File",
      defaultName: "untitled.txt"
    });
  }

  function createNewFolder() {
    setOpenMenu(null);
    setActiveActivity("files");

    if (!workspace) {
      setEditorError("Open a workspace first to create folders.");
      return;
    }

    setNameDialog({
      mode: "folder",
      title: "New Folder",
      defaultName: "new-folder"
    });
  }

  async function createFileWithName(name: string) {
    const cleanName = name.trim();

    if (!cleanName) {
      setEditorError("File name cannot be empty.");
      return;
    }

    if (!workspace) {
      const virtualFile: FileTreeNode = {
        path: `untitled://${Date.now()}-${cleanName}`,
        name: cleanName,
        type: "file"
      };

      setSelectedNode(virtualFile);
      setSelectedFile(virtualFile);
      setFileContent("");
      setSavedContent("");
      setEditorError(null);
      setActiveActivity("files");
      return;
    }

    const target = createTarget();
    if (!target) return;

    const api = window.atlas?.workspace.createFile;

    if (!api) {
      setEditorError("Create file API is not available. Check preload.ts and rebuild Electron.");
      return;
    }

    const result = await api({
      ...target,
      name: cleanName
    });

    if (!result.ok) {
      setEditorError(result.error);
      return;
    }

    setWorkspace(result.workspace);
    setEditorError(null);

    await selectNode({
      path: result.path,
      name: result.name,
      type: "file"
    });
  }

  async function createFolderWithName(name: string) {
    const cleanName = name.trim();

    if (!cleanName) {
      setEditorError("Folder name cannot be empty.");
      return;
    }

    if (!workspace) {
      setEditorError("Open a workspace first to create folders.");
      return;
    }

    const target = createTarget();
    if (!target) return;

    const api = window.atlas?.workspace.createFolder;

    if (!api) {
      setEditorError("Create folder API is not available. Check preload.ts and rebuild Electron.");
      return;
    }

    const result = await api({
      ...target,
      name: cleanName
    });

    if (!result.ok) {
      setEditorError(result.error);
      return;
    }

    setWorkspace(result.workspace);
    setSelectedNode({
      path: result.path,
      name: result.name,
      type: "directory",
      children: []
    });
    setEditorError(null);
  }

  function startRenameNode(node?: FileTreeNode) {
    const targetNode = node ?? selectedNode;

    if (!targetNode) {
      setEditorError("Select a file or folder first.");
      return;
    }

    setOpenMenu(null);
    setActiveActivity("files");

    setNameDialog({
      mode: "rename",
      title: `Rename ${targetNode.type === "directory" ? "Folder" : "File"}`,
      defaultName: targetNode.name,
      node: targetNode
    });
  }

  async function renameNodeWithName(node: FileTreeNode, newName: string) {
    const cleanName = newName.trim();

    if (!cleanName) {
      setEditorError("Name cannot be empty.");
      return;
    }

    if (node.path.startsWith("untitled://")) {
      const renamedNode: FileTreeNode = {
        ...node,
        path: `untitled://${Date.now()}-${cleanName}`,
        name: cleanName
      };

      setSelectedNode(renamedNode);
      setSelectedFile(renamedNode);
      setEditorError(null);
      return;
    }

    const api = window.atlas?.workspace.renamePath;

    if (!api) {
      setEditorError("Rename API is not available. Check preload.ts and rebuild Electron.");
      return;
    }

    const result = await api(node.path, cleanName);

    if (!result.ok) {
      setEditorError(result.error);
      return;
    }

    setWorkspace(result.workspace);

    const renamedNode: FileTreeNode = {
      path: result.path,
      name: result.name,
      type: result.type,
      children: result.type === "directory" ? [] : undefined
    };

    setSelectedNode(renamedNode);

    if (selectedFile) {
      if (selectedFile.path === node.path) {
        setSelectedFile(renamedNode);
      } else if (
        node.type === "directory" &&
        selectedFile.path.startsWith(`${node.path}/`)
      ) {
        const updatedFile: FileTreeNode = {
          ...selectedFile,
          path: `${result.path}${selectedFile.path.slice(node.path.length)}`
        };

        setSelectedFile(updatedFile);
      }
    }

    setAttachedFiles((files) =>
      files.map((file) => {
        if (file.path === node.path) {
          return {
            ...file,
            path: result.path,
            name: result.name,
            type: result.type
          };
        }

        if (node.type === "directory" && file.path.startsWith(`${node.path}/`)) {
          return {
            ...file,
            path: `${result.path}${file.path.slice(node.path.length)}`
          };
        }

        return file;
      })
    );

    setEditorError(null);
  }

  async function confirmNameDialog(name: string) {
    const dialog = nameDialog;
    setNameDialog(null);

    if (!dialog) return;

    if (dialog.mode === "file") {
      await createFileWithName(name);
      return;
    }

    if (dialog.mode === "folder") {
      await createFolderWithName(name);
      return;
    }

    if (dialog.mode === "rename") {
      await renameNodeWithName(dialog.node, name);
    }
  }

  async function browseModelFile() {
    const result = await window.atlas?.model.browseModel();

    if (!result) {
      setEditorError("Model API is not available. Check preload.ts and rebuild Electron.");
      return;
    }

    if (!result.ok) {
      if (!result.canceled) {
        setEditorError(result.error);
      }
      return;
    }

    setModelState((current) => ({
      ...current,
      modelPath: result.path,
      modelName: result.name,
      error: null
    }));
    setEditorError(null);
  }

  async function browseServerBinary() {
    const result = await window.atlas?.model.browseServerBinary();

    if (!result) {
      setEditorError("Model API is not available. Check preload.ts and rebuild Electron.");
      return;
    }

    if (!result.ok) {
      if (!result.canceled) {
        setEditorError(result.error);
      }
      return;
    }

    setModelState((current) => ({
      ...current,
      serverPath: result.path,
      error: null
    }));
    setEditorError(null);
  }

  async function loadSelectedModel() {
    if (modelBusy || modelState.status === "starting") {
      return;
    }

    if (!modelState.modelPath) {
      setEditorError("Select a GGUF model first.");
      setRightTab("Model");
      return;
    }

    setModelBusy(true);
    setEditorError(null);

    const result = await window.atlas?.model.start({
      modelPath: modelState.modelPath,
      port: 8080,
      ctxSize: 4096,
      gpuLayers: 999
    });

    setModelBusy(false);

    if (!result) {
      setEditorError("Model API is not available. Check preload.ts and rebuild Electron.");
      return;
    }

    setModelState(result.state);

    if (!result.ok) {
      setEditorError(result.error);
    }
  }

  async function stopLoadedModel() {
    setModelBusy(true);

    const result = await window.atlas?.model.stop();

    setModelBusy(false);

    if (!result) {
      setEditorError("Model API is not available. Check preload.ts and rebuild Electron.");
      return;
    }

    setModelState(result.state);

    if (!result.ok) {
      setEditorError(result.error);
      return;
    }

    setEditorError(null);
  }

  function renderNameDialog() {
    const dialog = nameDialog;

    if (!dialog) {
      return null;
    }

    return (
      <NameDialog
        title={dialog.title}
        defaultName={dialog.defaultName}
        actionLabel={dialog.mode === "rename" ? "Rename" : "Create"}
        onCancel={() => setNameDialog(null)}
        onConfirm={(name) => void confirmNameDialog(name)}
      />
    );
  }

  async function deleteSelectedNode() {
    if (!selectedNode) {
      setEditorError("Select a file or folder first.");
      return;
    }

    const confirmed = window.confirm(`Delete "${selectedNode.name}"?`);
    if (!confirmed) return;

    const api = window.atlas?.workspace.deletePath;

    if (!api) {
      window.alert("Delete API is not available. Check preload.ts and rebuild Electron.");
      setEditorError("Delete API is not available. Check preload.ts and rebuild Electron.");
      return;
    }

    const result = await api(selectedNode.path);

    if (!result.ok) {
      window.alert(result.error);
      setEditorError(result.error);
      return;
    }

    setWorkspace(result.workspace);

    if (
      selectedFile &&
      (selectedFile.path === selectedNode.path ||
        selectedFile.path.startsWith(`${selectedNode.path}/`))
    ) {
      setSelectedFile(null);
      setFileContent("");
      setSavedContent("");
    }

    setAttachedFiles((files) =>
      files.filter(
        (file) =>
          file.path !== selectedNode.path &&
          !file.path.startsWith(`${selectedNode.path}/`)
      )
    );

    setSelectedNode(null);
    setEditorError(null);
  }

  async function windowAction(action: AtlasWindowAction) {
    setOpenMenu(null);
    await window.atlas?.app.windowAction(action);
  }

  function editCommand(command: string) {
    setOpenMenu(null);

    window.dispatchEvent(
      new CustomEvent("atlas:edit-command", {
        detail: command
      })
    );
  }

  return (
    <div className="app-shell">
      <div className="top-row">
        <div className="brand-wrap">
          <div className="traffic">
            <button className="dot red" title="Close" onClick={() => void windowAction("close")} />
            <button className="dot yellow" title="Minimize" onClick={() => void windowAction("minimize")} />
            <button className="dot green" title="Maximize" onClick={() => void windowAction("maximize")} />
          </div>

          <div className="brand-pill">
            <div className="avatar">A</div>
            <div className="brand-text">Atlas Studio</div>
          </div>
        </div>

        <div className="workspace-pill">
          {workspace ? workspace.name : "No workspace open"}
        </div>

        <button
          className={terminalOpen ? "terminal-pill active" : "terminal-pill"}
          onClick={() => setTerminalOpen((open) => !open)}
        >
          ›_ Terminal
        </button>
      </div>

      <MenuBar
        openMenu={openMenu}
        setOpenMenu={setOpenMenu}
        openFolder={openFolder}
        closeWorkspace={closeWorkspace}
        createNewFile={() => void createNewFile()}
        createNewFolder={() => void createNewFolder()}
        editCommand={editCommand}
        windowAction={windowAction}
        showAbout={() => {
          setOpenMenu(null);
          setShowAbout(true);
        }}
        hasWorkspace={Boolean(workspace)}
      />

      <main className="layout" onClick={() => setOpenMenu(null)}>
        <ActivityBar
          active={activeActivity}
          setActive={setActiveActivity}
          onOpenProfile={() => setShowLocalProfile(true)}
          onOpenSettings={() => setShowSettings(true)}
        />

        <FilePanel
          activeView={activeActivity}
          workspace={workspace}
          selectedNode={selectedNode}
          selectedFile={selectedFile}
          onOpenFolder={openFolder}
          onNewFile={() => void createNewFile()}
          onNewFolder={() => void createNewFolder()}
          onDeleteSelected={() => void deleteSelectedNode()}
          onRefresh={() => void refreshWorkspace()}
          onSelectNode={(node) => void selectNode(node)}
          onOpenSearchMatch={(match, searchQuery) => void openSearchMatch(match, searchQuery)}
          onRenameNode={(node) => startRenameNode(node)}
          extensions={extensions}
          extensionsDirectory={extensionsDirectory}
          extensionPermissions={extensionPermissions}
          extensionsBusy={extensionsBusy}
          extensionsError={extensionsError}
          extensionsLastValidated={extensionsLastValidated}
          onRefreshExtensions={() => void refreshExtensions()}
          onCreateExampleExtension={() => void createExampleExtension()}
          onCreateExtensionSdkDocs={() => void createExtensionSdkDocs()}
          onCreateMarkdownFormatter={() => void createMarkdownFormatterExtension()}
          onOpenExtensionsFolder={() => void openExtensionsFolder()}
          onInstallExtensionFromZip={() => void installExtensionFromZip()}
          onInstallExtensionFromFolder={() => void installExtensionFromFolder()}
          onExportExtensionAsZip={(id) => void exportExtensionAsZip(id)}
          onSetExtensionEnabled={(id, enabled) => void setExtensionEnabled(id, enabled)}
          onEditExtensionManifest={(extension) => void openExtensionManifestEditor(extension)}
          onRunExtensionCommand={(commandId) => void runExtensionCommand(commandId)}
          onDeleteExtension={(id) => void deleteExtension(id)}
          extensionCommandRunningId={extensionCommandRunningId}
          extensionCommandResult={extensionCommandResult}
          setActiveActivity={setActiveActivity}
          setRightTab={setRightTab}
          openTerminal={() => setTerminalOpen(true)}
          onRunTerminalCommand={runApprovedTerminalCommand}
          modelState={modelState}
          attachedFiles={attachedFiles}
        />

        <EditorPanel
          workspace={workspace}
          selectedFile={selectedFile}
          fileContent={fileContent}
          setFileContent={setFileContent}
          isDirty={isDirty}
          editorError={editorError}
          jumpTarget={editorJumpTarget}
          onSave={() => void saveActiveFile()}
          onOpenFolder={openFolder}
          terminalOpen={terminalOpen}
          setTerminalOpen={setTerminalOpen}
          terminalCommandQueue={terminalCommandQueue}
        />

        <RightPanel
          activeTab={rightTab}
          setActiveTab={setRightTab}
          workspace={workspace}
          selectedNode={selectedNode}
          selectedFile={selectedFile}
          attachedFiles={attachedFiles}
          onAddActiveFile={addActiveFileToContext}
          onAddSelectedFile={addSelectedFileToContext}
          onAddOpenFile={addOpenFileToContext}
          onRemoveAttachedFile={removeAttachedFile}
          onClearAttachedFiles={clearAttachedFiles}
          onOpenAttachedFile={(file) => void openAttachedFile(file)}
          modelState={modelState}
          modelBusy={modelBusy}
          onBrowseModel={() => void browseModelFile()}
          onLoadModel={() => void loadSelectedModel()}
          onStopModel={() => void stopLoadedModel()}
          onRefreshWorkspace={refreshWorkspace}
          onRefreshExtensions={refreshExtensions}
          onRunTerminalCommand={runApprovedTerminalCommand}
        />
      </main>

      {showAbout && <AboutDialog close={() => setShowAbout(false)} />}
      {showLocalProfile && (
        <LocalProfileDialog
          close={() => setShowLocalProfile(false)}
          workspace={workspace}
          modelState={modelState}
          extensionsDirectory={extensionsDirectory}
          extensionsCount={extensions.length}
          attachedFilesCount={attachedFiles.length}
        />
      )}
      {showSettings && (
        <SettingsDialog
          close={() => setShowSettings(false)}
          workspace={workspace}
          modelState={modelState}
          extensionsDirectory={extensionsDirectory}
          openExtensionsFolder={() => void openExtensionsFolder()}
          copyText={(value) => window.atlas?.clipboard.writeText(value)}
        />
      )}
      {manifestEditor && (
        <ManifestEditorDialog
          editor={manifestEditor}
          saving={manifestEditorSaving}
          onChange={(content) =>
            setManifestEditor((current) =>
              current ? { ...current, content, error: null } : current
            )
          }
          onCancel={() => setManifestEditor(null)}
          onSave={(content) => void saveExtensionManifest(content)}
        />
      )}
      {renderNameDialog()}
    </div>
  );
}

function AboutDialog(props: { close: () => void }) {
  return (
    <div className="name-dialog-backdrop" onMouseDown={props.close}>
      <div
        className="name-dialog"
        onMouseDown={(event) => {
          event.stopPropagation();
        }}
      >
        <h3>About Atlas Studio</h3>

        <div className="about-dialog-body">
          <p>Atlas Studio is a local-first AI coding workspace.</p>
          <p>
            Current build includes file tree, Monaco editor, integrated terminal,
            file actions, and workspace tools.
          </p>
        </div>

        <div className="name-dialog-actions">
          <button type="button" className="primary" onClick={props.close}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}


function LocalProfileDialog(props: {
  close: () => void;
  workspace: WorkspaceInfo | null;
  modelState: ModelServerState;
  extensionsDirectory: string | null;
  extensionsCount: number;
  attachedFilesCount: number;
}) {
  const workspaceLabel = props.workspace ? props.workspace.name : "No workspace open";
  const workspacePath = props.workspace?.path ?? "None";
  const modelLabel =
    props.modelState.status === "running"
      ? props.modelState.modelName ?? "Local GGUF model"
      : "No model running";

  function copy(value: string) {
    window.atlas?.clipboard.writeText(value);
  }

  return (
    <div
      className="atlas-modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          props.close();
        }
      }}
    >
      <div
        className="atlas-settings-dialog glass"
        role="dialog"
        aria-modal="true"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="atlas-settings-head">
          <div>
            <span className="atlas-settings-kicker">Local Profile</span>
            <h2>Atlas Studio</h2>
          </div>
          <button type="button" className="atlas-settings-close" onClick={props.close}>
            ×
          </button>
        </div>

        <div className="atlas-profile-hero">
          <div className="atlas-profile-avatar">A</div>
          <div>
            <strong>Local user mode</strong>
            <p>No cloud account is required. Atlas Studio runs as a local-first workspace.</p>
          </div>
        </div>

        <div className="atlas-settings-grid">
          <div>
            <span>Workspace</span>
            <strong>{workspaceLabel}</strong>
            <small>{workspacePath}</small>
            {props.workspace && (
              <button type="button" onClick={() => copy(props.workspace!.path)}>
                Copy Workspace Path
              </button>
            )}
          </div>

          <div>
            <span>Model</span>
            <strong>{props.modelState.status}</strong>
            <small>{modelLabel}</small>
          </div>

          <div>
            <span>Context</span>
            <strong>{props.attachedFilesCount} attached file{props.attachedFilesCount === 1 ? "" : "s"}</strong>
            <small>Attached context is sent only when you choose to use it.</small>
          </div>

          <div>
            <span>Extensions</span>
            <strong>{props.extensionsCount} installed</strong>
            <small>{props.extensionsDirectory ?? "Extensions folder not loaded yet"}</small>
            {props.extensionsDirectory && (
              <button type="button" onClick={() => copy(props.extensionsDirectory!)}>
                Copy Extensions Path
              </button>
            )}
          </div>
        </div>

        <div className="atlas-settings-note">
          Atlas Studio keeps file edits, terminal commands, and extension actions user-approved.
        </div>
      </div>
    </div>
  );
}

function SettingsDialog(props: {
  close: () => void;
  workspace: WorkspaceInfo | null;
  modelState: ModelServerState;
  extensionsDirectory: string | null;
  openExtensionsFolder: () => void;
  copyText: (value: string) => void;
}) {
  const endpoint = `${props.modelState.endpoint}/v1/chat/completions`;

  return (
    <div
      className="atlas-modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          props.close();
        }
      }}
    >
      <div
        className="atlas-settings-dialog glass"
        role="dialog"
        aria-modal="true"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="atlas-settings-head">
          <div>
            <span className="atlas-settings-kicker">Settings</span>
            <h2>Atlas Studio Settings</h2>
          </div>
          <button type="button" className="atlas-settings-close" onClick={props.close}>
            ×
          </button>
        </div>

        <div className="atlas-settings-section">
          <h3>Appearance</h3>
          <p>Theme controls are planned. Current V1 uses the Atlas dark interface.</p>
        </div>

        <div className="atlas-settings-section">
          <h3>Model Endpoint</h3>
          <div className="atlas-setting-row">
            <span>{endpoint}</span>
            <button type="button" onClick={() => props.copyText(endpoint)}>
              Copy
            </button>
          </div>
          <small>Status: {props.modelState.status}</small>
        </div>

        <div className="atlas-settings-section">
          <h3>Workspace</h3>
          <div className="atlas-setting-row">
            <span>{props.workspace?.path ?? "No workspace open"}</span>
            {props.workspace && (
              <button type="button" onClick={() => props.copyText(props.workspace!.path)}>
                Copy
              </button>
            )}
          </div>
        </div>

        <div className="atlas-settings-section">
          <h3>Extensions</h3>
          <div className="atlas-setting-row">
            <span>{props.extensionsDirectory ?? "Extensions folder not loaded yet"}</span>
            {props.extensionsDirectory && (
              <button type="button" onClick={() => props.copyText(props.extensionsDirectory!)}>
                Copy
              </button>
            )}
          </div>

          <div className="atlas-settings-actions">
            <button type="button" onClick={props.openExtensionsFolder}>
              Open Extensions Folder
            </button>
          </div>
        </div>

        <div className="atlas-settings-section">
          <h3>V1 Safety</h3>
          <p>
            Atlas Studio requires approval before AI actions write files, create folders,
            run terminal commands, or create extensions.
          </p>
        </div>
      </div>
    </div>
  );
}

function MenuBar(props: {
  openMenu: MenuName | null;
  setOpenMenu: (menu: MenuName | null) => void;
  openFolder: () => void;
  closeWorkspace: () => void;
  createNewFile: () => void;
  createNewFolder: () => void;
  editCommand: (command: string) => void;
  windowAction: (action: AtlasWindowAction) => Promise<void>;
  showAbout: () => void;
  hasWorkspace: boolean;
}) {
  function toggle(menu: MenuName) {
    props.setOpenMenu(props.openMenu === menu ? null : menu);
  }

  return (
    <div className="menu-row app-menu-row">
      <div className="menu-item">
        <button className="menu-button" onClick={() => toggle("File")}>File</button>
        {props.openMenu === "File" && (
          <div className="menu-dropdown">
            <button onClick={props.openFolder}>Open Folder...</button>
            <button onClick={props.createNewFile}>New File</button>
            <button onClick={props.createNewFolder}>New Folder</button>
            <div className="menu-separator" />
            <button onClick={props.closeWorkspace} disabled={!props.hasWorkspace}>Close Workspace</button>
          </div>
        )}
      </div>

      <div className="menu-item">
        <button className="menu-button" onClick={() => toggle("Edit")}>Edit</button>
        {props.openMenu === "Edit" && (
          <div className="menu-dropdown">
            <button onClick={() => props.editCommand("undo")}>Undo</button>
            <button onClick={() => props.editCommand("redo")}>Redo</button>
            <div className="menu-separator" />
            <button onClick={() => props.editCommand("cut")}>Cut</button>
            <button onClick={() => props.editCommand("copy")}>Copy</button>
            <button onClick={() => props.editCommand("paste")}>Paste</button>
          </div>
        )}
      </div>

      <div className="menu-item">
        <button className="menu-button" onClick={() => toggle("Window")}>Window</button>
        {props.openMenu === "Window" && (
          <div className="menu-dropdown">
            <button onClick={() => void props.windowAction("reload")}>Reload UI</button>
            <button onClick={() => void props.windowAction("toggle-devtools")}>Toggle DevTools</button>
            <div className="menu-separator" />
            <button onClick={() => void props.windowAction("minimize")}>Minimize</button>
            <button onClick={() => void props.windowAction("maximize")}>Maximize</button>
          </div>
        )}
      </div>

      <div className="menu-item">
        <button className="menu-button" onClick={() => toggle("Help")}>Help</button>
        {props.openMenu === "Help" && (
          <div className="menu-dropdown">
            <button onClick={props.showAbout}>About Atlas Studio</button>
          </div>
        )}
      </div>

      <span className="ready">READY</span>
    </div>
  );
}

function ActivityBar(props: {
  active: ActivityView;
  setActive: (view: ActivityView) => void;
  onOpenProfile: () => void;
  onOpenSettings: () => void;
}) {
  const items: { view: ActivityView; icon: ActivityIconName; label: string }[] = [
    { view: "files", icon: "files", label: "Files" },
    { view: "search", icon: "search", label: "Search" },
    { view: "source", icon: "source", label: "Source Control" },
    { view: "run", icon: "run", label: "Run" },
    { view: "ai", icon: "ai", label: "Atlas AI" },
    { view: "extensions", icon: "extensions", label: "Extensions" }
  ];

  return (
    <aside className="activity-bar">
      {items.map((item) => (
        <button
          key={item.view}
          className={props.active === item.view ? "activity-btn active" : "activity-btn"}
          title={item.label}
          onClick={() => props.setActive(item.view)}
        >
          <ActivityIcon name={item.icon} />
        </button>
      ))}

      <div className="activity-bottom">
        <button
          className="activity-btn small"
          title="Local Profile"
          aria-label="Local Profile"
          onClick={props.onOpenProfile}
        >
          <ActivityIcon name="account" />
        </button>
        <button
          className="activity-btn small"
          title="Settings"
          aria-label="Settings"
          onClick={props.onOpenSettings}
        >
          <ActivityIcon name="settings" />
        </button>
      </div>
    </aside>
  );
}

function ActivityIcon(props: { name: ActivityIconName }) {
  const common = {
    className: "activity-svg",
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const
  };

  if (props.name === "files") {
    return (
      <svg {...common}>
        <path d="M3.5 6.75C3.5 5.78 4.28 5 5.25 5h4.1l1.65 1.8h7.75c.97 0 1.75.78 1.75 1.75v8.2c0 .97-.78 1.75-1.75 1.75H5.25c-.97 0-1.75-.78-1.75-1.75v-10Z" />
        <path d="M3.75 9.25h16.5" />
      </svg>
    );
  }

  if (props.name === "search") {
    return (
      <svg {...common}>
        <circle cx="10.8" cy="10.8" r="5.9" />
        <path d="m15.3 15.3 4.2 4.2" />
      </svg>
    );
  }

  if (props.name === "source") {
    return (
      <svg {...common}>
        <circle cx="7" cy="6" r="2.2" />
        <circle cx="17" cy="18" r="2.2" />
        <circle cx="7" cy="18" r="2.2" />
        <path d="M7 8.3v7.4" />
        <path d="M8.8 7.1c4.2.7 6.9 3.5 7.7 8.7" />
      </svg>
    );
  }

  if (props.name === "run") {
    return (
      <svg {...common}>
        <path d="M8 5.5v13l10.5-6.5L8 5.5Z" />
      </svg>
    );
  }

  if (props.name === "ai") {
    return (
      <svg {...common}>
        <path d="M12 3.5 13.9 9l5.6 1.9-5.6 1.9L12 18.5l-1.9-5.7-5.6-1.9L10.1 9 12 3.5Z" />
        <path d="M18.5 3.5v3" />
        <path d="M20 5h-3" />
      </svg>
    );
  }

  if (props.name === "extensions") {
    return (
      <svg {...common}>
        <path d="M7 4.5h4.2l1.4 2.2H17c.9 0 1.6.7 1.6 1.6v2.4" />
        <path d="M5.4 8.5h13.2c.8 0 1.4.6 1.4 1.4v7.2c0 .8-.6 1.4-1.4 1.4H5.4c-.8 0-1.4-.6-1.4-1.4V9.9c0-.8.6-1.4 1.4-1.4Z" />
        <path d="M9 13.5h6" />
        <path d="M12 10.5v6" />
      </svg>
    );
  }

  if (props.name === "account") {
    return (
      <svg {...common}>
        <circle cx="12" cy="8" r="3.2" />
        <path d="M5.5 19c.9-3.6 3.1-5.4 6.5-5.4s5.6 1.8 6.5 5.4" />
      </svg>
    );
  }

  return (
    <svg {...common}>
      <circle cx="12" cy="12" r="3.1" />
      <path d="M12 2.9v2.2" />
      <path d="M12 18.9v2.2" />
      <path d="M2.9 12h2.2" />
      <path d="M18.9 12h2.2" />
      <path d="M4.2 4.2 5.8 5.8" />
      <path d="M18.2 18.2l1.6 1.6" />
      <path d="M4.2 19.8l1.6-1.6" />
      <path d="M18.2 5.8l1.6-1.6" />
    </svg>
  );
}

function FilePanel(props: {
  activeView: ActivityView;
  workspace: WorkspaceInfo | null;
  selectedNode: FileTreeNode | null;
  selectedFile: FileTreeNode | null;
  onOpenFolder: () => void;
  onNewFile: () => void;
  onNewFolder: () => void;
  onDeleteSelected: () => void;
  onRefresh: () => void;
  onSelectNode: (node: FileTreeNode) => void;
  onOpenSearchMatch: (match: WorkspaceSearchMatch, searchQuery: string) => void;
  onRenameNode: (node: FileTreeNode) => void;
  extensions: AtlasExtensionInfo[];
  extensionsDirectory: string | null;
  extensionPermissions: AtlasExtensionPermission[];
  extensionsBusy: boolean;
  extensionsError: string | null;
  extensionsLastValidated: string | null;
  onRefreshExtensions: () => void;
  onCreateExampleExtension: () => void;
  onCreateExtensionSdkDocs: () => void;
  onCreateMarkdownFormatter: () => void;
  onOpenExtensionsFolder: () => void;
  onInstallExtensionFromZip: () => void;
  onInstallExtensionFromFolder: () => void;
  onExportExtensionAsZip: (id: string) => void;
  onSetExtensionEnabled: (id: string, enabled: boolean) => void;
  onEditExtensionManifest: (extension: AtlasExtensionInfo) => void;
  onRunExtensionCommand: (commandId: string) => void;
  onDeleteExtension: (id: string) => void;
  extensionCommandRunningId: string | null;
  extensionCommandResult: ExtensionCommandRunState;
  setActiveActivity: (view: ActivityView) => void;
  setRightTab: (tab: RightTab) => void;
  openTerminal: () => void;
  onRunTerminalCommand: (command: string) => void;
  modelState: ModelServerState;
  attachedFiles: FileTreeNode[];
}) {
  const [treeMenu, setTreeMenu] = useState<{
    x: number;
    y: number;
    node: FileTreeNode;
  } | null>(null);

  if (props.activeView === "search") {
    return (
      <SearchPanel
        workspace={props.workspace}
        selectedFile={props.selectedFile}
        onOpenFolder={props.onOpenFolder}
        onSelectNode={props.onSelectNode}
        onOpenSearchMatch={props.onOpenSearchMatch}
      />
    );
  }

  if (props.activeView === "source") {
    return (
      <SourceControlPanel
        workspace={props.workspace}
        onOpenFolder={props.onOpenFolder}
        openTerminal={props.openTerminal}
        onRunTerminalCommand={props.onRunTerminalCommand}
      />
    );
  }

  if (props.activeView === "run") {
    return (
      <RunPanel
        workspace={props.workspace}
        openTerminal={props.openTerminal}
        onRunTerminalCommand={props.onRunTerminalCommand}
      />
    );
  }

  if (props.activeView === "ai") {
    return (
      <AtlasAiPanel
        workspace={props.workspace}
        modelState={props.modelState}
        attachedFiles={props.attachedFiles}
        setRightTab={props.setRightTab}
        openTerminal={props.openTerminal}
      />
    );
  }

  if (props.activeView === "extensions") {
    return (
      <ExtensionsPanel
        extensions={props.extensions}
        directory={props.extensionsDirectory}
        allowedPermissions={props.extensionPermissions}
        busy={props.extensionsBusy}
        error={props.extensionsError}
        lastValidated={props.extensionsLastValidated}
        onRefresh={props.onRefreshExtensions}
        onCreateExample={props.onCreateExampleExtension}
        onCreateSdkDocs={props.onCreateExtensionSdkDocs}
        onCreateMarkdownFormatter={props.onCreateMarkdownFormatter}
        onOpenFolder={props.onOpenExtensionsFolder}
        onInstallFromZip={props.onInstallExtensionFromZip}
        onInstallFromFolder={props.onInstallExtensionFromFolder}
        onExportAsZip={props.onExportExtensionAsZip}
        onSetEnabled={props.onSetExtensionEnabled}
        onEditManifest={props.onEditExtensionManifest}
        onRunCommand={props.onRunExtensionCommand}
        onDeleteExtension={props.onDeleteExtension}
        commandRunningId={props.extensionCommandRunningId}
        commandResult={props.extensionCommandResult}
      />
    );
  }

  const workspace = props.workspace;

  function closeTreeMenu() {
    setTreeMenu(null);
  }

  function selectWorkspaceRoot() {
    if (!workspace) return;

    props.onSelectNode({
      path: workspace.path,
      name: workspace.name,
      type: "directory",
      children: workspace.children
    });
  }

  function openTreeMenu(event: React.MouseEvent, node: FileTreeNode) {
    event.preventDefault();
    event.stopPropagation();

    props.onSelectNode(node);

    setTreeMenu({
      x: event.clientX,
      y: event.clientY,
      node
    });
  }

  function copyPath(node: FileTreeNode) {
    window.atlas?.clipboard.writeText(node.path);
    closeTreeMenu();
  }

  function newFileFromMenu(node: FileTreeNode) {
    props.onSelectNode(node);
    closeTreeMenu();
    window.setTimeout(() => props.onNewFile(), 0);
  }

  function newFolderFromMenu(node: FileTreeNode) {
    props.onSelectNode(node);
    closeTreeMenu();
    window.setTimeout(() => props.onNewFolder(), 0);
  }

  function renameFromMenu(node: FileTreeNode) {
    props.onSelectNode(node);
    closeTreeMenu();
    window.setTimeout(() => props.onRenameNode(node), 0);
  }

  function deleteFromMenu(node: FileTreeNode) {
    props.onSelectNode(node);
    closeTreeMenu();
    window.setTimeout(() => props.onDeleteSelected(), 0);
  }

  return (
    <aside
      className="file-panel glass"
      onMouseDown={() => {
        if (treeMenu) closeTreeMenu();
      }}
    >
      <div className="panel-title-row">
        <div className="panel-title">Files</div>

        <div className="panel-actions file-action-icons">
          <button
            type="button"
            className="file-action-button"
            title={workspace ? "New File in selected folder" : "New Untitled File"}
            aria-label="New File"
            onClick={props.onNewFile}
          >
            <span className="file-action-symbol">＋</span>
            <span className="file-action-tooltip">New File</span>
          </button>

          <button
            type="button"
            className="file-action-button"
            title={
              workspace
                ? "New Folder in selected folder"
                : "Open a workspace before creating folders"
            }
            aria-label="New Folder"
            onClick={props.onNewFolder}
            disabled={!workspace}
          >
            <span className="file-action-symbol">▣</span>
            <span className="file-action-tooltip">New Folder</span>
          </button>

          <button
            type="button"
            className="file-action-button"
            title={workspace ? "Refresh File Tree" : "Open a workspace before refreshing"}
            aria-label="Refresh File Tree"
            onClick={props.onRefresh}
            disabled={!workspace}
          >
            <span className="file-action-symbol refresh-symbol">↻</span>
            <span className="file-action-tooltip">Refresh</span>
          </button>
        </div>
      </div>

      {!workspace && (
        <div className="no-folder-card">
          <div className="folder-icon">▣</div>
          <div>No folder open</div>
          <strong>New File works without a workspace</strong>
        </div>
      )}

      {workspace && (
        <div className="workspace-tree-area">
          <div
            className={
              props.selectedNode?.path === workspace.path
                ? "workspace-card selected"
                : "workspace-card"
            }
            role="button"
            tabIndex={0}
            title="Select workspace root"
            onClick={selectWorkspaceRoot}
            onContextMenu={(event) =>
              openTreeMenu(event, {
                path: workspace.path,
                name: workspace.name,
                type: "directory",
                children: workspace.children
              })
            }
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                selectWorkspaceRoot();
              }
            }}
          >
            <div className="folder-icon small-folder">▣</div>
            <div>
              <strong>{workspace.name}</strong>
              <small>{workspace.path}</small>
            </div>
          </div>

          <div className="tree-wrap">
            <FileTree
              nodes={workspace.children}
              selectedNode={props.selectedNode}
              selectedFile={props.selectedFile}
              onSelectNode={props.onSelectNode}
              onOpenContextMenu={openTreeMenu}
            />
          </div>
        </div>
      )}

      <div className="file-panel-bottom">
        <button type="button" onClick={props.onOpenFolder}>Open Folder...</button>
        <button type="button" onClick={props.onNewFile}>New File</button>
        <button type="button" onClick={props.onNewFolder} disabled={!workspace}>
          New Folder
        </button>
        <button
          type="button"
          className="danger"
          onClick={props.onDeleteSelected}
          disabled={!props.selectedNode}
        >
          Delete Selected
        </button>
      </div>

      {treeMenu && (
        <div
          className="tree-context-menu"
          style={{
            left: treeMenu.x,
            top: treeMenu.y
          }}
          onMouseDown={(event) => {
            event.preventDefault();
            event.stopPropagation();
          }}
        >
          <div className="tree-context-title">
            {treeMenu.node.type === "directory" ? "Folder" : "File"} · {treeMenu.node.name}
          </div>

          <button
            type="button"
            onClick={() => newFileFromMenu(treeMenu.node)}
            disabled={treeMenu.node.type !== "directory"}
          >
            New File
          </button>

          <button
            type="button"
            onClick={() => newFolderFromMenu(treeMenu.node)}
            disabled={treeMenu.node.type !== "directory"}
          >
            New Folder
          </button>

          <button type="button" onClick={() => renameFromMenu(treeMenu.node)}>
            Rename
          </button>

          <div className="menu-separator" />

          <button type="button" onClick={() => copyPath(treeMenu.node)}>Copy Path</button>

          <div className="menu-separator" />

          <button type="button" className="danger" onClick={() => deleteFromMenu(treeMenu.node)}>
            Delete
          </button>
        </div>
      )}
    </aside>
  );
}


function SourceControlPanel(props: {
  workspace: WorkspaceInfo | null;
  onOpenFolder: () => void;
  openTerminal: () => void;
  onRunTerminalCommand: (command: string) => void;
}) {
  const workspaceName = props.workspace?.name ?? "No workspace";

  function run(command: string) {
    props.onRunTerminalCommand(command);
  }

  return (
    <aside className="file-panel glass sidebar-standard-panel">
      <div className="panel-title-row sidebar-standard-header">
        <div>
          <div className="panel-title">Source Control</div>
          <p>Git tools are staged for V1 polish.</p>
        </div>
      </div>

      <div className="sidebar-standard-card">
        <div className="sidebar-card-icon">⑂</div>
        <strong>{workspaceName}</strong>
        <p>
          Source Control is ready as a guided Git panel. Full inline Git changes
          view can come later without blocking V1.
        </p>
      </div>

      {!props.workspace && (
        <div className="sidebar-standard-warning">
          <strong>No workspace open</strong>
          <p>Open a folder before running project Git commands.</p>
          <button type="button" onClick={props.onOpenFolder}>Open Folder...</button>
        </div>
      )}

      <div className="sidebar-standard-section">
        <h3>Git quick actions</h3>
        <button type="button" onClick={() => run("git status")} disabled={!props.workspace}>
          Run git status
        </button>
        <button type="button" onClick={() => run("git init")} disabled={!props.workspace}>
          Run git init
        </button>
        <button type="button" onClick={() => run("git branch --show-current")} disabled={!props.workspace}>
          Show current branch
        </button>
        <button type="button" onClick={() => run("git log --oneline -5")} disabled={!props.workspace}>
          Show recent commits
        </button>
      </div>

      <div className="sidebar-standard-section muted-section">
        <h3>Coming next</h3>
        <p>Changed files, staged files, commit UI, branch switching, and diff preview.</p>
      </div>

      <div className="file-panel-bottom sidebar-bottom-actions">
        <button type="button" onClick={props.openTerminal}>Open Terminal</button>
        <button type="button" onClick={() => run("git status")} disabled={!props.workspace}>
          Terminal: git status
        </button>
      </div>
    </aside>
  );
}

function RunPanel(props: {
  workspace: WorkspaceInfo | null;
  openTerminal: () => void;
  onRunTerminalCommand: (command: string) => void;
}) {
  function run(command: string) {
    props.onRunTerminalCommand(command);
  }

  return (
    <aside className="file-panel glass sidebar-standard-panel">
      <div className="panel-title-row sidebar-standard-header">
        <div>
          <div className="panel-title">Run</div>
          <p>Project run shortcuts through the integrated terminal.</p>
        </div>
      </div>

      <div className="sidebar-standard-card">
        <div className="sidebar-card-icon">▶</div>
        <strong>{props.workspace ? props.workspace.name : "No workspace open"}</strong>
        <p>
          Use quick commands for common project tasks. Commands run only after you
          click them, and they appear in the terminal.
        </p>
      </div>

      <div className="sidebar-standard-section">
        <h3>Terminal</h3>
        <button type="button" onClick={props.openTerminal}>Open Terminal</button>
        <button type="button" onClick={() => run("pwd")}>Run pwd</button>
        <button type="button" onClick={() => run("ls")}>Run ls</button>
      </div>

      <div className="sidebar-standard-section">
        <h3>Package workflows</h3>
        <button type="button" onClick={() => run("pnpm install")} disabled={!props.workspace}>
          pnpm install
        </button>
        <button type="button" onClick={() => run("pnpm dev")} disabled={!props.workspace}>
          pnpm dev
        </button>
        <button type="button" onClick={() => run("pnpm build")} disabled={!props.workspace}>
          pnpm build
        </button>
        <button type="button" onClick={() => run("npm run dev")} disabled={!props.workspace}>
          npm run dev
        </button>
      </div>

      <div className="sidebar-standard-section muted-section">
        <h3>Coming next</h3>
        <p>Automatic package.json script detection and reusable run configurations.</p>
      </div>
    </aside>
  );
}

function AtlasAiPanel(props: {
  workspace: WorkspaceInfo | null;
  modelState: ModelServerState;
  attachedFiles: FileTreeNode[];
  setRightTab: (tab: RightTab) => void;
  openTerminal: () => void;
}) {
  const modelLabel =
    props.modelState.modelName ??
    (props.modelState.status === "running" ? "Local model running" : "No model loaded");

  return (
    <aside className="file-panel glass sidebar-standard-panel">
      <div className="panel-title-row sidebar-standard-header">
        <div>
          <div className="panel-title">Atlas AI</div>
          <p>Quick access to Model, Context, and Chat.</p>
        </div>
      </div>

      <div className="sidebar-standard-card ai-status-card">
        <div className="sidebar-card-icon">✦</div>
        <strong>{modelLabel}</strong>
        <p>
          Status: <span className={`sidebar-status ${props.modelState.status}`}>{props.modelState.status}</span>
        </p>
        <small>{props.modelState.endpoint}</small>
      </div>

      <div className="sidebar-standard-grid two-col">
        <div>
          <span>Workspace</span>
          <strong>{props.workspace ? props.workspace.name : "Closed"}</strong>
        </div>
        <div>
          <span>Context</span>
          <strong>{props.attachedFiles.length}</strong>
        </div>
      </div>

      <div className="sidebar-standard-section">
        <h3>AI panels</h3>
        <button type="button" onClick={() => props.setRightTab("Model")}>Open Model</button>
        <button type="button" onClick={() => props.setRightTab("Context")}>Open Context</button>
        <button type="button" onClick={() => props.setRightTab("Chat")}>Open Chat</button>
      </div>

      <div className="sidebar-standard-section muted-section">
        <h3>Current V1 flow</h3>
        <p>
          Load a GGUF model, attach files as context, chat with the local model,
          then approve any proposed file or terminal actions.
        </p>
      </div>

      <div className="file-panel-bottom sidebar-bottom-actions">
        <button type="button" onClick={props.openTerminal}>Open Terminal</button>
      </div>
    </aside>
  );
}


function collectExtensionCommands(extensions: AtlasExtensionInfo[]): ExtensionCommandRegistryItem[] {
  return extensions.flatMap((extension) => {
    const commands = extension.manifest.contributes?.commands ?? [];

    return commands.map((command) => ({
      extensionId: extension.id,
      extensionName: extension.manifest.name,
      extensionPath: extension.path,
      enabled: extension.enabled,
      valid: extension.validation.valid,
      id: command.id,
      title: command.title
    }));
  });
}

function ExtensionsPanel(props: {
  extensions: AtlasExtensionInfo[];
  directory: string | null;
  allowedPermissions: AtlasExtensionPermission[];
  busy: boolean;
  error: string | null;
  lastValidated: string | null;
  onRefresh: () => void;
  onCreateExample: () => void;
  onCreateSdkDocs: () => void;
  onCreateMarkdownFormatter: () => void;
  onOpenFolder: () => void;
  onInstallFromZip: () => void;
  onInstallFromFolder: () => void;
  onExportAsZip: (id: string) => void;
  onSetEnabled: (id: string, enabled: boolean) => void;
  onEditManifest: (extension: AtlasExtensionInfo) => void;
  onRunCommand: (commandId: string) => void;
  onDeleteExtension: (id: string) => void;
  commandRunningId: string | null;
  commandResult: ExtensionCommandRunState;
}) {
  const [selectedCommandId, setSelectedCommandId] = useState<string | null>(null);

  const enabledCount = props.extensions.filter((extension) => extension.enabled).length;
  const validCount = props.extensions.filter((extension) => extension.validation.valid).length;
  const warningCount = props.extensions.reduce(
    (total, extension) => total + extension.validation.warnings.length,
    0
  );
  const errorCount = props.extensions.reduce(
    (total, extension) => total + extension.validation.errors.length,
    0
  );
  const commands = collectExtensionCommands(props.extensions);
  const runnableCommands = commands.filter((command) => command.enabled && command.valid);
  const selectedCommand =
    commands.find((command) => command.id === selectedCommandId) ?? commands[0] ?? null;

  const permissionApiSurface = [
    { permission: "ui:commands", unlocks: "Run contributed commands and show UI messages." },
    { permission: "workspace:read", unlocks: "Read current workspace metadata and files through the controlled API." },
    { permission: "workspace:write", unlocks: "Write files inside the current workspace only." },
    { permission: "terminal:run", unlocks: "Propose terminal commands for user approval. Commands are not run silently." },
    { permission: "model:read", unlocks: "Read local model server status." },
    { permission: "chat:context", unlocks: "Request chat context summary. Full context API comes later." },
    { permission: "chat:read", unlocks: "Legacy alias for chat context access." }
  ];

  function copyCommand(command: ExtensionCommandRegistryItem) {
    window.atlas?.clipboard.writeText(command.id);
    setSelectedCommandId(command.id);
  }

  function copyCommandJson(command: ExtensionCommandRegistryItem) {
    window.atlas?.clipboard.writeText(
      JSON.stringify(
        {
          id: command.id,
          title: command.title,
          extensionId: command.extensionId,
          extensionName: command.extensionName,
          enabled: command.enabled,
          valid: command.valid
        },
        null,
        2
      )
    );
    setSelectedCommandId(command.id);
  }

  return (
    <aside className="file-panel glass extensions-panel">
      <div className="panel-title-row">
        <div className="panel-title">Extensions</div>
        <div className="panel-actions extensions-refresh-actions">
          <button
            type="button"
            className="extensions-refresh-button"
            title="Refresh and validate extensions"
            aria-label="Refresh and validate extensions"
            onClick={props.onRefresh}
            disabled={props.busy}
          >
            ↻ {props.busy ? "Validating" : "Refresh / Validate"}
          </button>
        </div>
      </div>

      <div className="extensions-summary-card">
        <strong>Atlas Studio Extension System</strong>
        <p>
          Local extensions live in your Atlas Studio extensions folder. Stage 15A
          adds ZIP install/export and folder install so extensions are easier to share and install.
        </p>
        <small>{props.directory ?? "Extensions directory not loaded yet."}</small>
        <small>{props.lastValidated ? `Last validated: ${props.lastValidated}` : "Not validated yet."}</small>
      </div>

      {props.error && <div className="tree-error">{props.error}</div>}

      <div className="extensions-toolbar">
        <button type="button" onClick={props.onCreateExample} disabled={props.busy}>
          Create Example Extension
        </button>
        <button type="button" onClick={props.onCreateSdkDocs} disabled={props.busy}>
          Create SDK Docs
        </button>
        <button type="button" onClick={props.onCreateMarkdownFormatter} disabled={props.busy}>
          Create Markdown Formatter
        </button>
        <button type="button" onClick={props.onInstallFromZip} disabled={props.busy}>
          Install Extension from ZIP
        </button>
        <button type="button" onClick={props.onInstallFromFolder} disabled={props.busy}>
          Install Extension from Folder
        </button>
        <button type="button" onClick={props.onOpenFolder} disabled={props.busy}>
          Open Extensions Folder
        </button>
        <button
          type="button"
          onClick={() => {
            if (props.directory) {
              window.atlas?.clipboard.writeText(props.directory);
            }
          }}
          disabled={!props.directory}
        >
          Copy Extensions Folder Path
        </button>
      </div>

      <div className="extensions-stats-grid extensions-validation-stats">
        <div>
          <span>Installed</span>
          <strong>{props.extensions.length}</strong>
        </div>
        <div>
          <span>Enabled</span>
          <strong>{enabledCount}</strong>
        </div>
        <div>
          <span>Valid</span>
          <strong>{validCount}</strong>
        </div>
        <div>
          <span>Commands</span>
          <strong>{commands.length}</strong>
        </div>
      </div>

      <details className="extensions-schema-card extension-sdk-docs-card" open>
        <summary>
          <span>▸</span>
          Extension SDK docs
        </summary>

        <div className="extension-sdk-docs-grid">
          <div>
            <strong>README.md</strong>
            <small>Extension folder overview and manifest starter.</small>
          </div>
          <div>
            <strong>SDK.md</strong>
            <small>Command handler pattern and context object.</small>
          </div>
          <div>
            <strong>API_REFERENCE.md</strong>
            <small>Controlled API methods and required permissions.</small>
          </div>
          <div>
            <strong>examples/</strong>
            <small>Working local example extension using the API.</small>
          </div>
          <div>
            <strong>atlas-markdown-formatter/</strong>
            <small>Real command extension that formats the active Markdown file.</small>
          </div>
        </div>

        <p className="extension-sdk-note">
          Click Create SDK Docs to generate local developer documentation inside the extensions folder.
        </p>
      </details>

      <details className="extensions-schema-card extension-command-registry" open>
        <summary>
          <span>▸</span>
          Command Registry
        </summary>

        <div className="extension-command-summary-grid">
          <div>
            <span>Registered</span>
            <strong>{commands.length}</strong>
          </div>
          <div>
            <span>Runnable</span>
            <strong>{runnableCommands.length}</strong>
          </div>
          <div>
            <span>Blocked</span>
            <strong>{commands.length - runnableCommands.length}</strong>
          </div>
        </div>

        {commands.length === 0 ? (
          <div className="extensions-empty-card compact">
            <strong>No commands registered</strong>
            <p>
              Add contributes.commands to an extension manifest. Commands will be
              executable after the Stage 14E runner is added.
            </p>
          </div>
        ) : (
          <div className="extension-command-list">
            {commands.map((command) => {
              const selected = selectedCommand?.id === command.id;
              const blockedReason = !command.valid
                ? "Fix manifest errors before this command can run."
                : !command.enabled
                  ? "Enable the extension before this command can run."
                  : "Ready to run.";
              const runnable = command.enabled && command.valid;
              const running = props.commandRunningId === command.id;

              return (
                <div
                  key={`${command.extensionId}:${command.id}`}
                  className={
                    selected
                      ? "extension-command-card selected"
                      : "extension-command-card"
                  }
                >
                  <button
                    type="button"
                    className="extension-command-main"
                    onClick={() => setSelectedCommandId(command.id)}
                    title={command.id}
                  >
                    <strong>{command.title}</strong>
                    <small>{command.id}</small>
                    <small>{command.extensionName}</small>
                  </button>

                  <div className="extension-command-badges">
                    <span className={command.enabled ? "command-ready" : "command-blocked"}>
                      {command.enabled ? "Enabled" : "Disabled"}
                    </span>
                    <span className={command.valid ? "command-ready" : "command-blocked"}>
                      {command.valid ? "Valid" : "Invalid"}
                    </span>
                  </div>

                  <p>{blockedReason}</p>

                  <div className="extension-command-actions">
                    <button type="button" onClick={() => copyCommand(command)}>
                      Copy Command ID
                    </button>
                    <button type="button" onClick={() => copyCommandJson(command)}>
                      Copy Command JSON
                    </button>
                    <button
                      type="button"
                      disabled={!runnable || running}
                      title={runnable ? "Run extension command" : blockedReason}
                      onClick={() => props.onRunCommand(command.id)}
                    >
                      {running ? "Running..." : "Run"}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {selectedCommand && (
          <div className="extension-command-detail">
            <strong>Selected Command</strong>
            <code>{selectedCommand.id}</code>
            <small>{selectedCommand.title}</small>
            <small>{selectedCommand.extensionPath}</small>
          </div>
        )}

        {props.commandResult && (
          <div className="extension-command-output">
            <div className="extension-command-output-head">
              <strong>Command Output</strong>
              <button
                type="button"
                onClick={() => window.atlas?.clipboard.writeText(props.commandResult?.output ?? "")}
              >
                Copy Output
              </button>
            </div>
            <small>
              {props.commandResult.title} · {props.commandResult.ranAt}
            </small>
            <pre>{props.commandResult.output}</pre>
          </div>
        )}
      </details>

      <details className="extensions-schema-card" open>
        <summary>
          <span>▸</span>
          Manifest permissions
        </summary>
        <div className="extensions-schema-permissions">
          {props.allowedPermissions.length === 0 ? (
            <span>No permissions loaded yet</span>
          ) : (
            props.allowedPermissions.map((permission) => (
              <code key={permission}>{permission}</code>
            ))
          )}
        </div>
      </details>

      <details className="extensions-schema-card extension-api-surface-card" open>
        <summary>
          <span>▸</span>
          Permission API surface
        </summary>
        <div className="extension-api-surface-list">
          {permissionApiSurface.map((item) => (
            <div key={item.permission} className="extension-api-surface-row">
              <code>{item.permission}</code>
              <small>{item.unlocks}</small>
            </div>
          ))}
        </div>
        <p className="extension-api-note">
          Stage 14F exposes a controlled API to extension command handlers.
          Extensions only receive APIs for permissions they declare. Terminal
          commands are proposals only and still need user approval.
        </p>
      </details>

      {props.extensions.length === 0 ? (
        <div className="extensions-empty-card">
          <strong>No extensions installed</strong>
          <p>Create the example extension to start the Atlas Studio ecosystem foundation.</p>
        </div>
      ) : (
        <div className="extensions-list">
          {props.extensions.map((extension) => {
            const permissions = extension.manifest.permissions ?? [];
            const extensionCommands = extension.manifest.contributes?.commands ?? [];
            const commandCount = extensionCommands.length;
            const valid = extension.validation.valid;

            return (
              <div
                key={extension.id}
                className={
                  valid
                    ? extension.enabled
                      ? "extension-card enabled valid"
                      : "extension-card disabled valid"
                    : "extension-card disabled invalid"
                }
              >
                <div className="extension-card-head">
                  <div>
                    <strong>{extension.manifest.name}</strong>
                    <small>{extension.id}</small>
                  </div>
                  <span>{extension.enabled ? "Enabled" : valid ? "Disabled" : "Invalid"}</span>
                </div>

                <p>{extension.manifest.description || "No description provided."}</p>

                <div className="extension-validation-line">
                  {valid ? (
                    <span className="extension-valid-badge">✓ Manifest valid</span>
                  ) : (
                    <span className="extension-invalid-badge">Manifest has errors</span>
                  )}
                  {extension.validation.warnings.length > 0 && (
                    <span className="extension-warning-badge">
                      {extension.validation.warnings.length} warning
                      {extension.validation.warnings.length === 1 ? "" : "s"}
                    </span>
                  )}
                </div>

                <div className="extension-meta-grid">
                  <div>
                    <span>Version</span>
                    <strong>{extension.manifest.version}</strong>
                  </div>
                  <div>
                    <span>Main</span>
                    <strong>{extension.manifest.main || "Not set"}</strong>
                  </div>
                  <div>
                    <span>Commands</span>
                    <strong>{commandCount}</strong>
                  </div>
                  <div>
                    <span>Author</span>
                    <strong>{extension.manifest.author || "Unknown"}</strong>
                  </div>
                </div>

                {extensionCommands.length > 0 && (
                  <div className="extension-card-command-list">
                    {extensionCommands.map((command) => (
                      <button
                        type="button"
                        key={command.id}
                        onClick={() => setSelectedCommandId(command.id)}
                        title={command.id}
                      >
                        <strong>{command.title}</strong>
                        <small>{command.id}</small>
                      </button>
                    ))}
                  </div>
                )}

                <div className="extension-permissions">
                  {permissions.length === 0 ? (
                    <span>No permissions requested</span>
                  ) : (
                    permissions.map((permission) => <span key={permission}>{permission}</span>)
                  )}
                </div>

                {(extension.validation.errors.length > 0 ||
                  extension.validation.warnings.length > 0) && (
                  <div className="extension-validation-box">
                    {extension.validation.errors.map((message) => (
                      <div key={`error-${message}`} className="extension-validation-error">
                        Error: {message}
                      </div>
                    ))}
                    {extension.validation.warnings.map((message) => (
                      <div key={`warning-${message}`} className="extension-validation-warning">
                        Warning: {message}
                      </div>
                    ))}
                  </div>
                )}

                {extension.error && !extension.validation.errors.includes(extension.error) && (
                  <div className="extension-error">{extension.error}</div>
                )}

                <div className="extension-card-actions">
                  <button
                    type="button"
                    onClick={() => props.onSetEnabled(extension.id, !extension.enabled)}
                    disabled={props.busy || !valid}
                    title={!valid ? "Fix manifest.json before enabling." : undefined}
                  >
                    {extension.enabled ? "Disable" : "Enable"}
                  </button>
                  <button
                    type="button"
                    onClick={() => props.onEditManifest(extension)}
                  >
                    Edit Manifest
                  </button>
                  <button
                    type="button"
                    onClick={() => window.atlas?.clipboard.writeText(extension.path)}
                  >
                    Copy Path
                  </button>
                  <button
                    type="button"
                    onClick={() => window.atlas?.clipboard.writeText(JSON.stringify(extension.manifest, null, 2))}
                  >
                    Copy Manifest
                  </button>
                  <button
                    type="button"
                    onClick={() => props.onExportAsZip(extension.id)}
                    disabled={props.busy || !valid}
                    title={!valid ? "Fix manifest before exporting this extension." : "Export extension as a shareable ZIP."}
                  >
                    Export ZIP
                  </button>
                  <button
                    type="button"
                    className="danger extension-delete-button"
                    onClick={() => props.onDeleteExtension(extension.id)}
                    disabled={props.busy}
                  >
                    Delete Extension
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </aside>
  );
}
function ManifestEditorDialog(props: {
  editor: NonNullable<ManifestEditorState>;
  saving: boolean;
  onChange: (content: string) => void;
  onCancel: () => void;
  onSave: (content: string) => void;
}) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);

  let localJsonError: string | null = null;

  try {
    JSON.parse(props.editor.content);
  } catch (error) {
    localJsonError = error instanceof Error ? error.message : "Invalid JSON.";
  }

  function setTextAndCursor(nextText: string, cursor: number) {
    props.onChange(nextText);

    window.setTimeout(() => {
      const textarea = textareaRef.current;

      if (!textarea) return;

      textarea.focus();
      textarea.setSelectionRange(cursor, cursor);
    }, 0);
  }

  function getSelectionRange() {
    const textarea = textareaRef.current;

    if (!textarea) {
      return {
        start: props.editor.content.length,
        end: props.editor.content.length
      };
    }

    return {
      start: textarea.selectionStart,
      end: textarea.selectionEnd
    };
  }

  function copyFromManifestEditor() {
    const { start, end } = getSelectionRange();
    const selectedText = props.editor.content.slice(start, end);

    window.atlas?.clipboard.writeText(selectedText || props.editor.content);
    setMenu(null);
  }

  function cutFromManifestEditor() {
    const { start, end } = getSelectionRange();
    const selectedText = props.editor.content.slice(start, end);

    if (!selectedText) {
      setMenu(null);
      return;
    }

    window.atlas?.clipboard.writeText(selectedText);

    const nextText = props.editor.content.slice(0, start) + props.editor.content.slice(end);
    setTextAndCursor(nextText, start);
    setMenu(null);
  }

  function pasteIntoManifestEditor() {
    const clipboardText = window.atlas?.clipboard.readText() ?? "";

    if (!clipboardText) {
      setMenu(null);
      return;
    }

    const { start, end } = getSelectionRange();
    const nextText =
      props.editor.content.slice(0, start) + clipboardText + props.editor.content.slice(end);

    setTextAndCursor(nextText, start + clipboardText.length);
    setMenu(null);
  }

  function handleNativePaste(event: React.ClipboardEvent<HTMLTextAreaElement>) {
    const pastedText = event.clipboardData.getData("text/plain");

    if (!pastedText) return;

    event.preventDefault();

    const start = event.currentTarget.selectionStart;
    const end = event.currentTarget.selectionEnd;
    const nextText =
      props.editor.content.slice(0, start) + pastedText + props.editor.content.slice(end);

    setTextAndCursor(nextText, start + pastedText.length);
  }

  return (
    <div
      className="atlas-modal-backdrop manifest-editor-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          props.onCancel();
        }
      }}
    >
      <div
        className="manifest-editor-modal glass"
        role="dialog"
        aria-modal="true"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="manifest-editor-head">
          <div>
            <h2>Edit manifest.json</h2>
            <p>{props.editor.extensionName}</p>
            <small>{props.editor.manifestPath}</small>
          </div>
          <button type="button" onClick={props.onCancel}>×</button>
        </div>

        <div className="manifest-editor-textarea-wrap">
          <textarea
            ref={textareaRef}
            value={props.editor.content}
            spellCheck={false}
            onChange={(event) => props.onChange(event.target.value)}
            onPaste={handleNativePaste}
            onContextMenu={(event) => {
              event.preventDefault();
              event.stopPropagation();

              setMenu({
                x: event.clientX,
                y: event.clientY
              });
            }}
            onKeyDown={(event) => {
              if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
                event.preventDefault();
                props.onSave(props.editor.content);
              }

              if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "v") {
                event.preventDefault();
                pasteIntoManifestEditor();
              }

              if (event.key === "Escape") {
                props.onCancel();
              }
            }}
          />

          {menu && (
            <div
              className="editor-context-menu"
              style={{ left: menu.x, top: menu.y }}
              onMouseDown={(event) => {
                event.preventDefault();
                event.stopPropagation();
              }}
            >
              <button type="button" onMouseDown={copyFromManifestEditor}>
                Copy
              </button>
              <button type="button" onMouseDown={cutFromManifestEditor}>
                Cut
              </button>
              <div className="menu-separator" />
              <button type="button" onMouseDown={pasteIntoManifestEditor}>
                Paste
              </button>
            </div>
          )}
        </div>

        <div className="manifest-editor-status">
          {props.editor.error ? (
            <span className="manifest-editor-error">{props.editor.error}</span>
          ) : localJsonError ? (
            <span className="manifest-editor-error">JSON error: {localJsonError}</span>
          ) : (
            <span className="manifest-editor-ok">JSON is valid. Save to run manifest validation.</span>
          )}
        </div>

        <div className="manifest-editor-actions">
          <button type="button" onClick={props.onCancel} disabled={props.saving}>
            Cancel
          </button>
          <button
            type="button"
            onClick={() => props.onSave(props.editor.content)}
            disabled={props.saving || Boolean(localJsonError)}
            className="primary"
          >
            {props.saving ? "Saving..." : "Save Manifest"}
          </button>
        </div>
      </div>
    </div>
  );
}

function SearchPanel(props: {
  workspace: WorkspaceInfo | null;
  selectedFile: FileTreeNode | null;
  onOpenFolder: () => void;
  onSelectNode: (node: FileTreeNode) => void;
  onOpenSearchMatch: (match: WorkspaceSearchMatch, searchQuery: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState<"files" | "contents">("files");
  const [contentResults, setContentResults] = useState<WorkspaceSearchMatch[]>([]);
  const [contentStatus, setContentStatus] = useState<"idle" | "searching" | "done" | "error">("idle");
  const [contentError, setContentError] = useState<string | null>(null);

  const workspace = props.workspace;
  const cleanQuery = query.trim();
  const cleanQueryLower = cleanQuery.toLowerCase();
  const files = workspace ? flattenFileNodes(workspace.children) : [];

  const fileResults =
    cleanQueryLower.length === 0
      ? []
      : files
          .filter((file) => {
            const fileName = file.name.toLowerCase();
            const fullPath = file.path.toLowerCase();

            return fileName.includes(cleanQueryLower) || fullPath.includes(cleanQueryLower);
          })
          .slice(0, 80);

  useEffect(() => {
    if (mode !== "contents" || !workspace) {
      setContentResults([]);
      setContentStatus("idle");
      setContentError(null);
      return;
    }

    if (cleanQuery.length < 2) {
      setContentResults([]);
      setContentStatus("idle");
      setContentError(null);
      return;
    }

    let cancelled = false;

    const timeout = window.setTimeout(() => {
      async function runSearch() {
        setContentStatus("searching");
        setContentError(null);

        const result = await window.atlas?.workspace.searchText(cleanQuery);

        if (cancelled) return;

        if (!result) {
          setContentStatus("error");
          setContentError("Search API is not available. Rebuild Electron.");
          return;
        }

        if (!result.ok) {
          setContentStatus("error");
          setContentError(result.error);
          return;
        }

        setContentResults(result.matches);
        setContentStatus("done");
      }

      void runSearch();
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
    };
  }, [mode, workspace?.path, cleanQuery]);

  function openFirstResult() {
    if (mode === "files" && fileResults[0]) {
      props.onSelectNode(fileResults[0]);
      return;
    }

    if (mode === "contents" && contentResults[0]) {
      props.onOpenSearchMatch(contentResults[0], cleanQuery);
    }
  }

  function openContentResult(match: WorkspaceSearchMatch) {
    props.onOpenSearchMatch(match, cleanQuery);
  }

  return (
    <aside className="file-panel glass">
      <div className="panel-title-row">
        <div className="panel-title">Search</div>
        <div className="panel-actions">
          <span className="panel-muted-icon">⌕</span>
        </div>
      </div>

      <div className="search-mode-row">
        <button
          type="button"
          className={mode === "files" ? "selected" : ""}
          onClick={() => setMode("files")}
        >
          Files
        </button>
        <button
          type="button"
          className={mode === "contents" ? "selected" : ""}
          onClick={() => setMode("contents")}
          disabled={!workspace}
        >
          Contents
        </button>
      </div>

      <div className="search-box search-box-strong">
        <input
          autoFocus
          value={query}
          placeholder={mode === "files" ? "Search files by name..." : "Search text inside files..."}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") setQuery("");
            if (event.key === "Enter") openFirstResult();
          }}
        />
      </div>

      {!workspace && (
        <div className="search-empty">
          <strong>No workspace open</strong>
          <p>Open a folder before searching project files.</p>
          <button type="button" onClick={props.onOpenFolder}>Open Folder...</button>
        </div>
      )}

      {workspace && cleanQuery.length === 0 && (
        <div className="search-empty">
          <strong>{mode === "files" ? "Search by file name" : "Search inside files"}</strong>
          <p>{mode === "files" ? "Type a file name, extension, or path fragment." : "Type text to search inside workspace files."}</p>
          <p>{mode === "files" ? "Examples: main, .py, package, src" : "Examples: function, import, class"}</p>
        </div>
      )}

      {workspace && mode === "files" && cleanQuery.length > 0 && fileResults.length === 0 && (
        <div className="search-empty">
          <strong>No file matches</strong>
          <p>No files matched “{query}”.</p>
        </div>
      )}

      {workspace && mode === "contents" && cleanQuery.length === 1 && (
        <div className="search-empty">
          <strong>Keep typing</strong>
          <p>Content search starts at 2 characters.</p>
        </div>
      )}

      {workspace && mode === "contents" && contentStatus === "searching" && (
        <div className="search-empty">
          <strong>Searching...</strong>
          <p>Scanning workspace text files.</p>
        </div>
      )}

      {workspace && mode === "contents" && contentStatus === "error" && (
        <div className="search-empty">
          <strong>Search failed</strong>
          <p>{contentError ?? "Unknown error."}</p>
        </div>
      )}

      {workspace && mode === "contents" && contentStatus === "done" && cleanQuery.length >= 2 && contentResults.length === 0 && (
        <div className="search-empty">
          <strong>No text matches</strong>
          <p>No file contents matched “{query}”.</p>
        </div>
      )}

      {workspace && mode === "files" && fileResults.length > 0 && (
        <div className="search-results">
          <div className="search-count">{fileResults.length} file result{fileResults.length === 1 ? "" : "s"}</div>

          {fileResults.map((file) => {
            const active = props.selectedFile?.path === file.path;

            return (
              <button
                type="button"
                key={file.path}
                className={active ? "search-result active" : "search-result"}
                title={file.path}
                onClick={() => props.onSelectNode(file)}
              >
                <span className="search-result-icon">◇</span>
                <span className="search-result-main">
                  <strong>{file.name}</strong>
                  <small>{relativeWorkspacePath(file.path, workspace.path)}</small>
                </span>
              </button>
            );
          })}
        </div>
      )}

      {workspace && mode === "contents" && contentResults.length > 0 && (
        <div className="search-results">
          <div className="search-count">{contentResults.length} text result{contentResults.length === 1 ? "" : "s"}</div>

          {contentResults.map((match, index) => {
            const active = props.selectedFile?.path === match.path;

            return (
              <button
                type="button"
                key={`${match.path}:${match.lineNumber}:${index}`}
                className={active ? "search-result search-result-content active" : "search-result search-result-content"}
                title={match.path}
                onClick={() => openContentResult(match)}
              >
                <span className="search-result-icon">◇</span>
                <span className="search-result-main">
                  <strong>{match.name}<span className="search-line-number">:{match.lineNumber}</span></strong>
                  <small>{relativeWorkspacePath(match.path, workspace.path)}</small>
                  <span className="search-line-preview">
                    {match.lineText
                      ? renderHighlightedText(match.lineText, cleanQuery)
                      : "(blank line)"}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </aside>
  );
}

function FileTree(props: {
  nodes: FileTreeNode[];
  selectedNode: FileTreeNode | null;
  selectedFile: FileTreeNode | null;
  onSelectNode: (node: FileTreeNode) => void;
  onOpenContextMenu: (event: React.MouseEvent, node: FileTreeNode) => void;
}) {
  if (props.nodes.length === 0) {
    return <div className="tree-empty">No visible files.</div>;
  }

  return (
    <div className="file-tree">
      {props.nodes.map((node) => (
        <FileNode
          key={node.path}
          node={node}
          depth={0}
          selectedNode={props.selectedNode}
          selectedFile={props.selectedFile}
          onSelectNode={props.onSelectNode}
          onOpenContextMenu={props.onOpenContextMenu}
        />
      ))}
    </div>
  );
}

function FileNode(props: {
  node: FileTreeNode;
  depth: number;
  selectedNode: FileTreeNode | null;
  selectedFile: FileTreeNode | null;
  onSelectNode: (node: FileTreeNode) => void;
  onOpenContextMenu: (event: React.MouseEvent, node: FileTreeNode) => void;
}) {
  const selected = props.selectedNode?.path === props.node.path;
  const activeFile = props.selectedFile?.path === props.node.path;

  if (props.node.type === "directory") {
    return (
      <details className="tree-directory" open={props.depth < 1}>
        <summary
          className={selected ? "selected" : ""}
          style={{ paddingLeft: `${props.depth * 12}px` }}
          onClick={() => props.onSelectNode(props.node)}
          onContextMenu={(event) => props.onOpenContextMenu(event, props.node)}
        >
          <span className="tree-icon folder">▸</span>
          <span>{props.node.name}</span>
        </summary>

        <div>
          {(props.node.children ?? []).map((child) => (
            <FileNode
              key={child.path}
              node={child}
              depth={props.depth + 1}
              selectedNode={props.selectedNode}
              selectedFile={props.selectedFile}
              onSelectNode={props.onSelectNode}
              onOpenContextMenu={props.onOpenContextMenu}
            />
          ))}
        </div>
      </details>
    );
  }

  return (
    <button
      type="button"
      className={
        activeFile
          ? "tree-file selected active-file"
          : selected
            ? "tree-file selected"
            : "tree-file"
      }
      style={{ paddingLeft: `${props.depth * 12 + 22}px` }}
      onClick={() => props.onSelectNode(props.node)}
      onContextMenu={(event) => props.onOpenContextMenu(event, props.node)}
    >
      <span className="tree-icon file">◇</span>
      <span>{props.node.name}</span>
    </button>
  );
}

function EditorPanel(props: {
  workspace: WorkspaceInfo | null;
  selectedFile: FileTreeNode | null;
  fileContent: string;
  setFileContent: (content: string) => void;
  isDirty: boolean;
  editorError: string | null;
  jumpTarget: EditorJumpTarget | null;
  onSave: () => void;
  onOpenFolder: () => void;
  terminalOpen: boolean;
  setTerminalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  terminalCommandQueue: TerminalCommandRequest[];
}) {
  const monacoEditorRef = useRef<Parameters<OnMount>[0] | null>(null);
  const monacoApiRef = useRef<Parameters<OnMount>[1] | null>(null);
  const searchDecorationIdsRef = useRef<string[]>([]);
  const lastEditorSelectionRef = useRef("");
  const [editorMenu, setEditorMenu] = useState<{ x: number; y: number } | null>(null);

  function writeClipboardText(text: string) {
    if (!text) return;

    window.atlas?.clipboard.writeText(text);

    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).catch(() => {});
    }
  }

  async function readClipboardText() {
    const electronClipboard = window.atlas?.clipboard.readText() ?? "";

    if (electronClipboard) {
      return electronClipboard;
    }

    try {
      return await navigator.clipboard.readText();
    } catch {
      return "";
    }
  }

  function getSelectedEditorText() {
    const editor = monacoEditorRef.current;
    const model = editor?.getModel();

    if (!editor || !model) {
      return "";
    }

    const selections = editor.getSelections() ?? [];
    const selectedText = selections
      .map((selection) => model.getValueInRange(selection))
      .filter(Boolean)
      .join("\n");

    if (selectedText) {
      lastEditorSelectionRef.current = selectedText;
    }

    return selectedText;
  }

  function copyFromEditor() {
    const selectedText = getSelectedEditorText() || lastEditorSelectionRef.current;

    if (!selectedText) {
      setEditorMenu(null);
      return;
    }

    writeClipboardText(selectedText);
    monacoEditorRef.current?.focus();
    setEditorMenu(null);
  }

  function cutFromEditor() {
    const editor = monacoEditorRef.current;

    if (!editor) {
      setEditorMenu(null);
      return;
    }

    const selectedText = getSelectedEditorText();

    if (!selectedText) {
      setEditorMenu(null);
      return;
    }

    writeClipboardText(selectedText);

    const selections = editor.getSelections() ?? [];

    editor.pushUndoStop();
    editor.executeEdits(
      "atlas-cut",
      selections.map((selection) => ({
        range: selection,
        text: "",
        forceMoveMarkers: true
      }))
    );
    editor.pushUndoStop();
    editor.focus();
    setEditorMenu(null);
  }

  async function pasteIntoEditor() {
  const editor = monacoEditorRef.current;
  const model = editor?.getModel();

  const text = (await readClipboardText())
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");

  if (!editor || !model || text.length === 0) {
    setEditorMenu(null);
    return;
  }

  editor.focus();

  const selections = editor.getSelections();
  const primarySelection = editor.getSelection();
  const fallbackPosition =
    editor.getPosition() ?? model.getPositionAt(model.getValueLength());

  const fallbackRange = {
    startLineNumber: fallbackPosition.lineNumber,
    startColumn: fallbackPosition.column,
    endLineNumber: fallbackPosition.lineNumber,
    endColumn: fallbackPosition.column
  };

  const ranges = selections && selections.length > 0 ? selections : [fallbackRange];
  const firstRange = primarySelection ?? ranges[0];
  const startOffset = model.getOffsetAt({
    lineNumber: firstRange.startLineNumber,
    column: firstRange.startColumn
  });

  editor.pushUndoStop();
  editor.executeEdits(
    "atlas-editor-paste",
    ranges.map((range) => ({
      range,
      text,
      forceMoveMarkers: true
    }))
  );
  editor.pushUndoStop();

  const nextValue = model.getValue();
  const nextPosition = model.getPositionAt(startOffset + text.length);

  editor.setPosition(nextPosition);
  editor.revealPositionInCenterIfOutsideViewport(nextPosition);
  props.setFileContent(nextValue);
  setEditorMenu(null);

  window.setTimeout(() => {
    const latestEditor = monacoEditorRef.current;
    const latestModel = latestEditor?.getModel();

    if (latestEditor && latestModel) {
      props.setFileContent(latestModel.getValue());
      latestEditor.focus();
    }
  }, 0);
}

  function runEditorCommand(command: string) {
    const editor = monacoEditorRef.current;
    const model = editor?.getModel();

    if (!editor) {
      return;
    }

    if (command === "copy") copyFromEditor();
    if (command === "cut") cutFromEditor();
    if (command === "paste") void pasteIntoEditor();
    if (command === "undo") editor.trigger("atlas", "undo", null);
    if (command === "redo") editor.trigger("atlas", "redo", null);

    if (command === "selectAll" && model) {
      editor.setSelection(model.getFullModelRange());
      editor.focus();
    }
  }

  useEffect(() => {
    const handler = (event: Event) => {
      const command = (event as CustomEvent<string>).detail;
      runEditorCommand(command);
    };

    window.addEventListener("atlas:edit-command", handler);

    return () => {
      window.removeEventListener("atlas:edit-command", handler);
    };
  });

  useEffect(() => {
    const editor = monacoEditorRef.current;
    const monaco = monacoApiRef.current;
    const model = editor?.getModel();

    if (!editor || !monaco || !model) {
      return;
    }

    searchDecorationIdsRef.current = editor.deltaDecorations(
      searchDecorationIdsRef.current,
      []
    );

    if (!props.jumpTarget || props.jumpTarget.path !== props.selectedFile?.path) {
      return;
    }

    const lineCount = model.getLineCount();
    const lineNumber = Math.min(Math.max(props.jumpTarget.lineNumber, 1), lineCount);
    const query = props.jumpTarget.searchQuery.trim();
    const lineText = model.getLineContent(lineNumber);
    const matchIndex = query
      ? lineText.toLowerCase().indexOf(query.toLowerCase())
      : -1;

    editor.revealLineInCenter(lineNumber);
    editor.setPosition({ lineNumber, column: 1 });

    if (matchIndex >= 0 && query) {
      const startColumn = matchIndex + 1;
      const endColumn = startColumn + query.length;

      editor.setSelection({
        startLineNumber: lineNumber,
        startColumn,
        endLineNumber: lineNumber,
        endColumn
      });

      searchDecorationIdsRef.current = editor.deltaDecorations([], [
        {
          range: new monaco.Range(
            lineNumber,
            startColumn,
            lineNumber,
            endColumn
          ),
          options: {
            inlineClassName: "editor-search-hit",
            className: "editor-search-hit-line"
          }
        }
      ]);
    } else {
      editor.setSelection({
        startLineNumber: lineNumber,
        startColumn: 1,
        endLineNumber: lineNumber,
        endColumn: Math.max(1, lineText.length + 1)
      });
    }

    window.setTimeout(() => {
      editor.focus();
    }, 0);
  }, [props.jumpTarget, props.selectedFile?.path, props.fileContent]);

  function handleEditorContextMenu(event: React.MouseEvent<HTMLDivElement>) {
  event.preventDefault();
  event.stopPropagation();

  const editor = monacoEditorRef.current;

  if (editor) {
    const selectedText = getSelectedEditorText();

    if (!selectedText) {
      const target = editor.getTargetAtClientPoint(event.clientX, event.clientY);

      if (target?.position) {
        editor.setPosition(target.position);
        editor.revealPositionInCenterIfOutsideViewport(target.position);
      }
    }

    editor.focus();
  }

  setEditorMenu({
    x: event.clientX,
    y: event.clientY
  });
}

  const handleEditorMount: OnMount = (editor, monaco) => {
    monacoEditorRef.current = editor;
    monacoApiRef.current = monaco;

    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
      props.onSave();
    });

    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyC, () => {
      copyFromEditor();
    });

    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyX, () => {
      cutFromEditor();
    });

    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyV, () => {
      void pasteIntoEditor();
    });

    editor.onDidChangeCursorSelection(() => {
      getSelectedEditorText();
    });
  };

  return (
    <section className="editor-panel glass">
      <div className="editor-tab-row">
        <div className={props.isDirty ? "tab-pill dirty" : "tab-pill"}>
          {props.selectedFile ? props.selectedFile.name : "No files open"}
          {props.isDirty ? " •" : ""}
        </div>
      </div>

      <div className="editor-toolbar">
        <div>
          <em>{props.selectedFile ? props.selectedFile.name : "No file"}</em>{" "}
          {props.isDirty ? "modified" : props.selectedFile ? "saved" : "selected"}
        </div>
        <div className="toolbar-buttons">
          <button disabled={!props.selectedFile || !props.isDirty} onClick={props.onSave}>Save</button>
          <button disabled>Save All</button>
        </div>
      </div>

      {props.selectedFile ? (
        <div
          className={props.terminalOpen ? "code-editor-wrap terminal-visible" : "code-editor-wrap"}
          onContextMenuCapture={handleEditorContextMenu}
          onMouseDown={() => {
            if (editorMenu) {
              setEditorMenu(null);
            }
          }}
        >
          {editorMenu && (
            <div
              className="atlas-context-menu"
              style={{ left: editorMenu.x, top: editorMenu.y }}
              onMouseDown={(event) => {
                event.preventDefault();
                event.stopPropagation();
              }}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
              }}
            >
              <button
                type="button"
                onMouseDown={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  copyFromEditor();
                }}
              >
                Copy
              </button>

              <button
                type="button"
                onMouseDown={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  cutFromEditor();
                }}
              >
                Cut
              </button>

              <div className="menu-separator" />

              <button
                type="button"
                onMouseDown={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  void pasteIntoEditor();
                }}
              >
                Paste
              </button>
            </div>
          )}

          {props.editorError ? (
            <div className="editor-error">
              <strong>Could not open file</strong>
              <p>{props.editorError}</p>
            </div>
          ) : (
            <Editor
              key={props.selectedFile.path}
              className="monaco-editor-host"
              height="100%"
              theme="atlas-dark"
              language={getEditorLanguage(props.selectedFile.name)}
              path={props.selectedFile.path}
              value={props.fileContent}
              beforeMount={configureMonaco}
              onMount={handleEditorMount}
              onChange={(value) => props.setFileContent(value ?? "")}
              options={{
                automaticLayout: true,
                fontSize: 13,
                fontFamily:
                  "JetBrains Mono, Fira Code, ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
                lineHeight: 22,
                minimap: { enabled: true },
                scrollBeyondLastLine: false,
                smoothScrolling: true,
                wordWrap: "off",
                tabSize: 2,
                insertSpaces: true,
                bracketPairColorization: { enabled: true },
                guides: { indentation: true, bracketPairs: true },
                contextmenu: false
              }}
            />
          )}
        </div>
      ) : (
        <div className={props.terminalOpen ? "workspace-empty terminal-visible" : "workspace-empty"}>
          <div className="large-icon">▤</div>
          {props.workspace ? (
            <>
              <h1><em>{props.workspace.name}</em> is open</h1>
              <p>Select a file from the left panel.</p>
              <p>Python files should open in Monaco now.</p>
            </>
          ) : (
            <>
              <h1>Your <em>workspace</em> awaits</h1>
              <p>Select a file from the workspace to begin editing, or</p>
              <p>
                <button className="inline-action" onClick={props.onOpenFolder}>Open Folder</button>{" "}
                to get started with a new project.
              </p>
            </>
          )}
        </div>
      )}

      <TerminalPanel
        open={props.terminalOpen}
        close={() => props.setTerminalOpen(false)}
        workspace={props.workspace}
        commandQueue={props.terminalCommandQueue}
      />

      <div className="status-bar">
        <div><span className="status-dot" /> Local model stopped</div>
        <div>{props.workspace ? props.workspace.name : "No workspace"}</div>
        <div className="status-right">
          <span>{props.isDirty ? "Unsaved" : "Saved"}</span>
          <span>{props.selectedFile ? props.selectedFile.name : "Ln 1, Col 1"}</span>
          <span>1 User</span>
        </div>
      </div>
    </section>
  );
}

function TerminalPanel(props: {
  open: boolean;
  close: () => void;
  workspace: WorkspaceInfo | null;
  commandQueue: TerminalCommandRequest[];
}) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const lastSelectionRef = useRef("");
  const handledCommandIdsRef = useRef<Set<number>>(new Set());
  const [status, setStatus] = useState<"idle" | "starting" | "running" | "error" | "closed">("idle");
  const [restartNonce, setRestartNonce] = useState(0);
  const [terminalMenu, setTerminalMenu] = useState<{ x: number; y: number } | null>(null);

  function getDomSelectionInsideTerminal() {
    const host = hostRef.current;
    const selection = window.getSelection();

    if (!host || !selection || selection.isCollapsed) {
      return "";
    }

    const anchorNode = selection.anchorNode;
    const focusNode = selection.focusNode;

    if (!anchorNode || !focusNode) {
      return "";
    }

    if (!host.contains(anchorNode) || !host.contains(focusNode)) {
      return "";
    }

    return selection.toString();
  }

  function cacheTerminalSelection() {
    const terminalSelection = terminalRef.current?.getSelection() ?? "";
    const domSelection = getDomSelectionInsideTerminal();
    const selection = terminalSelection || domSelection;

    if (selection) {
      lastSelectionRef.current = selection;
    }

    return selection;
  }

  function writeClipboardText(text: string) {
    if (!text) return;

    window.atlas?.clipboard.writeText(text);

    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).catch(() => {});
    }
  }

  async function readClipboardText() {
    const electronClipboard = window.atlas?.clipboard.readText() ?? "";

    if (electronClipboard) {
      return electronClipboard;
    }

    try {
      return await navigator.clipboard.readText();
    } catch {
      return "";
    }
  }

  function clearTerminal() {
    terminalRef.current?.clear();
  }

  function restartTerminal() {
    setRestartNonce((value) => value + 1);
  }

  function copyTerminalSelection() {
    const currentSelection = cacheTerminalSelection();
    const selection = currentSelection || lastSelectionRef.current;

    if (!selection) {
      return false;
    }

    writeClipboardText(selection);
    terminalRef.current?.clearSelection();
    lastSelectionRef.current = "";
    setTerminalMenu(null);
    return true;
  }

  async function pasteTerminalClipboard() {
    const rawText = await readClipboardText();
    const sessionId = sessionIdRef.current;
    const text = rawText
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n")
      .replace(/\n+$/g, "");

    if (!text || !sessionId) {
      setTerminalMenu(null);
      return;
    }

    await window.atlas?.terminal.write(sessionId, text);
    terminalRef.current?.focus();
    setTerminalMenu(null);
  }

  useEffect(() => {
    if (!props.open || !hostRef.current) {
      return;
    }

    let disposed = false;
    const host = hostRef.current;

    const terminal = new Terminal({
      cursorBlink: true,
      cursorStyle: "block",
      fontFamily:
        "JetBrains Mono, Fira Code, ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
      fontSize: 13,
      lineHeight: 1.25,
      convertEol: true,
      theme: {
        background: "#030910",
        foreground: "#dce8f4",
        cursor: "#20dfae",
        selectionBackground: "#1ef0c733",
        black: "#030910",
        red: "#ff5e82",
        green: "#20dfae",
        yellow: "#ffd166",
        blue: "#8ba4ff",
        magenta: "#b594ff",
        cyan: "#56e6c4",
        white: "#dce8f4",
        brightBlack: "#60768a",
        brightRed: "#ff7b98",
        brightGreen: "#54f1d0",
        brightYellow: "#ffe08a",
        brightBlue: "#a5b7ff",
        brightMagenta: "#c9adff",
        brightCyan: "#7ff5dc",
        brightWhite: "#ffffff"
      }
    });

    const fitAddon = new FitAddon();

    terminal.attachCustomKeyEventHandler((event) => {
      if (event.type !== "keydown") {
        return true;
      }

      const key = event.key.toLowerCase();

      if (event.ctrlKey && event.shiftKey && key === "c") {
        copyTerminalSelection();
        return false;
      }

      if (event.ctrlKey && event.shiftKey && key === "v") {
        void pasteTerminalClipboard();
        return false;
      }

      return true;
    });

    terminal.loadAddon(fitAddon);
    terminal.open(host);

    terminalRef.current = terminal;
    fitRef.current = fitAddon;

    const fitAndResize = () => {
      try {
        fitAddon.fit();

        const sessionId = sessionIdRef.current;

        if (sessionId) {
          void window.atlas?.terminal.resize(sessionId, terminal.cols, terminal.rows);
        }
      } catch {
        // Layout may not be ready yet.
      }
    };

    fitAndResize();

    const resizeObserver = new ResizeObserver(() => {
      fitAndResize();
    });

    resizeObserver.observe(host);

    const saveSelectionSoon = () => {
      window.setTimeout(() => {
        cacheTerminalSelection();
      }, 0);
    };

    const onContextMenu = (event: MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();

      cacheTerminalSelection();
      setTerminalMenu({
        x: event.clientX,
        y: event.clientY
      });
    };

    host.addEventListener("mouseup", saveSelectionSoon, true);
    host.addEventListener("pointerup", saveSelectionSoon, true);
    host.addEventListener("contextmenu", onContextMenu, true);

    const inputDisposable = terminal.onData((data) => {
      const sessionId = sessionIdRef.current;

      if (sessionId) {
        void window.atlas?.terminal.write(sessionId, data);
      }
    });

    const selectionDisposable = terminal.onSelectionChange(() => {
      cacheTerminalSelection();
    });

    const removeDataListener = window.atlas?.terminal.onData((event) => {
      if (event.sessionId === sessionIdRef.current) {
        terminal.write(event.data);
      }
    });

    const removeExitListener = window.atlas?.terminal.onExit((event) => {
      if (event.sessionId === sessionIdRef.current) {
        setStatus("closed");
        terminal.writeln("");
        terminal.writeln("[Atlas terminal exited]");
      }
    });

    async function startTerminal() {
      setStatus("starting");

      const result = await window.atlas?.terminal.create({
        cwd: props.workspace?.path,
        cols: terminal.cols,
        rows: terminal.rows
      });

      if (disposed) {
        if (result?.ok) {
          await window.atlas?.terminal.close(result.sessionId);
        }

        return;
      }

      if (!result) {
        setStatus("error");
        terminal.writeln("Atlas terminal API is not available.");
        return;
      }

      if (!result.ok) {
        setStatus("error");
        terminal.writeln(`Terminal failed: ${result.error}`);
        return;
      }

      sessionIdRef.current = result.sessionId;
      setStatus("running");

      window.setTimeout(() => {
        fitAndResize();
      }, 0);
    }

    void startTerminal();

    return () => {
      disposed = true;

      resizeObserver.disconnect();
      host.removeEventListener("mouseup", saveSelectionSoon, true);
      host.removeEventListener("pointerup", saveSelectionSoon, true);
      host.removeEventListener("contextmenu", onContextMenu, true);
      inputDisposable.dispose();
      selectionDisposable.dispose();
      removeDataListener?.();
      removeExitListener?.();

      const sessionId = sessionIdRef.current;

      if (sessionId) {
        void window.atlas?.terminal.close(sessionId);
      }

      sessionIdRef.current = null;
      lastSelectionRef.current = "";
      terminal.dispose();
      terminalRef.current = null;
      fitRef.current = null;
      setStatus("idle");
    };
  }, [props.open, props.workspace?.path, restartNonce]);

  useEffect(() => {
    if (!props.open || status !== "running") {
      return;
    }

    const sessionId = sessionIdRef.current;

    if (!sessionId) {
      return;
    }

    for (const request of props.commandQueue) {
      if (handledCommandIdsRef.current.has(request.id)) {
        continue;
      }

      handledCommandIdsRef.current.add(request.id);
      const command = request.command.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trimEnd();

      if (command) {
        void window.atlas?.terminal.write(sessionId, `${command}\n`);
      }
    }
  }, [props.commandQueue, props.open, status]);

  if (!props.open) {
    return null;
  }

  return (
    <div
      className="terminal-panel"
      onMouseDown={() => {
        if (terminalMenu) {
          setTerminalMenu(null);
        }
      }}
    >
      <div className="terminal-header">
        <div>
          <span className={status === "running" ? "terminal-status-dot" : "terminal-status-dot muted"} />
          Terminal
          <span className="terminal-status-text">{status}</span>
        </div>

        <div className="terminal-actions">
          <span>{props.workspace ? props.workspace.name : "home"}</span>
          <button title="Clear terminal" onClick={clearTerminal}>
            Clear
          </button>
          <button title="Restart terminal" onClick={restartTerminal}>
            ↻
          </button>
          <button title="Close terminal" onClick={props.close}>
            ×
          </button>
        </div>
      </div>

      {terminalMenu && (
        <div
          className="atlas-context-menu"
          style={{ left: terminalMenu.x, top: terminalMenu.y }}
          onMouseDown={(event) => {
            event.preventDefault();
            event.stopPropagation();
          }}
        >
          <button type="button" onClick={copyTerminalSelection}>Copy</button>
          <div className="menu-separator" />
          <button type="button" onClick={() => void pasteTerminalClipboard()}>Paste</button>
        </div>
      )}

      <div ref={hostRef} className="terminal-xterm-host" />
    </div>
  );
}

function RightPanel(props: {
  activeTab: RightTab;
  setActiveTab: (tab: RightTab) => void;
  workspace: WorkspaceInfo | null;
  selectedNode: FileTreeNode | null;
  selectedFile: FileTreeNode | null;
  attachedFiles: FileTreeNode[];
  onAddActiveFile: () => void;
  onAddSelectedFile: () => void;
  onAddOpenFile: () => void;
  onRemoveAttachedFile: (path: string) => void;
  onClearAttachedFiles: () => void;
  onOpenAttachedFile: (file: FileTreeNode) => void;
  modelState: ModelServerState;
  modelBusy: boolean;
  onBrowseModel: () => void;
  onLoadModel: () => void;
  onStopModel: () => void;
  onRefreshWorkspace: () => Promise<void>;
  onRunTerminalCommand: (command: string) => void;
  onRefreshExtensions: () => Promise<void>;
}) {
  return (
    <aside className="right-panel glass">
      <div className="right-tabs">
        {(["Model", "Context", "Chat"] as const).map((tab) => (
          <button
            key={tab}
            className={props.activeTab === tab ? "selected" : ""}
            onClick={() => props.setActiveTab(tab)}
          >
            {tab}
          </button>
        ))}
      </div>

      {props.activeTab === "Model" && (
        <ModelPanel
          modelState={props.modelState}
          modelBusy={props.modelBusy}
          onBrowseModel={props.onBrowseModel}
          onLoadModel={props.onLoadModel}
          onStopModel={props.onStopModel}
        />
      )}
      {props.activeTab === "Context" && (
        <ContextPanel
          workspace={props.workspace}
          selectedNode={props.selectedNode}
          selectedFile={props.selectedFile}
          attachedFiles={props.attachedFiles}
          onAddActiveFile={props.onAddActiveFile}
          onAddSelectedFile={props.onAddSelectedFile}
          onAddOpenFile={props.onAddOpenFile}
          onRemoveAttachedFile={props.onRemoveAttachedFile}
          onClearAttachedFiles={props.onClearAttachedFiles}
          onOpenAttachedFile={props.onOpenAttachedFile}
        />
      )}
      {props.activeTab === "Chat" && (
        <ChatPanel
          modelState={props.modelState}
          workspace={props.workspace}
          attachedFiles={props.attachedFiles}
          onOpenAttachedFile={props.onOpenAttachedFile}
          onRefreshWorkspace={props.onRefreshWorkspace}
          onRefreshExtensions={props.onRefreshExtensions}
          onRunTerminalCommand={props.onRunTerminalCommand}
        />
      )}
    </aside>
  );
}

function ModelPanel(props: {
  modelState: ModelServerState;
  modelBusy: boolean;
  onBrowseModel: () => void;
  onLoadModel: () => void;
  onStopModel: () => void;
}) {
  const [copiedItem, setCopiedItem] = useState<string | null>(null);

  const statusLabel =
    props.modelState.status === "running"
      ? "Running"
      : props.modelState.status === "starting"
        ? "Starting"
        : props.modelState.status === "error"
          ? "Error"
          : "Stopped";

  const statusDot =
    props.modelState.status === "running"
      ? "●"
      : props.modelState.status === "starting"
        ? "◐"
        : props.modelState.status === "error"
          ? "●"
          : "●";

  const canLoad =
    Boolean(props.modelState.modelPath) &&
    props.modelState.status !== "starting" &&
    !props.modelBusy;

  const canUnload =
    props.modelState.status === "running" || props.modelState.status === "starting";

  const detectedServer =
    props.modelState.serverPath ??
    "/usr/local/bin/llama-server or ~/llama.cpp/build/bin/llama-server";

  const commandPreview = props.modelState.modelPath
    ? `${props.modelState.serverPath ?? "llama-server"} --model "${props.modelState.modelPath}" --host 127.0.0.1 --port 8080 --ctx-size 4096 --n-gpu-layers 999`
    : "Select a GGUF model to preview the launch command.";

  function copyText(label: string, text: string) {
    if (!text.trim()) {
      return;
    }

    window.atlas?.clipboard.writeText(text);
    setCopiedItem(label);

    window.setTimeout(() => {
      setCopiedItem((current) => (current === label ? null : current));
    }, 1400);
  }

  return (
    <div className="right-content model-scroll-content stage12-model-panel">
      <div className="section-label">Atlas AI</div>

      <div className="model-card model-overview-card">
        <div className="model-card-head">
          <div>
            GGUF <em>Model</em>
            <p>Auto-detected llama-server with strict GPU intent</p>
          </div>
          <span className={`model-status-pill ${props.modelState.status}`}>
            {statusDot} {statusLabel}
          </span>
        </div>

        <div className="model-health-grid">
          <div>
            <span>Status</span>
            <strong>{statusLabel}</strong>
          </div>
          <div>
            <span>Endpoint</span>
            <strong>{props.modelState.endpoint.replace("http://", "")}</strong>
          </div>
          <div>
            <span>Mode</span>
            <strong>GPU intent</strong>
          </div>
          <div>
            <span>Context</span>
            <strong>4096</strong>
          </div>
        </div>

        {props.modelState.status === "running" && (
          <div className="model-running-banner">
            Local model server is running. Chat can send real requests to the endpoint.
          </div>
        )}

        {props.modelState.status === "stopped" && (
          <div className="model-idle-banner">
            Select a GGUF model, then load it. Atlas auto-detects llama-server.
          </div>
        )}
      </div>

      <details className="model-card model-fold-card" open>
        <summary>
          <span>▸</span>
          <strong>Model File</strong>
        </summary>

        <div className="model-field-stack stage12-model-fields">
          <div className="model-field">
            <span>Selected GGUF</span>
            <strong title={props.modelState.modelPath ?? undefined}>
              {props.modelState.modelName ?? "No GGUF model selected"}
            </strong>
            {props.modelState.modelPath ? (
              <small>{props.modelState.modelPath}</small>
            ) : (
              <small>Choose a .gguf file from disk.</small>
            )}
          </div>
        </div>

        <div className="model-grid model-grid-connected stage12-model-buttons">
          <button type="button" onClick={props.onBrowseModel} disabled={props.modelBusy || props.modelState.status === "starting"}>
            Browse GGUF
          </button>
          <button
            type="button"
            className="primary"
            onClick={props.onLoadModel}
            disabled={!canLoad}
            title={
              props.modelState.modelPath
                ? "Start the selected GGUF model"
                : "Select a GGUF model first"
            }
          >
            ▶ Load Model
          </button>
          <button
            type="button"
            onClick={props.onStopModel}
            disabled={!canUnload || props.modelBusy}
          >
            Unload
          </button>
        </div>
      </details>

      <details className="model-card model-fold-card" open>
        <summary>
          <span>▸</span>
          <strong>Server & Endpoint</strong>
        </summary>

        <div className="model-field-stack stage12-model-fields">
          <div className="model-field">
            <span>llama-server</span>
            <strong title={props.modelState.serverPath ?? undefined}>
              {props.modelState.serverPath
                ? props.modelState.serverPath
                : "Auto-detects llama-server"}
            </strong>
            <small>Atlas checks /usr/local/bin/llama-server and ~/llama.cpp/build/bin/llama-server.</small>
          </div>

          <div className="model-field">
            <span>Local endpoint</span>
            <strong>{props.modelState.endpoint}</strong>
            <small>OpenAI-compatible llama.cpp endpoint. This is local, not OpenAI cloud.</small>
          </div>
        </div>

        <div className="stage12-copy-row">
          <button
            type="button"
            onClick={() => copyText("endpoint", props.modelState.endpoint)}
          >
            {copiedItem === "endpoint" ? "Copied endpoint" : "Copy Endpoint"}
          </button>
          <button
            type="button"
            disabled={!props.modelState.modelPath}
            onClick={() => copyText("command", commandPreview)}
          >
            {copiedItem === "command" ? "Copied command" : "Copy Launch Command"}
          </button>
        </div>
      </details>

      <details className="model-card model-fold-card" open>
        <summary>
          <span>▸</span>
          <strong>Launch Command</strong>
        </summary>

        <pre className="model-command-preview">{commandPreview}</pre>

        <div className="model-runtime-list stage12-runtime-list">
          <div><span>Host</span><strong>127.0.0.1</strong></div>
          <div><span>Port</span><strong>8080</strong></div>
          <div><span>GPU Layers</span><strong>999</strong></div>
          <div><span>Context</span><strong>4096</strong></div>
          <div><span>CUDA Device</span><strong>0 default</strong></div>
          <div><span>CPU fallback</span><strong>Not requested</strong></div>
        </div>
      </details>

      <details className="model-card model-fold-card" open>
        <summary>
          <span>▸</span>
          <strong>Diagnostics</strong>
        </summary>

        {props.modelState.error ? (
          <div className="model-error-box stage12-error-box">
            <strong>Load error</strong>
            <p>{props.modelState.error}</p>
          </div>
        ) : (
          <div className="model-diagnostic-list">
            <div>
              <span className={props.modelState.modelPath ? "diag-ok" : "diag-warn"} />
              <p>{props.modelState.modelPath ? "GGUF model selected" : "No GGUF selected yet"}</p>
            </div>
            <div>
              <span className={props.modelState.serverPath ? "diag-ok" : "diag-warn"} />
              <p>{props.modelState.serverPath ? "llama-server detected" : "llama-server will be auto-detected on load"}</p>
            </div>
            <div>
              <span className={props.modelState.status === "running" ? "diag-ok" : "diag-muted"} />
              <p>{props.modelState.status === "running" ? "Endpoint is running" : "Endpoint is not running"}</p>
            </div>
          </div>
        )}

        {props.modelState.lastLog && (
          <div className="model-log-box stage12-log-box">
            <strong>Latest server log</strong>
            <pre>{props.modelState.lastLog}</pre>
          </div>
        )}
      </details>

      <details className="model-card model-fold-card">
        <summary>
          <span>▸</span>
          <strong>VRAM / GPU</strong>
        </summary>
        <p className="model-help-text">
          VRAM meter comes in a later stage. Current load uses strict GPU intent with
          <strong> --n-gpu-layers 999</strong>. If the model does not fit in GPU memory,
          llama-server should fail and show the error here.
        </p>
      </details>
    </div>
  );
}

function ContextPanel(props: {
  workspace: WorkspaceInfo | null;
  selectedNode: FileTreeNode | null;
  selectedFile: FileTreeNode | null;
  attachedFiles: FileTreeNode[];
  onAddActiveFile: () => void;
  onAddSelectedFile: () => void;
  onAddOpenFile: () => void;
  onRemoveAttachedFile: (path: string) => void;
  onClearAttachedFiles: () => void;
  onOpenAttachedFile: (file: FileTreeNode) => void;
}) {
  const selectedFileNode = props.selectedNode?.type === "file" ? props.selectedNode : null;
  const [previewPath, setPreviewPath] = useState<string | null>(null);
  const [loadedFiles, setLoadedFiles] = useState<
    Record<
      string,
      {
        content: string;
        error: string | null;
      }
    >
  >({});

  useEffect(() => {
    if (props.attachedFiles.length === 0) {
      setPreviewPath(null);
      setLoadedFiles({});
      return;
    }

    setPreviewPath((currentPath) => {
      if (
        currentPath &&
        props.attachedFiles.some((file) => file.path === currentPath)
      ) {
        return currentPath;
      }

      return props.attachedFiles[0]?.path ?? null;
    });

    let cancelled = false;

    async function loadAttachedFiles() {
      const nextLoadedFiles: Record<string, { content: string; error: string | null }> = {};

      for (const file of props.attachedFiles) {
        if (file.path.startsWith("untitled://")) {
          nextLoadedFiles[file.path] = {
            content: "",
            error:
              "Unsaved untitled files need to be saved before they can be previewed in context."
          };
          continue;
        }

        const result = await window.atlas?.workspace.readFile(file.path);

        if (cancelled) {
          return;
        }

        if (!result) {
          nextLoadedFiles[file.path] = {
            content: "",
            error: "Atlas preload is not available."
          };
          continue;
        }

        if (!result.ok) {
          nextLoadedFiles[file.path] = {
            content: "",
            error: result.error
          };
          continue;
        }

        nextLoadedFiles[file.path] = {
          content: result.content,
          error: null
        };
      }

      if (!cancelled) {
        setLoadedFiles(nextLoadedFiles);
      }
    }

    void loadAttachedFiles();

    return () => {
      cancelled = true;
    };
  }, [props.attachedFiles]);

  const totalCharacters = props.attachedFiles.reduce((total, file) => {
    return total + (loadedFiles[file.path]?.content.length ?? 0);
  }, 0);

  const roughTokens = Math.ceil(totalCharacters / 4);

  const previewFile =
    props.attachedFiles.find((file) => file.path === previewPath) ??
    props.attachedFiles[0] ??
    null;

  const previewState = previewFile ? loadedFiles[previewFile.path] : null;
  const previewContent = previewState?.content ?? "";
  const previewLines = previewContent.split("\n").slice(0, 80);

  const contextWarning =
    roughTokens > 24000
      ? "Large context. Consider removing files before sending to a local model."
      : roughTokens > 12000
        ? "Medium-large context. This may be heavy for smaller local models."
        : null;

  return (
    <div className="right-content context-scroll-content">
      <div className="section-label">Context</div>

      <details className="snapshot-card context-fold" open>
        <summary className="context-fold-summary">
          <span className="context-fold-arrow">▸</span>
          <h3>Workspace Snapshot</h3>
        </summary>

        <div className="snapshot-grid">
          <div>
            <span>Workspace</span>
            <strong>{props.workspace ? props.workspace.name : "Closed"}</strong>
          </div>
          <div>
            <span>Open Files</span>
            <strong>{props.selectedFile ? "1" : "0"}</strong>
          </div>
          <div>
            <span>Active File</span>
            <strong>{props.selectedFile ? props.selectedFile.name : "None"}</strong>
          </div>
          <div>
            <span>Attached</span>
            <strong>{props.attachedFiles.length}</strong>
          </div>
        </div>
      </details>

      <details className="snapshot-card small-card context-fold context-meter-card" open>
        <summary className="context-fold-summary">
          <span className="context-fold-arrow">▸</span>
          <h3>Context Size</h3>
          <span className="context-fold-meta">
            {roughTokens.toLocaleString()} est. tokens
          </span>
        </summary>

        <div className="context-meter-grid">
          <div>
            <span>Files</span>
            <strong>{props.attachedFiles.length}</strong>
          </div>
          <div>
            <span>Characters</span>
            <strong>{totalCharacters.toLocaleString()}</strong>
          </div>
          <div>
            <span>Rough Tokens</span>
            <strong>{roughTokens.toLocaleString()}</strong>
          </div>
        </div>

        <div className="context-meter-bar">
          <span
            style={{
              width: `${Math.min(100, Math.round((roughTokens / 24000) * 100))}%`
            }}
          />
        </div>

        {contextWarning ? (
          <p className="context-warning">{contextWarning}</p>
        ) : (
          <p className="context-ok">Context size is currently safe.</p>
        )}
      </details>

      <details className="snapshot-card small-card context-fold" open>
        <summary className="context-fold-summary">
          <span className="context-fold-arrow">▸</span>
          <h3>Attach Files</h3>
        </summary>

        <div className="button-row context-button-row">
          <button onClick={props.onAddActiveFile} disabled={!props.selectedFile}>
            Add Active File
          </button>
          <button onClick={props.onAddSelectedFile} disabled={!selectedFileNode}>
            Add Selected File
          </button>
          <button onClick={props.onAddOpenFile} disabled={!props.selectedFile}>
            Add Open File
          </button>
          <button
            onClick={props.onClearAttachedFiles}
            disabled={props.attachedFiles.length === 0}
          >
            Clear All
          </button>
        </div>
      </details>

      <details className="snapshot-card small-card context-fold context-attached-card" open>
        <summary className="context-fold-summary">
          <span className="context-fold-arrow">▸</span>
          <h3>Attached Files</h3>
          <span className="context-fold-meta">
            {props.attachedFiles.length} file{props.attachedFiles.length === 1 ? "" : "s"}
          </span>
        </summary>

        {props.attachedFiles.length === 0 ? (
          <p>No context files attached.</p>
        ) : (
          <div className="attached-file-list">
            {props.attachedFiles.map((file) => {
              const activePreview = previewFile?.path === file.path;
              const fileContent = loadedFiles[file.path]?.content ?? "";

              return (
                <div
                  key={file.path}
                  className={
                    activePreview
                      ? "attached-file-row previewing"
                      : "attached-file-row"
                  }
                >
                  <button
                    className="attached-file-main"
                    title={file.path}
                    onClick={() => {
                      setPreviewPath(file.path);
                      props.onOpenAttachedFile(file);
                    }}
                  >
                    <span className="attached-file-icon">◇</span>
                    <span>
                      <strong>{file.name}</strong>
                      <small>
                        {props.workspace
                          ? relativeWorkspacePath(file.path, props.workspace.path)
                          : file.path}
                      </small>
                      <small>{fileContent.length.toLocaleString()} chars</small>
                    </span>
                  </button>

                  <button
                    className="attached-remove"
                    title="Remove from context"
                    onClick={() => props.onRemoveAttachedFile(file.path)}
                  >
                    ×
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </details>

      <details className="snapshot-card small-card context-fold context-preview-card" open>
        <summary className="context-fold-summary">
          <span className="context-fold-arrow">▸</span>
          <h3>Context Preview</h3>
          <span className="context-fold-meta">
            {previewFile ? previewFile.name : "No file"}
          </span>
        </summary>

        {!previewFile ? (
          <p>Attach a file to preview the context that will be sent later.</p>
        ) : previewState?.error ? (
          <div className="context-preview-error">{previewState.error}</div>
        ) : previewState ? (
          <pre className="context-preview-box">
            {previewLines.join("\n")}
            {previewContent.split("\n").length > previewLines.length ? "\n…" : ""}
          </pre>
        ) : (
          <p>Loading preview...</p>
        )}
      </details>
    </div>
  );
}

function ChatPanel(props: {
  modelState: ModelServerState;
  workspace: WorkspaceInfo | null;
  attachedFiles: FileTreeNode[];
  onOpenAttachedFile: (file: FileTreeNode) => void;
  onRefreshWorkspace: () => Promise<void>;
  onRefreshExtensions: () => Promise<void>;
  onRunTerminalCommand: (command: string) => void;
}) {
  const [messages, setMessages] = useState<UiChatMessage[]>(() => persistedAtlasChatMessages);
  const [input, setInput] = useState(() => persistedAtlasChatInput);
  const [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(() => persistedAtlasChatError);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const chatInputRef = useRef<HTMLTextAreaElement | null>(null);
  const [chatMenu, setChatMenu] = useState<
    | { kind: "input"; x: number; y: number; selectionStart: number; selectionEnd: number }
    | { kind: "message"; x: number; y: number; text: string }
    | null
  >(null);

  useEffect(() => {
    persistedAtlasChatMessages = messages;
  }, [messages]);

  useEffect(() => {
    persistedAtlasChatInput = input;
  }, [input]);

  useEffect(() => {
    persistedAtlasChatError = chatError;
  }, [chatError]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, sending]);

  const contextFileCount = props.attachedFiles.length;
  const modelReady = props.modelState.status === "running";
  const [contextEstimate, setContextEstimate] = useState({
    characters: 0,
    tokens: 0,
    errors: 0,
    loading: false
  });

  useEffect(() => {
    let cancelled = false;

    async function estimateAttachedContext() {
      if (props.attachedFiles.length === 0) {
        setContextEstimate({
          characters: 0,
          tokens: 0,
          errors: 0,
          loading: false
        });
        return;
      }

      setContextEstimate((current) => ({
        ...current,
        loading: true
      }));

      let characters = 0;
      let errors = 0;

      for (const file of props.attachedFiles) {
        if (file.path.startsWith("untitled://")) {
          errors += 1;
          continue;
        }

        const result = await window.atlas?.workspace.readFile(file.path);

        if (cancelled) {
          return;
        }

        if (!result || !result.ok) {
          errors += 1;
          continue;
        }

        characters += Math.min(result.content.length, MAX_CHAT_CONTEXT_FILE_CHARS);
      }

      if (!cancelled) {
        setContextEstimate({
          characters,
          tokens: Math.ceil(characters / 4),
          errors,
          loading: false
        });
      }
    }

    void estimateAttachedContext();

    return () => {
      cancelled = true;
    };
  }, [props.attachedFiles]);

  function writeChatClipboard(text: string) {
    if (!text) return;

    window.atlas?.clipboard.writeText(text);

    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).catch(() => {});
    }
  }

  function copyChatMessage(text: string) {
    const selectedText = window.getSelection()?.toString().trim();
    const textToCopy = selectedText || text.trim();

    if (textToCopy) {
      writeChatClipboard(textToCopy);
    }

    setChatMenu(null);
  }

  function copyChatInputSelection() {
    const textarea = chatInputRef.current;

    if (!textarea) {
      setChatMenu(null);
      return;
    }

    const start = textarea.selectionStart ?? 0;
    const end = textarea.selectionEnd ?? start;
    const selectedText = textarea.value.slice(start, end);

    if (selectedText) {
      writeChatClipboard(selectedText);
    }

    textarea.focus();
    setChatMenu(null);
  }

  function pasteIntoChatInput() {
    const textarea = chatInputRef.current;
    const clipboardText = window.atlas?.clipboard.readText() ?? "";

    if (!textarea || !clipboardText) {
      setChatMenu(null);
      return;
    }

    const start = textarea.selectionStart ?? input.length;
    const end = textarea.selectionEnd ?? start;
    const nextInput = `${input.slice(0, start)}${clipboardText}${input.slice(end)}`;
    const nextCursor = start + clipboardText.length;

    setInput(nextInput);
    setChatMenu(null);

    window.requestAnimationFrame(() => {
      textarea.focus();
      textarea.setSelectionRange(nextCursor, nextCursor);
    });
  }

  function handleChatInputContextMenu(event: React.MouseEvent<HTMLTextAreaElement>) {
    event.preventDefault();
    event.stopPropagation();

    const textarea = event.currentTarget;

    setChatMenu({
      kind: "input",
      x: event.clientX,
      y: event.clientY,
      selectionStart: textarea.selectionStart ?? 0,
      selectionEnd: textarea.selectionEnd ?? textarea.selectionStart ?? 0
    });
  }



  function copyActionText(text: string | undefined) {
    if (!text) return;
    writeChatClipboard(text);
    setChatMenu(null);
  }

  function getActionMessage(messageId: string) {
    return messages.find((message) => message.id === messageId) ?? null;
  }

  function extensionBaseForMessage(messageId: string) {
    const message = getActionMessage(messageId);
    const folderAction = message?.actions?.find(
      (candidate) => candidate.type === "create_extension_folder" && Boolean(candidate.path)
    );

    if (folderAction?.path?.trim()) {
      return folderAction.path.trim();
    }

    for (const candidateMessage of [...messages].reverse()) {
      const latestFolderAction = [...(candidateMessage.actions ?? [])]
        .reverse()
        .find(
          (candidate) => candidate.type === "create_extension_folder" && Boolean(candidate.path)
        );

      if (latestFolderAction?.path?.trim()) {
        return latestFolderAction.path.trim();
      }
    }

    for (const candidateMessage of [...messages].reverse()) {
      const latestWriteAction = [...(candidateMessage.actions ?? [])]
        .reverse()
        .find(
          (candidate) =>
            candidate.type === "write_extension_file" &&
            Boolean(candidate.path) &&
            (candidate.path ?? "").split("/").filter(Boolean).length >= 2
        );

      if (latestWriteAction?.path?.trim()) {
        return latestWriteAction.path.trim().split("/").filter(Boolean)[0] ?? "";
      }
    }

    return "";
  }

  function pathLooksLikeExtensionFile(pathValue: string) {
    const value = pathValue.trim().replace(/\\/g, "/");

    return (
      value === "src" ||
      value === "manifest.json" ||
      value === "README.md" ||
      value.includes(".atlas-studio/extensions") ||
      value.startsWith("~/") ||
      value.startsWith("/home/") ||
      value.startsWith("manifest.json") ||
      value.startsWith("README") ||
      value.startsWith("src/") ||
      value.endsWith("/manifest.json") ||
      value.endsWith("/README.md") ||
      value.includes("/src/")
    );
  }

  function resolveExtensionWritePath(messageId: string, rawPath: string) {
    const cleanPath = rawPath.trim().replace(/\\/g, "/").replace(/^\.\//, "");

    if (!cleanPath) {
      return "";
    }

    if (
      cleanPath.includes(".atlas-studio/extensions") ||
      cleanPath.startsWith("~/") ||
      cleanPath.startsWith("/home/")
    ) {
      return cleanPath;
    }

    const base = extensionBaseForMessage(messageId);

    if (!base) {
      return cleanPath;
    }

    const firstSegment = cleanPath.split("/").filter(Boolean)[0] ?? "";
    const baseLastSegment = base.split("/").filter(Boolean).pop() ?? base;

    if (firstSegment === baseLastSegment || cleanPath.startsWith(`${base}/`)) {
      return cleanPath;
    }

    return `${base.replace(/\/+$/g, "")}/${cleanPath}`;
  }
  async function buildContextBlock() {
    if (props.attachedFiles.length === 0) {
      return "";
    }

    const chunks: string[] = [];

    for (const file of props.attachedFiles) {
      if (file.path.startsWith("untitled://")) {
        chunks.push(
          `File: ${file.name}
Path: ${file.path}
Note: This file is unsaved and has no disk content available yet.`
        );
        continue;
      }

      const result = await window.atlas?.workspace.readFile(file.path);

      if (!result) {
        chunks.push(
          `File: ${file.name}
Path: ${file.path}
Error: Atlas file API is not available.`
        );
        continue;
      }

      if (!result.ok) {
        chunks.push(
          `File: ${file.name}
Path: ${file.path}
Error: ${result.error}`
        );
        continue;
      }

      const content =
        result.content.length > MAX_CHAT_CONTEXT_FILE_CHARS
          ? `${result.content.slice(0, MAX_CHAT_CONTEXT_FILE_CHARS)}

[File truncated for chat context]`
          : result.content;

      chunks.push(
        `File: ${result.name}
Path: ${result.path}
\`\`\`
${content}
\`\`\``
      );
    }

    return chunks.join("\n\n---\n\n");
  }

  function updateActionStatus(
    messageId: string,
    actionId: string,
    status: AtlasProposedActionStatus,
    error: string | null = null
  ) {
    setMessages((current) =>
      current.map((message) => {
        if (message.id !== messageId || !message.actions) {
          return message;
        }

        return {
          ...message,
          actions: message.actions.map((action) =>
            action.id === actionId
              ? {
                  ...action,
                  status,
                  error
                }
              : action
          )
        };
      })
    );
  }

  async function applyAction(
    messageId: string,
    action: AtlasProposedAction,
    options: { skipRiskConfirm?: boolean } = {}
  ) {
    if (action.status !== "pending") {
      return;
    }

    try {
      if (action.type === "create_workspace") {
        if (!action.path) {
          throw new Error("Create workspace action has no path.");
        }

        const result = await window.atlas?.workspace.createWorkspaceFolder(action.path);

        if (!result) {
          throw new Error("Create workspace API is not available. Rebuild Electron.");
        }

        if (!result.ok) {
          throw new Error(result.error);
        }

        await props.onRefreshWorkspace();
        updateActionStatus(messageId, action.id, "applied");
        return;
      }

      if (action.type === "create_folder") {
        if (!action.path) {
          throw new Error("Create folder action has no path.");
        }

        const extensionBase = extensionBaseForMessage(messageId);

        if (extensionBase && pathLooksLikeExtensionFile(action.path)) {
          const extensionPath = resolveExtensionWritePath(messageId, action.path);
          const result = await window.atlas?.extensions.createGeneratedFolder(extensionPath);

          if (!result) {
            throw new Error("Create extension folder API is not available. Rebuild Electron.");
          }

          if (!result.ok) {
            throw new Error(result.error);
          }

          await props.onRefreshExtensions();
          updateActionStatus(messageId, action.id, "applied");
          return;
        }

        if (!props.workspace) {
          throw new Error("No workspace is open. For extension files, ask Atlas to create or use an extension folder first.");
        }

        const result = await window.atlas?.workspace.createFolderPath(action.path);

        if (!result) {
          throw new Error("Create folder API is not available. Rebuild Electron.");
        }

        if (!result.ok) {
          throw new Error(result.error);
        }

        await props.onRefreshWorkspace();
        updateActionStatus(messageId, action.id, "applied");
        return;
      }

      if (action.type === "create_extension_folder") {
        if (!action.path) {
          throw new Error("Create extension folder action has no folder name.");
        }

        const result = await window.atlas?.extensions.createGeneratedFolder(action.path);

        if (!result) {
          throw new Error("Create extension folder API is not available. Rebuild Electron.");
        }

        if (!result.ok) {
          throw new Error(result.error);
        }

        await props.onRefreshExtensions();
        updateActionStatus(messageId, action.id, "applied");
        return;
      }

      if (action.type === "write_extension_file") {
        if (!action.path) {
          throw new Error("Write extension file action has no path.");
        }

        const result = await window.atlas?.extensions.writeGeneratedFile({
          path: action.path,
          content: action.content ?? ""
        });

        if (!result) {
          throw new Error("Write extension file API is not available. Rebuild Electron.");
        }

        if (!result.ok) {
          throw new Error(result.error);
        }

        await props.onRefreshExtensions();
        updateActionStatus(messageId, action.id, "applied");
        return;
      }

      if (action.type === "write_file") {
        if (!action.path) {
          throw new Error("Write file action has no path.");
        }

        const extensionBase = extensionBaseForMessage(messageId);

        if (extensionBase && pathLooksLikeExtensionFile(action.path)) {
          const extensionPath = resolveExtensionWritePath(messageId, action.path);
          const result = await window.atlas?.extensions.writeGeneratedFile({
            path: extensionPath,
            content: action.content ?? ""
          });

          if (!result) {
            throw new Error("Extension write API is not available. Rebuild Electron.");
          }

          if (!result.ok) {
            throw new Error(result.error);
          }

          await props.onRefreshExtensions();
          updateActionStatus(messageId, action.id, "applied");
          return;
        }

        if (!props.workspace) {
          const extensionBase = extensionBaseForMessage(messageId);

          if (extensionBase && pathLooksLikeExtensionFile(action.path)) {
            const extensionPath = resolveExtensionWritePath(messageId, action.path);
            const extensionResult = await window.atlas?.extensions.writeGeneratedFile({
              path: extensionPath,
              content: action.content ?? ""
            });

            if (!extensionResult) {
              throw new Error("Extension write API is not available. Rebuild Electron.");
            }

            if (!extensionResult.ok) {
              throw new Error(extensionResult.error);
            }

            await props.onRefreshExtensions();
            updateActionStatus(messageId, action.id, "applied");
            return;
          }

          throw new Error("No workspace is open. For extension files, ask Atlas to create or use an extension folder first.");
        }

        const result = await window.atlas?.workspace.writeGeneratedFile({
          path: action.path,
          content: action.content ?? ""
        });

        if (!result) {
          throw new Error("Write file API is not available. Rebuild Electron.");
        }

        if (!result.ok) {
          throw new Error(result.error);
        }

        const resultWithPath = result as { path?: unknown; name?: unknown };
        const cleanRelativePath = action.path.replace(/^\.?\//, "");
        const writtenPath =
          typeof resultWithPath.path === "string"
            ? resultWithPath.path
            : `${props.workspace.path.replace(/\/$/, "")}/${cleanRelativePath}`;
        const writtenName =
          typeof resultWithPath.name === "string"
            ? resultWithPath.name
            : writtenPath.split("/").pop() ?? cleanRelativePath.split("/").pop() ?? "updated-file";

        await props.onRefreshWorkspace();

        window.dispatchEvent(
          new CustomEvent("atlas:open-written-file", {
            detail: {
              path: writtenPath,
              name: writtenName
            }
          })
        );

        updateActionStatus(messageId, action.id, "applied");
        return;
      }

      if (action.type === "run_terminal") {
        if (!action.command) {
          throw new Error("Terminal action has no command.");
        }

        if (!options.skipRiskConfirm && isRiskyTerminalCommand(action.command)) {
          const confirmed = window.confirm(
            `This command may be risky. Run it anyway?\n\n${action.command}`
          );

          if (!confirmed) {
            updateActionStatus(messageId, action.id, "rejected");
            return;
          }
        }

        props.onRunTerminalCommand(action.command);
        updateActionStatus(messageId, action.id, "applied");
      }
    } catch (error) {
      updateActionStatus(
        messageId,
        action.id,
        "error",
        error instanceof Error ? error.message : "Action failed."
      );
    }
  }

  function rejectAction(messageId: string, action: AtlasProposedAction) {
    updateActionStatus(messageId, action.id, "rejected");
  }

  function pendingActions(actions: AtlasProposedAction[] | undefined) {
    return (actions ?? []).filter((action) => action.status === "pending");
  }

  function riskyPendingCommands(actions: AtlasProposedAction[] | undefined) {
    return pendingActions(actions).filter(
      (action) =>
        action.type === "run_terminal" &&
        Boolean(action.command) &&
        isRiskyTerminalCommand(action.command ?? "")
    );
  }

  async function applyPendingActions(
    messageId: string,
    actions: AtlasProposedAction[] | undefined
  ) {
    const pending = pendingActions(actions);

    if (pending.length === 0) {
      return;
    }

    const riskyCommands = riskyPendingCommands(actions);

    if (riskyCommands.length > 0) {
      const confirmed = window.confirm(
        `This will run ${riskyCommands.length} risky terminal command${
          riskyCommands.length === 1 ? "" : "s"
        }. Continue?\n\n${riskyCommands
          .map((action) => action.command ?? "")
          .join("\n")}`
      );

      if (!confirmed) {
        return;
      }
    }

    for (const action of pending) {
      await applyAction(messageId, action, {
        skipRiskConfirm: riskyCommands.some((item) => item.id === action.id)
      });
    }
  }

  function rejectPendingActions(
    messageId: string,
    actions: AtlasProposedAction[] | undefined
  ) {
    for (const action of pendingActions(actions)) {
      updateActionStatus(messageId, action.id, "rejected");
    }
  }

  async function sendMessage() {
    const text = input.trim();

    if (!text || sending) {
      return;
    }

    if (!modelReady) {
      setChatError("Load a GGUF model first. Model server is not running.");
      return;
    }

    const userMessage: UiChatMessage = {
      id: `user-${Date.now()}`,
      role: "user",
      content: text,
      createdAt: Date.now()
    };

    const previousMessages = messages;

    setMessages((current) => [...current, userMessage]);
    setInput("");
    setSending(true);
    setChatError(null);

    try {
      const contextBlock = await buildContextBlock();
      const systemContent = contextBlock
        ? `You are Atlas Studio's local AI assistant. Answer clearly and use the attached project context when relevant. When attached files are provided, treat them as the source of truth for code questions.

You can propose project actions, but you must never say they were applied. Atlas Studio will show action cards and the user must approve them. Always write one short normal sentence before any action blocks. If the user asks for a file, you must include a write_file atlas-action with complete content; do not only create the parent folder. For multi-step work, propose all related actions in order so Atlas can show Apply All.

When attached context files are provided and the user asks you to fix, improve, refactor, update, add to, or edit one of those files, you should propose a write_file action for the exact attached file path shown in the context. Include the full replacement file content, not a partial diff. If the user asks for a new supporting file based on context, propose the needed create_folder and write_file actions using paths relative to the open workspace root.

For code actions, generate complete valid source files. For .tsx React files, use valid TypeScript/JSX, export a usable component, do not wrap file content in markdown, and keep imports minimal. Prefer simple working code over clever code. For TypeScript utility files, preserve exported function names unless the user asks to rename them. If improving an attached file, keep the API compatible unless the user asks for a breaking change.

When the user asks you to create folders, create files, edit files, or run terminal commands, include one separate fenced block per action using this exact format.

When the user asks you to create an Atlas Studio extension, do not use workspace write_file actions. Use create_extension_folder and write_extension_file actions. Extension paths are relative to ~/.atlas-studio/extensions. First create the extension folder using a safe slug folder name such as markdown-formatter. Then write files using paths that include that folder, for example markdown-formatter/manifest.json, markdown-formatter/README.md, and markdown-formatter/src/index.js. Every extension must include manifest.json, README.md, and a simple main file such as src/index.js or src/index.ts. New AI-generated extensions must be valid but should remain disabled until the user enables them from the Extensions panel.

\`\`\`atlas-action
type: create_workspace
path: atlas-demo
description: Create and open a new workspace folder under the user home folder
\`\`\`

\`\`\`atlas-action
type: create_folder
path: src/components
description: Create the components folder inside the open workspace
\`\`\`

\`\`\`atlas-action
type: write_file
path: src/components/Button.tsx
description: Create Button.tsx
content:
export default function Button() {
  return <button type="button">Click me</button>;
}
\`\`\`

\`\`\`atlas-action
type: run_terminal
description: List the current folder
command:
ls
\`\`\`

Do not use JSON action blocks. Do not wrap file content in markdown fences inside the content section. For write_file and write_extension_file actions, the content section is mandatory and must contain the complete file contents. If no workspace is open and the user asks to create a project/workspace from scratch, first propose a create_workspace action using a simple folder name such as "atlas-demo". After that, use relative paths from that new workspace root for file and folder actions. When a workspace is already open, use relative paths from the workspace root. Keep terminal commands exact and minimal.

Attached context files:

${contextBlock}`
        : `You are Atlas Studio's local AI assistant. Answer clearly and be practical.

You can propose project actions, but you must never say they were applied. Atlas Studio will show action cards and the user must approve them. Always write one short normal sentence before any action blocks. If the user asks for a file, you must include a write_file atlas-action with complete content; do not only create the parent folder. For multi-step work, propose all related actions in order so Atlas can show Apply All.

When attached context files are provided and the user asks you to fix, improve, refactor, update, add to, or edit one of those files, you should propose a write_file action for the exact attached file path shown in the context. Include the full replacement file content, not a partial diff. If the user asks for a new supporting file based on context, propose the needed create_folder and write_file actions using paths relative to the open workspace root.

For code actions, generate complete valid source files. For .tsx React files, use valid TypeScript/JSX, export a usable component, do not wrap file content in markdown, and keep imports minimal. Prefer simple working code over clever code. For TypeScript utility files, preserve exported function names unless the user asks to rename them. If improving an attached file, keep the API compatible unless the user asks for a breaking change.

When the user asks you to create folders, create files, edit files, or run terminal commands, include one separate fenced block per action using this exact format.

When the user asks you to create an Atlas Studio extension, do not use workspace write_file actions. Use create_extension_folder and write_extension_file actions. Extension paths are relative to ~/.atlas-studio/extensions. First create the extension folder using a safe slug folder name such as markdown-formatter. Then write files using paths that include that folder, for example markdown-formatter/manifest.json, markdown-formatter/README.md, and markdown-formatter/src/index.js. Every extension must include manifest.json, README.md, and a simple main file such as src/index.js or src/index.ts. New AI-generated extensions must be valid but should remain disabled until the user enables them from the Extensions panel.

\`\`\`atlas-action
type: create_workspace
path: atlas-demo
description: Create and open a new workspace folder under the user home folder
\`\`\`

\`\`\`atlas-action
type: create_folder
path: src/components
description: Create the components folder inside the open workspace
\`\`\`

\`\`\`atlas-action
type: write_file
path: src/components/Button.tsx
description: Create Button.tsx
content:
export default function Button() {
  return <button type="button">Click me</button>;
}
\`\`\`

\`\`\`atlas-action
type: run_terminal
description: List the current folder
command:
ls
\`\`\`

Do not use JSON action blocks. Do not wrap file content in markdown fences inside the content section. For write_file and write_extension_file actions, the content section is mandatory and must contain the complete file contents. If no workspace is open and the user asks to create a project/workspace from scratch, first propose a create_workspace action using a simple folder name such as "atlas-demo". After that, use relative paths from that new workspace root for file and folder actions. When a workspace is already open, use relative paths from the workspace root. Keep terminal commands exact and minimal.`;

      const apiMessages: ChatApiMessage[] = [
        {
          role: "system",
          content: systemContent
        },
        ...previousMessages.slice(-12).map((message) => ({
          role: message.role,
          content: message.content
        })),
        {
          role: "user",
          content: text
        }
      ];

      const result = await window.atlas?.chat.send({
        messages: apiMessages,
        temperature: 0.7,
        maxTokens: 1536
      });

      if (!result) {
        throw new Error("Chat API is not available. Check preload.ts and rebuild Electron.");
      }

      if (!result.ok) {
        throw new Error(result.error);
      }

      const proposedActions = parseAtlasActions(result.content);
      const assistantText = stripAtlasActionBlocks(result.content);

      const assistantMessage: UiChatMessage = {
        id: `assistant-${Date.now()}`,
        role: "assistant",
        content:
          assistantText ||
          (proposedActions.length > 0
            ? "I prepared proposed actions for approval. Review them below before applying."
            : result.content.trim() ||
              "The local model returned an empty response for this request. Try asking for the file in smaller steps."),
        actions: proposedActions,
        createdAt: Date.now()
      };

      setMessages((current) => [...current, assistantMessage]);
    } catch (error) {
      const errorText = error instanceof Error ? error.message : "Chat request failed.";
      setChatError(errorText);

      setMessages((current) => [
        ...current,
        {
          id: `assistant-error-${Date.now()}`,
          role: "assistant",
          content: `Chat error: ${errorText}`,
          createdAt: Date.now()
        }
      ]);
    } finally {
      setSending(false);
    }
  }

  function clearChat() {
    persistedAtlasChatMessages = [];
    persistedAtlasChatInput = "";
    persistedAtlasChatError = null;
    setMessages([]);
    setInput("");
    setChatError(null);
  }

  return (
    <div
      className="right-content chat-panel-content"
      onMouseDown={() => {
        if (chatMenu) {
          setChatMenu(null);
        }
      }}
    >
      <div className="section-label">Chat</div>

      <div className="chat-model-status-card">
        <div>
          <strong>{modelReady ? "Local model ready" : "Model not running"}</strong>
          <span>{props.modelState.modelName ?? "No GGUF loaded"}</span>
        </div>
        <span className={modelReady ? "chat-ready-dot running" : "chat-ready-dot"} />
      </div>

      <div className="chat-context-strip context-aware-strip">
        <div className="chat-context-summary-line">
          <span>
            {contextFileCount} attached context file{contextFileCount === 1 ? "" : "s"}
            {contextFileCount > 0 && (
              <>
                {" · "}
                {contextEstimate.loading
                  ? "estimating context"
                  : `${contextEstimate.tokens.toLocaleString()} est. tokens`}
              </>
            )}
          </span>

          {contextEstimate.errors > 0 && (
            <span className="chat-context-warning">
              {contextEstimate.errors} unreadable
            </span>
          )}

          {contextEstimate.tokens > LARGE_CONTEXT_TOKEN_WARNING && (
            <span className="chat-context-warning">Large context</span>
          )}
        </div>

        {props.attachedFiles.length > 0 && (
          <>
            <div className="chat-context-files">
              {props.attachedFiles.slice(0, 4).map((file) => (
                <button
                  key={file.path}
                  title={file.path}
                  onClick={() => props.onOpenAttachedFile(file)}
                >
                  {file.name}
                </button>
              ))}
              {props.attachedFiles.length > 4 && (
                <span>+{props.attachedFiles.length - 4} more</span>
              )}
            </div>

            <div className="chat-context-action-hint">
              Attached files can be used for approved edit actions.
            </div>
          </>
        )}
      </div>

      <div className="chat-message-list">
        {messages.length === 0 ? (
          <div className="chat-empty real-chat-empty">
            <h3>Ask your local model</h3>
            <p>Load a GGUF model, attach context files if needed, then send a message.</p>
            <p>For project changes, Atlas Studio will show action cards for approval before anything is applied.</p>
          </div>
        ) : (
          messages.map((message) => (
            <div key={message.id} className={`chat-message ${message.role}`}>
              <div className="chat-message-role chat-message-role-row">
                <span>{message.role === "user" ? "You" : "Atlas AI"}</span>
                <button
                  type="button"
                  className="chat-inline-copy-button"
                  title="Copy message"
                  onClick={() => copyChatMessage(message.content)}
                >
                  Copy
                </button>
              </div>
              <div
                className="chat-message-bubble"
                title="Right-click for Copy"
                onContextMenu={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  setChatMenu({
                    kind: "message",
                    x: event.clientX,
                    y: event.clientY,
                    text: message.content
                  });
                }}
              >
                {message.content}
              </div>

              {message.actions && message.actions.length > 0 && (() => {
                const pendingCount = pendingActions(message.actions).length;
                const riskyCount = riskyPendingCommands(message.actions).length;

                return (
                  <div className="atlas-action-list">
                    <div className="atlas-action-toolbar">
                      <div>
                        <strong>{message.actions.length} proposed action{message.actions.length === 1 ? "" : "s"}</strong>
                        <span>
                          {pendingCount} pending
                          {riskyCount > 0 ? ` · ${riskyCount} risky` : ""}
                        </span>
                      </div>

                      <div className="atlas-action-toolbar-buttons">
                        <button
                          className="primary"
                          disabled={pendingCount === 0}
                          onClick={() => void applyPendingActions(message.id, message.actions)}
                        >
                          Apply All
                        </button>
                        <button
                          disabled={pendingCount === 0}
                          onClick={() => rejectPendingActions(message.id, message.actions)}
                        >
                          Reject Pending
                        </button>
                      </div>
                    </div>

                    {message.actions.map((action, index) => (
                      <div key={action.id} className={`atlas-action-card ${action.status}`}>
                        <div className="atlas-action-head">
                          <strong>
                            {index + 1}. {actionTypeLabel(action)}
                          </strong>
                          <span>{action.status}</span>
                        </div>

                        {action.description && <p>{action.description}</p>}

                        <code>{actionTargetLabel(action)}</code>

                        {(action.type === "write_file" || action.type === "write_extension_file") && (
                          <>
                            <small>
                              {(action.content ?? "").length.toLocaleString()} characters will be written.
                            </small>

                            {action.content && (
                              <div className="atlas-action-copy-row">
                                <button
                                  type="button"
                                  onClick={() => copyActionText(action.content)}
                                >
                                  Copy file content
                                </button>
                              </div>
                            )}

                            {action.content && (
                              <details className="atlas-action-preview">
                                <summary>Preview file content</summary>
                                <pre
                                  onContextMenu={(event) => {
                                    event.preventDefault();
                                    event.stopPropagation();
                                    copyActionText(action.content);
                                  }}
                                >
                                  {action.content}
                                </pre>
                              </details>
                            )}
                          </>
                        )}

                        {action.type === "run_terminal" && action.command && (
                          <div className="atlas-action-copy-row">
                            <button
                              type="button"
                              onClick={() => copyActionText(action.command)}
                            >
                              Copy command
                            </button>
                          </div>
                        )}

                        {action.type === "run_terminal" && action.command && (
                          <details className="atlas-action-preview">
                            <summary>Preview terminal command</summary>
                            <pre
                              onContextMenu={(event) => {
                                event.preventDefault();
                                event.stopPropagation();
                                copyActionText(action.command);
                              }}
                            >
                              {action.command}
                            </pre>
                          </details>
                        )}

                        {action.type === "run_terminal" && action.command && isRiskyTerminalCommand(action.command) && (
                          <small className="atlas-action-warning">Risky command. Extra confirmation required.</small>
                        )}

                        {action.error && <small className="atlas-action-error">{action.error}</small>}

                        <div className="atlas-action-buttons">
                          <button
                            className="primary"
                            disabled={action.status !== "pending"}
                            onClick={() => void applyAction(message.id, action)}
                          >
                            {action.type === "run_terminal" ? "Run" : "Apply"}
                          </button>
                          <button
                            disabled={action.status !== "pending"}
                            onClick={() => rejectAction(message.id, action)}
                          >
                            Reject
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                );
              })()}
            </div>
          ))
        )}

        {sending && (
          <div className="chat-message assistant">
            <div className="chat-message-role">Atlas AI</div>
            <div className="chat-message-bubble typing">Thinking…</div>
          </div>
        )}

        <div ref={bottomRef} />
      </div>

      {chatError && <div className="chat-error-box">{chatError}</div>}

      {chatMenu && (
        <div
          className="atlas-context-menu"
          style={{ left: chatMenu.x, top: chatMenu.y }}
          onMouseDown={(event) => {
            event.preventDefault();
            event.stopPropagation();
          }}
        >
          {chatMenu.kind === "message" ? (
            <button type="button" onClick={() => copyChatMessage(chatMenu.text)}>Copy</button>
          ) : (
            <>
              <button type="button" onClick={copyChatInputSelection}>Copy</button>
              <div className="menu-separator" />
              <button type="button" onClick={pasteIntoChatInput}>Paste</button>
            </>
          )}
        </div>
      )}

      <div className="chat-input-area">
        <textarea
          ref={chatInputRef}
          value={input}
          placeholder={
            modelReady
              ? "Ask the loaded local model..."
              : "Load a GGUF model first..."
          }
          disabled={sending}
          onChange={(event) => setInput(event.target.value)}
          onContextMenu={handleChatInputContextMenu}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              void sendMessage();
            }
          }}
        />

        <div className="chat-input-actions">
          <button onClick={clearChat} disabled={messages.length === 0 || sending}>
            Clear
          </button>
          <button className="primary" onClick={() => void sendMessage()} disabled={!input.trim() || sending || !modelReady}>
            {sending ? "Sending" : "Send"}
          </button>
        </div>
      </div>
    </div>
  );
}

function NameDialog(props: {
  title: string;
  defaultName: string;
  actionLabel?: string;
  onCancel: () => void;
  onConfirm: (name: string) => void;
}) {
  const [name, setName] = useState(props.defaultName);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  function submit() {
    const cleanName = name.trim();
    if (!cleanName) return;
    props.onConfirm(cleanName);
  }

  return (
    <div
      className="atlas-modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          props.onCancel();
        }
      }}
    >
      <div className="atlas-name-dialog glass" role="dialog" aria-modal="true">
        <h2>{props.title}</h2>
        <p>Enter a name.</p>
        <input
          ref={inputRef}
          value={name}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") submit();
            if (event.key === "Escape") props.onCancel();
          }}
        />
        <div className="atlas-dialog-actions">
          <button type="button" onClick={props.onCancel}>Cancel</button>
          <button type="button" className="primary" onClick={submit}>
            {props.actionLabel ?? "Create"}
          </button>
        </div>
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);