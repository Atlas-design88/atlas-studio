import { app, BrowserWindow, dialog, ipcMain, shell } from "electron";
/*
  Linux AppImage launch fix.

  Some Linux systems reject Electron's chrome-sandbox inside AppImage mounts.
  Disable the setuid sandbox for Linux desktop builds so the AppImage opens
  normally when users double-click or run it from terminal.
*/
if (process.platform === "linux") {
  app.commandLine.appendSwitch("no-sandbox");
  app.commandLine.appendSwitch("disable-setuid-sandbox");
}



import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";

app.commandLine.appendSwitch("disable-accelerated-video-decode");
app.commandLine.appendSwitch("disable-accelerated-video-encode");
app.commandLine.appendSwitch(
  "disable-features",
  "VaapiVideoDecoder,VaapiVideoEncoder,VaapiOnNvidiaGPUs"
);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const VITE_DEV_URL = "http://127.0.0.1:5173";
const PACKAGED_RENDERER_INDEX = path.resolve(
  __dirname,
  "../../../apps/ui/dist/index.html"
);
const TERMINAL_WORKER_PATH = path.resolve(
  __dirname,
  "../../../packages/terminal-service/dist/worker.js"
);

type FileTreeNode = {
  path: string;
  name: string;
  type: "file" | "directory";
  children?: FileTreeNode[];
};

type WorkspaceInfo = {
  path: string;
  name: string;
  children: FileTreeNode[];
};

type CreateItemArgs = {
  basePath: string;
  baseType: "file" | "directory";
  name: string;
};

type TerminalCreateArgs = {
  cwd?: string;
  cols?: number;
  rows?: number;
};

type TerminalWorkerMessage = {
  type: string;
  requestId?: string;
  sessionId?: string;
  data?: string;
  error?: string;
  exitCode?: number | null;
  signal?: string | null;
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

type ModelStartArgs = {
  modelPath?: string;
  serverPath?: string;
  port?: number;
  ctxSize?: number;
  gpuLayers?: number;
};

type ChatApiMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

type ChatSendArgs = {
  messages?: ChatApiMessage[];
  temperature?: number;
  maxTokens?: number;
};

let mainWindow: BrowserWindow | null = null;
let currentWorkspacePath: string | null = null;

const SKIP_NAMES = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  ".vite",
  ".next",
  "coverage",
  ".cache"
]);


type AtlasExtensionManifest = {
  id: string;
  name: string;
  version: string;
  description?: string;
  author?: string;
  main?: string;
  permissions?: string[];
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

type AtlasExtensionState = {
  disabled: string[];
};

const EXTENSIONS_ROOT = path.join(os.homedir(), ".atlas-studio", "extensions");
const EXTENSIONS_STATE_PATH = path.join(os.homedir(), ".atlas-studio", "extensions-state.json");

const ALLOWED_EXTENSION_PERMISSIONS = new Set([
  "workspace:read",
  "workspace:write",
  "terminal:run",
  "model:read",
  "chat:read",
  "chat:context",
  "ui:commands"
]);

const RECOMMENDED_EXTENSION_FIELDS = ["id", "name", "version", "description", "main"];

function uniqueStrings(values: string[]) {
  return [...new Set(values)].sort((a, b) => a.localeCompare(b));
}

async function ensureExtensionsRoot() {
  await fs.mkdir(EXTENSIONS_ROOT, { recursive: true });
  await fs.mkdir(path.dirname(EXTENSIONS_STATE_PATH), { recursive: true });
}

async function readExtensionState(): Promise<AtlasExtensionState> {
  try {
    const raw = await fs.readFile(EXTENSIONS_STATE_PATH, "utf8");
    const parsed = JSON.parse(raw) as Partial<AtlasExtensionState>;

    return {
      disabled: Array.isArray(parsed.disabled)
        ? parsed.disabled.filter((item): item is string => typeof item === "string")
        : []
    };
  } catch {
    return { disabled: [] };
  }
}

async function writeExtensionState(state: AtlasExtensionState) {
  await ensureExtensionsRoot();
  await fs.writeFile(EXTENSIONS_STATE_PATH, JSON.stringify(state, null, 2), "utf8");
}

function validateExtensionManifest(
  value: unknown,
  extensionPath: string
): { manifest: AtlasExtensionManifest; validation: AtlasExtensionValidation } {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!value || typeof value !== "object") {
    throw new Error("manifest.json must contain an object.");
  }

  const manifest = value as Partial<AtlasExtensionManifest>;

  const id = typeof manifest.id === "string" ? manifest.id.trim() : "";
  const name = typeof manifest.name === "string" ? manifest.name.trim() : "";
  const version = typeof manifest.version === "string" ? manifest.version.trim() : "";
  const description = typeof manifest.description === "string" ? manifest.description.trim() : "";
  const author = typeof manifest.author === "string" ? manifest.author.trim() : "";
  const main = typeof manifest.main === "string" ? manifest.main.trim() : "";

  if (!id) {
    errors.push("manifest.id is required.");
  } else if (!/^[a-z0-9][a-z0-9._-]*$/i.test(id)) {
    errors.push("manifest.id may only contain letters, numbers, dots, dashes, and underscores.");
  } else if (id.length > 80) {
    errors.push("manifest.id must be 80 characters or less.");
  }

  if (!name) {
    errors.push("manifest.name is required.");
  }

  if (!version) {
    errors.push("manifest.version is required.");
  } else if (!/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(version)) {
    warnings.push("manifest.version should use semver, for example 0.1.0.");
  }

  for (const field of RECOMMENDED_EXTENSION_FIELDS) {
    if (!(field in manifest)) {
      warnings.push(`Recommended field missing: ${field}.`);
    }
  }

  if (main) {
    if (path.isAbsolute(main)) {
      errors.push("manifest.main must be a relative path inside the extension folder.");
    }

    const resolvedMain = path.resolve(extensionPath, main);
    const resolvedExtensionPath = path.resolve(extensionPath);

    if (resolvedMain !== resolvedExtensionPath && !resolvedMain.startsWith(resolvedExtensionPath + path.sep)) {
      errors.push("manifest.main must not escape the extension folder.");
    }
  } else {
    warnings.push("manifest.main is not set. This extension cannot run code yet.");
  }

  const permissions = Array.isArray(manifest.permissions)
    ? manifest.permissions.filter((permission): permission is string => typeof permission === "string")
    : [];

  const invalidPermissions = uniqueStrings(
    permissions.filter((permission) => !ALLOWED_EXTENSION_PERMISSIONS.has(permission))
  );

  if (invalidPermissions.length > 0) {
    errors.push(`Unknown permission(s): ${invalidPermissions.join(", ")}.`);
  }

  const duplicatePermissions = uniqueStrings(
    permissions.filter((permission, index) => permissions.indexOf(permission) !== index)
  );

  if (duplicatePermissions.length > 0) {
    warnings.push(`Duplicate permission(s): ${duplicatePermissions.join(", ")}.`);
  }

  let contributes: AtlasExtensionManifest["contributes"] = undefined;

  if (manifest.contributes && typeof manifest.contributes === "object") {
    contributes = {};
    const rawContributes = manifest.contributes as NonNullable<AtlasExtensionManifest["contributes"]>;

    if (Array.isArray(rawContributes.commands)) {
      const commands = rawContributes.commands
        .filter((command) => command && typeof command === "object")
        .map((command) => ({
          id: typeof command.id === "string" ? command.id.trim() : "",
          title: typeof command.title === "string" ? command.title.trim() : ""
        }));

      const commandIds = commands.map((command) => command.id).filter(Boolean);
      const duplicateCommandIds = uniqueStrings(
        commandIds.filter((commandId, index) => commandIds.indexOf(commandId) !== index)
      );

      for (const command of commands) {
        if (!command.id) {
          errors.push("contributes.commands item is missing id.");
        } else if (!/^[a-z0-9][a-z0-9._-]*$/i.test(command.id)) {
          errors.push(`Command id is invalid: ${command.id}.`);
        }

        if (!command.title) {
          errors.push(`Command ${command.id || "<missing id>"} is missing title.`);
        }
      }

      if (duplicateCommandIds.length > 0) {
        errors.push(`Duplicate command id(s): ${duplicateCommandIds.join(", ")}.`);
      }

      if (commands.length > 0 && !permissions.includes("ui:commands")) {
        warnings.push("contributes.commands is declared but ui:commands permission is not requested.");
      }

      contributes.commands = commands;
    }
  }

  const normalizedManifest: AtlasExtensionManifest = {
    id: id || path.basename(extensionPath),
    name: name || path.basename(extensionPath),
    version: version || "0.0.0",
    description,
    author,
    main,
    permissions: uniqueStrings(permissions),
    contributes
  };

  return {
    manifest: normalizedManifest,
    validation: {
      valid: errors.length === 0,
      errors,
      warnings
    }
  };
}

async function listAtlasExtensions() {
  await ensureExtensionsRoot();

  const state = await readExtensionState();
  const entries = await fs.readdir(EXTENSIONS_ROOT, { withFileTypes: true });
  const extensions = [] as Array<{
    id: string;
    path: string;
    enabled: boolean;
    manifest: AtlasExtensionManifest;
    validation: AtlasExtensionValidation;
    error?: string | null;
  }>;

  const seenIds = new Map<string, string>();

  const reservedExtensionRootFolders = new Set(["examples", ".state", ".cache", ".tmp"]);

  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory()) continue;
    if (reservedExtensionRootFolders.has(entry.name)) continue;

    const extensionPath = path.join(EXTENSIONS_ROOT, entry.name);
    const manifestPath = path.join(extensionPath, "manifest.json");

    try {
      const raw = await fs.readFile(manifestPath, "utf8");
      const { manifest, validation } = validateExtensionManifest(JSON.parse(raw), extensionPath);
      const errors = [...validation.errors];
      const warnings = [...validation.warnings];

      if (seenIds.has(manifest.id)) {
        errors.push(`Duplicate manifest.id also used by ${seenIds.get(manifest.id)}.`);
      } else {
        seenIds.set(manifest.id, entry.name);
      }

      const validated = {
        valid: errors.length === 0,
        errors,
        warnings
      };

      extensions.push({
        id: manifest.id,
        path: extensionPath,
        enabled: validated.valid && !state.disabled.includes(manifest.id),
        manifest,
        validation: validated,
        error: validated.valid ? null : errors.join(" ")
      });
    } catch (error) {
      const fallbackId = entry.name;
      const message = error instanceof Error ? error.message : "Invalid extension manifest.";

      extensions.push({
        id: fallbackId,
        path: extensionPath,
        enabled: false,
        manifest: {
          id: fallbackId,
          name: entry.name,
          version: "0.0.0",
          description: "Invalid extension manifest.",
          permissions: []
        },
        validation: {
          valid: false,
          errors: [message],
          warnings: []
        },
        error: message
      });
    }
  }

  return {
    ok: true as const,
    directory: EXTENSIONS_ROOT,
    allowedPermissions: [...ALLOWED_EXTENSION_PERMISSIONS].sort((a, b) => a.localeCompare(b)),
    extensions
  };
}



function stripGeneratedExtensionInput(input: string) {
  return input
    .replace(/\\/g, "/")
    .trim()
    .replace(/^['"`]+/, "")
    .replace(/['"`]+$/, "")
    .replace(/^extension folder:\s*/i, "")
    .replace(/^folder:\s*/i, "")
    .trim();
}

function sanitizeExtensionFolderName(name: string) {
  const raw = stripGeneratedExtensionInput(name);

  if (!raw) {
    throw new Error("Extension folder name cannot be empty.");
  }

  if (raw === "." || raw === "..") {
    throw new Error("Invalid extension folder name.");
  }

  const slug = raw
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^[._-]+/, "")
    .replace(/[._-]+$/, "");

  if (!slug) {
    throw new Error("Extension folder name cannot be converted into a safe folder name.");
  }

  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(slug)) {
    throw new Error("Extension folder name may only contain letters, numbers, dots, dashes, and underscores.");
  }

  return slug.slice(0, 96);
}

function normaliseGeneratedExtensionPathInput(input: string) {
  let normalised = stripGeneratedExtensionInput(input);

  if (!normalised) {
    return "";
  }

  const homeUnix = os.homedir().replace(/\\/g, "/");
  const rootUnix = EXTENSIONS_ROOT.replace(/\\/g, "/");

  const prefixes = [
    rootUnix,
    `${homeUnix}/.atlas-studio/extensions`,
    "~/.atlas-studio/extensions",
    ".atlas-studio/extensions",
    "atlas-studio/extensions",
    "extensions"
  ].sort((a, b) => b.length - a.length);

  let changed = true;

  while (changed) {
    changed = false;
    normalised = normalised.replace(/^\.\//, "").replace(/^\/\//, "/");

    for (const prefix of prefixes) {
      if (normalised === prefix) {
        normalised = "";
        changed = true;
        break;
      }

      if (normalised.startsWith(`${prefix}/`)) {
        normalised = normalised.slice(prefix.length + 1);
        changed = true;
        break;
      }
    }
  }

  normalised = normalised.replace(/^\.\//, "").replace(/\/+/g, "/");

  if (normalised.startsWith("/")) {
    throw new Error("Generated extension paths must be inside ~/.atlas-studio/extensions.");
  }

  return normalised;
}

function resolveGeneratedExtensionFolderName(input: string) {
  const relative = normaliseGeneratedExtensionPathInput(input);
  const parts = relative.split("/").filter(Boolean);
  const folderName = parts[0] ?? relative;

  return sanitizeExtensionFolderName(folderName);
}

function resolveExtensionGeneratedFilePath(relativeFilePath: string) {
  const normalised = normaliseGeneratedExtensionPathInput(relativeFilePath);

  if (!normalised) {
    throw new Error("Extension file path cannot be empty.");
  }

  const segments = normalised.split("/").filter(Boolean);

  if (segments.length < 2) {
    throw new Error("Extension file path must include extension folder and file name, for example markdown-formatter/manifest.json.");
  }

  if (segments.some((segment) => segment === "." || segment === "..")) {
    throw new Error("Extension file path must not contain dot-dot segments.");
  }

  const extensionFolderName = sanitizeExtensionFolderName(segments[0]);
  const fileSegments = segments.slice(1).map((segment) => segment.trim()).filter(Boolean);

  if (fileSegments.length === 0) {
    throw new Error("Extension file path must include a file name.");
  }

  if (fileSegments.some((segment) => segment.includes("/") || segment.includes("\\") || segment === "." || segment === "..")) {
    throw new Error("Extension file path contains an invalid segment.");
  }

  const targetPath = path.resolve(EXTENSIONS_ROOT, extensionFolderName, ...fileSegments);
  const resolvedRoot = path.resolve(EXTENSIONS_ROOT);

  if (!targetPath.startsWith(resolvedRoot + path.sep)) {
    throw new Error("Extension file path escapes the extensions folder.");
  }

  return {
    extensionFolderName,
    targetPath
  };
}

async function markExtensionDisabledByManifestContent(content: string) {
  try {
    const parsed = JSON.parse(content) as { id?: unknown };
    const id = typeof parsed.id === "string" ? parsed.id.trim() : "";

    if (!id) return;

    const state = await readExtensionState();
    const disabled = new Set(state.disabled);
    disabled.add(id);
    await writeExtensionState({ disabled: [...disabled].sort() });
  } catch {
    // The validator will report bad manifest JSON later. Do not fail file writes here.
  }
}

async function createGeneratedExtensionFolder(folderName: string) {
  await ensureExtensionsRoot();

  const cleanFolderName = resolveGeneratedExtensionFolderName(folderName);
  const targetPath = path.join(EXTENSIONS_ROOT, cleanFolderName);

  await fs.mkdir(targetPath, { recursive: true });

  return listAtlasExtensions();
}

async function writeGeneratedExtensionFile(args: { path: string; content: string }) {
  await ensureExtensionsRoot();

  if (!args || typeof args !== "object") {
    throw new Error("Extension file write requires arguments.");
  }

  if (typeof args.content !== "string") {
    throw new Error("Extension file content must be text.");
  }

  const { targetPath } = resolveExtensionGeneratedFilePath(args.path);

  await fs.mkdir(path.dirname(targetPath), { recursive: true });
  await fs.writeFile(targetPath, args.content, "utf8");

  if (path.basename(targetPath) === "manifest.json") {
    await markExtensionDisabledByManifestContent(args.content);
  }

  return listAtlasExtensions();
}

async function createExampleExtension() {
  await ensureExtensionsRoot();

  const examplePath = path.join(EXTENSIONS_ROOT, "atlas-example-extension");
  const srcPath = path.join(examplePath, "src");

  await fs.mkdir(srcPath, { recursive: true });

  const manifest: AtlasExtensionManifest = {
    id: "atlas.example-extension",
    name: "Atlas Example Extension",
    version: "0.1.0",
    description: "Example local extension showing the Atlas Studio manifest format and controlled API.",
    author: "Atlas Core Systems",
    main: "src/index.mjs",
    permissions: ["workspace:read", "ui:commands", "model:read"],
    contributes: {
      commands: [
        {
          id: "atlas.example.hello",
          title: "Example: Say Hello"
        }
      ]
    }
  };

  await fs.writeFile(path.join(examplePath, "manifest.json"), JSON.stringify(manifest, null, 2), "utf8");
  await fs.writeFile(
    path.join(examplePath, "README.md"),
    `# Atlas Example Extension

This is a local Atlas Studio extension using the controlled extension API.

## Command

- \`atlas.example.hello\` — shows a UI message and returns command output.

## Permissions

- \`ui:commands\` lets the command run and show UI messages.
- \`workspace:read\` lets it read workspace metadata through the controlled API.
- \`model:read\` lets it read local model server status.
`,
    "utf8"
  );
  await fs.writeFile(
    path.join(srcPath, "index.mjs"),
    `export function activate(context) {
  return {
    commands: {
      "atlas.example.hello": async function runHello() {
        const workspace = await context.api.workspace.getInfo();
        const model = context.api.model.getState();

        context.api.ui.showMessage(
          "Hello from the Atlas Example Extension API. Command: " + context.command.title
        );

        return {
          message: [
            "Hello from the Atlas Example Extension.",
            "Extension: " + context.extension.name,
            "Command: " + context.command.id,
            "Model status: " + model.status,
            workspace.ok ? "Workspace: " + workspace.workspace.name : "Workspace: none",
            "Permissions: " + context.permissions.join(", ")
          ].join("\\n")
        };
      }
    }
  };
};
`,
    "utf8"
  );

  return listAtlasExtensions();
}


async function createExtensionSdkDocs() {
  await ensureExtensionsRoot();

  const docsPath = path.join(EXTENSIONS_ROOT, "SDK.md");
  const apiPath = path.join(EXTENSIONS_ROOT, "API_REFERENCE.md");
  const guidePath = path.join(EXTENSIONS_ROOT, "README.md");
  const examplesPath = path.join(EXTENSIONS_ROOT, "examples");
  const messageExamplePath = path.join(EXTENSIONS_ROOT, "atlas-message-command-example");
  const messageExampleSrcPath = path.join(messageExamplePath, "src");

  await fs.mkdir(examplesPath, { recursive: true });
  await fs.mkdir(messageExampleSrcPath, { recursive: true });

  const guide = `# Atlas Studio Extensions

Atlas Studio extensions are local folders stored in this directory.

## Folder layout

\`\`\`text
~/.atlas-studio/extensions/
  my-extension/
    manifest.json
    README.md
    src/index.mjs

  atlas-message-command-example/
    manifest.json
    src/index.mjs

  examples/
    # Documentation-only examples. Atlas does not load this folder as an extension.
\`\`\`

## Minimum manifest

\`\`\`json
{
  "id": "my.extension",
  "name": "My Extension",
  "version": "0.1.0",
  "main": "src/index.mjs",
  "permissions": ["ui:commands"],
  "contributes": {
    "commands": [
      { "id": "my.extension.hello", "title": "Say Hello" }
    ]
  }
}
\`\`\`

## Safety model

Extensions must declare permissions before Atlas exposes API methods. Commands only run after the extension is enabled and the manifest validates.
`;

  const sdk = `# Atlas Studio Extension SDK

## Entry point

An extension exports an \`activate(context)\` function from its main file.

\`\`\`js
export function activate(context) {
  return {
    commands: {
      "my.extension.hello": async function runHello() {
        context.api.ui.showMessage("Hello from my extension");
        return { message: "Done" };
      }
    }
  };
};
\`\`\`

## Context object

\`context\` contains:

- \`context.extension.id\`
- \`context.extension.name\`
- \`context.extension.path\`
- \`context.command.id\`
- \`context.command.title\`
- \`context.permissions\`
- \`context.api\`

## Command return values

A command may return a string:

\`\`\`js
return "Finished";
\`\`\`

or an object:

\`\`\`js
return { message: "Finished" };
\`\`\`
`;

  const apiReference = `# Atlas Studio Extension API Reference

## Permissions

### ui:commands
Allows command execution and UI messages.

\`\`\`js
context.api.ui.showMessage("Hello");
\`\`\`

### workspace:read
Allows controlled workspace reads.

\`\`\`js
const info = await context.api.workspace.getInfo();
const file = await context.api.workspace.readFile("src/index.ts");
\`\`\`

### workspace:write
Allows controlled writes inside the current workspace only.

\`\`\`js
await context.api.workspace.writeFile("src/generated.ts", "export const ok = true;\\n");
\`\`\`

### terminal:run
Allows terminal command proposals only. Atlas does not run extension terminal commands silently.

\`\`\`js
context.api.terminal.proposeCommand("npm test");
\`\`\`

### model:read
Allows reading local model server state.

\`\`\`js
const state = context.api.model.getState();
\`\`\`

### chat:context / chat:read
Allows requesting a chat context summary. Full direct context access is intentionally limited.

\`\`\`js
const summary = context.api.chat.getContextSummary();
\`\`\`
`;

  const exampleManifest: AtlasExtensionManifest = {
    id: "atlas.message-command-example",
    name: "Atlas Message Command Example",
    version: "0.1.0",
    description: "Example extension created by Stage 14G SDK docs.",
    author: "Atlas Core Systems",
    main: "src/index.mjs",
    permissions: ["ui:commands", "workspace:read", "model:read"],
    contributes: {
      commands: [
        {
          id: "atlas.messageCommand.hello",
          title: "Example: Show SDK Message"
        }
      ]
    }
  };

  const exampleReadme = `# Atlas Message Command Example

This example uses the controlled Atlas extension API.

Run the command from Extensions → Command Registry after enabling the extension.
`;

  const exampleIndex = `export function activate(context) {
  return {
    commands: {
      "atlas.messageCommand.hello": async function hello() {
        const model = context.api.model.getState();
        const workspace = await context.api.workspace.getInfo();

        context.api.ui.showMessage("Atlas extension command ran successfully.");

        return {
          message: [
            "Atlas SDK example command ran successfully.",
            "Extension: " + context.extension.name,
            "Model status: " + model.status,
            workspace.ok ? "Workspace: " + workspace.workspace.name : "Workspace: none"
          ].join("\\n")
        };
      }
    }
  };
};
`;

  await fs.writeFile(guidePath, guide, "utf8");
  await fs.writeFile(docsPath, sdk, "utf8");
  await fs.writeFile(apiPath, apiReference, "utf8");
  await fs.writeFile(path.join(messageExamplePath, "manifest.json"), JSON.stringify(exampleManifest, null, 2), "utf8");
  await fs.writeFile(path.join(messageExamplePath, "README.md"), exampleReadme, "utf8");
  await fs.writeFile(path.join(messageExampleSrcPath, "index.mjs"), exampleIndex, "utf8");

  const listed = await listAtlasExtensions();

  return {
    ...listed,
    files: [
      guidePath,
      docsPath,
      apiPath,
      path.join(messageExamplePath, "manifest.json"),
      path.join(messageExamplePath, "README.md"),
      path.join(messageExampleSrcPath, "index.mjs")
    ]
  };
}


async function createMarkdownFormatterExtension() {
  await ensureExtensionsRoot();

  const formatterPath = path.join(EXTENSIONS_ROOT, "atlas-markdown-formatter");
  const formatterSrcPath = path.join(formatterPath, "src");

  await fs.mkdir(formatterSrcPath, { recursive: true });

  const manifest: AtlasExtensionManifest = {
    id: "atlas.markdown-formatter",
    name: "Atlas Markdown Formatter",
    version: "0.1.0",
    description: "Formats the active Markdown file using the controlled Atlas Studio extension API.",
    author: "Atlas Core Systems",
    main: "src/index.mjs",
    permissions: ["ui:commands", "workspace:read", "workspace:write"],
    contributes: {
      commands: [
        {
          id: "atlas.markdownFormatter.formatActive",
          title: "Markdown: Format Active File"
        }
      ]
    }
  };

  const readme = `# Atlas Markdown Formatter

This is a real Atlas Studio extension example.

## Command

- **Markdown: Format Active File**

## What it does

When a Markdown file is active in Atlas Studio, the command:

1. reads the active Markdown file through the controlled workspace API,
2. normalizes line endings,
3. trims trailing whitespace,
4. collapses excessive blank lines,
5. ensures the file ends with one newline,
6. writes the formatted content back only if it changed.

## Required permissions

- \`ui:commands\`
- \`workspace:read\`
- \`workspace:write\`
`;

  const index = `function formatMarkdown(input) {
  return String(input || "")
    .replace(/\\r\\n/g, "\\n")
    .replace(/\\r/g, "\\n")
    .split("\\n")
    .map((line) => line.replace(/[ \\t]+$/g, ""))
    .join("\\n")
    .replace(/\\n{3,}/g, "\\n\\n")
    .trimEnd() + "\\n";
}

export function activate(context) {
  return {
    commands: {
      "atlas.markdownFormatter.formatActive": async function formatActiveMarkdown() {
        const activeFile = context.api.workspace.getActiveFile();

        if (!activeFile || !activeFile.path) {
          return {
            message: "No active file is open. Open a Markdown file first."
          };
        }

        const lowerName = String(activeFile.name || activeFile.path).toLowerCase();

        if (!lowerName.endsWith(".md") && !lowerName.endsWith(".markdown")) {
          return {
            message: "Active file is not Markdown: " + (activeFile.name || activeFile.path)
          };
        }

        const file = await context.api.workspace.readFile(activeFile.path);

        if (!file.ok) {
          return {
            message: file.error || "Could not read active Markdown file."
          };
        }

        const formatted = formatMarkdown(file.content);

        if (formatted === file.content) {
          context.api.ui.showMessage("Markdown file is already formatted.");
          return {
            message: "Markdown file is already formatted: " + file.name
          };
        }

        await context.api.workspace.writeFile(file.path, formatted);
        context.api.ui.showMessage("Formatted Markdown file: " + file.name);

        return {
          message: "Formatted Markdown file: " + file.name
        };
      }
    }
  };
};
`;

  await fs.writeFile(path.join(formatterPath, "manifest.json"), JSON.stringify(manifest, null, 2), "utf8");
  await fs.writeFile(path.join(formatterPath, "README.md"), readme, "utf8");
  await fs.writeFile(path.join(formatterSrcPath, "index.mjs"), index, "utf8");

  const listed = await listAtlasExtensions();

  return {
    ...listed,
    files: [
      path.join(formatterPath, "manifest.json"),
      path.join(formatterPath, "README.md"),
      path.join(formatterSrcPath, "index.mjs")
    ]
  };
}


async function getExtensionManifestPathById(id: string): Promise<{ id: string; manifestPath: string }> {
  await ensureExtensionsRoot();
  const listed = await listAtlasExtensions();
  const target = listed.extensions.find((extension) => extension.id === id);

  if (!target) {
    throw new Error("Extension was not found.");
  }

  const resolvedExtensionPath = path.resolve(target.path);
  const resolvedRoot = path.resolve(EXTENSIONS_ROOT);

  if (resolvedExtensionPath !== resolvedRoot && !resolvedExtensionPath.startsWith(resolvedRoot + path.sep)) {
    throw new Error("Extension path is outside the extensions folder.");
  }

  return {
    id: target.id,
    manifestPath: path.join(resolvedExtensionPath, "manifest.json")
  };
}


function runPythonZipTask(script: string, args: string[]) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn("python3", ["-c", script, ...args], {
      stdio: ["ignore", "pipe", "pipe"]
    });

    let stderr = "";

    child.stderr.on("data", (data) => {
      stderr += data.toString();
    });

    child.on("error", (error) => {
      reject(error);
    });

    child.on("exit", (code) => {
      if (code === 0) {
        resolve();
        return;
      }

      reject(new Error(stderr.trim() || `Python zip task failed with code ${code}.`));
    });
  });
}

async function findManifestFiles(directoryPath: string, depth = 0): Promise<string[]> {
  if (depth > 4) {
    return [];
  }

  let entries;

  try {
    entries = await fs.readdir(directoryPath, { withFileTypes: true });
  } catch {
    return [];
  }

  const manifests: string[] = [];

  for (const entry of entries) {
    const fullPath = path.join(directoryPath, entry.name);

    if (entry.isFile() && entry.name === "manifest.json") {
      manifests.push(fullPath);
      continue;
    }

    if (entry.isDirectory()) {
      manifests.push(...(await findManifestFiles(fullPath, depth + 1)));
    }
  }

  return manifests;
}

async function installAtlasExtensionFromZip() {
  await ensureExtensionsRoot();

  if (!mainWindow) {
    throw new Error("Main window is not available.");
  }

  const selected = await dialog.showOpenDialog(mainWindow, {
    title: "Install Atlas Extension from ZIP",
    properties: ["openFile"],
    filters: [{ name: "Extension ZIP", extensions: ["zip"] }]
  });

  if (selected.canceled || selected.filePaths.length === 0) {
    throw new Error("Install cancelled.");
  }

  const zipPath = selected.filePaths[0];
  const tempDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "atlas-extension-install-"));

  try {
    const extractScript = String.raw`
import pathlib
import sys
import zipfile

zip_path = sys.argv[1]
out_dir = pathlib.Path(sys.argv[2]).resolve()

with zipfile.ZipFile(zip_path, 'r') as archive:
    for item in archive.infolist():
        name = item.filename.replace('\\', '/')
        parts = pathlib.PurePosixPath(name).parts
        if item.filename.endswith('/'):
            continue
        if not name or name.startswith('/') or '..' in parts:
            raise SystemExit(f'Unsafe zip entry: {item.filename}')
    archive.extractall(out_dir)
`;

    await runPythonZipTask(extractScript, [zipPath, tempDirectory]);

    const manifestFiles = (await findManifestFiles(tempDirectory)).sort((a, b) => a.length - b.length);

    if (manifestFiles.length === 0) {
      throw new Error("Extension ZIP does not contain a manifest.json file.");
    }

    const manifestPath = manifestFiles[0];
    const sourceDirectory = path.dirname(manifestPath);
    const rawManifest = await fs.readFile(manifestPath, "utf8");
    const parsedManifest = JSON.parse(rawManifest) as Partial<AtlasExtensionManifest>;
    const folderName = sanitizeExtensionFolderName(
      typeof parsedManifest.id === "string" && parsedManifest.id.trim()
        ? parsedManifest.id
        : path.basename(zipPath, path.extname(zipPath))
    );
    const targetDirectory = path.join(EXTENSIONS_ROOT, folderName);
    const resolvedRoot = path.resolve(EXTENSIONS_ROOT);
    const resolvedTarget = path.resolve(targetDirectory);

    if (!resolvedTarget.startsWith(resolvedRoot + path.sep)) {
      throw new Error("Resolved extension install path is outside the extensions folder.");
    }

    try {
      await fs.stat(targetDirectory);
      throw new Error(`Extension folder already exists: ${folderName}. Delete the existing extension first or change the manifest id.`);
    } catch (error) {
      if (error instanceof Error && !('code' in error)) {
        throw error;
      }
      if (typeof error === "object" && error && "code" in error && (error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw error;
      }
    }

    await fs.cp(sourceDirectory, targetDirectory, { recursive: true, errorOnExist: true });

    const listed = await listAtlasExtensions();

    return {
      ...listed,
      installedId: folderName,
      installedPath: targetDirectory
    };
  } finally {
    await fs.rm(tempDirectory, { recursive: true, force: true });
  }
}

async function installAtlasExtensionFromFolder() {
  await ensureExtensionsRoot();

  if (!mainWindow) {
    throw new Error("Main window is not available.");
  }

  const selected = await dialog.showOpenDialog(mainWindow, {
    title: "Install Atlas Extension from Folder",
    buttonLabel: "Select Extension Folder",
    properties: ["openDirectory"]
  });

  if (selected.canceled || selected.filePaths.length === 0) {
    throw new Error("Install cancelled.");
  }

  const pickedDirectory = path.resolve(selected.filePaths[0]);
  const directManifestPath = path.join(pickedDirectory, "manifest.json");
  let manifestPath = directManifestPath;

  try {
    const stat = await fs.stat(directManifestPath);
    if (!stat.isFile()) {
      throw new Error("Selected folder manifest.json is not a file.");
    }
  } catch {
    const nestedManifests = (await findManifestFiles(pickedDirectory)).sort((a, b) => a.length - b.length);

    if (nestedManifests.length === 0) {
      throw new Error("Selected folder does not contain a manifest.json file.");
    }

    manifestPath = nestedManifests[0];
  }

  const sourceDirectory = path.dirname(manifestPath);
  const rawManifest = await fs.readFile(manifestPath, "utf8");
  const parsedManifest = JSON.parse(rawManifest) as Partial<AtlasExtensionManifest>;
  const folderName = sanitizeExtensionFolderName(
    typeof parsedManifest.id === "string" && parsedManifest.id.trim()
      ? parsedManifest.id
      : path.basename(sourceDirectory)
  );

  const targetDirectory = path.join(EXTENSIONS_ROOT, folderName);
  const resolvedRoot = path.resolve(EXTENSIONS_ROOT);
  const resolvedSource = path.resolve(sourceDirectory);
  const resolvedTarget = path.resolve(targetDirectory);

  if (!resolvedTarget.startsWith(resolvedRoot + path.sep)) {
    throw new Error("Resolved extension install path is outside the extensions folder.");
  }

  // If the user selected an extension already inside the Atlas extensions folder,
  // do not copy it into itself. Just validate and return it as installed.
  if (resolvedSource === resolvedTarget) {
    const listed = await listAtlasExtensions();
    return {
      ...listed,
      installedId: folderName,
      installedPath: targetDirectory
    };
  }

  try {
    await fs.stat(targetDirectory);
    throw new Error(`Extension folder already exists: ${folderName}. Delete the existing extension first or change the manifest id.`);
  } catch (error) {
    if (error instanceof Error && !("code" in error)) {
      throw error;
    }
    if (typeof error === "object" && error && "code" in error && (error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
  }

  await fs.cp(sourceDirectory, targetDirectory, {
    recursive: true,
    errorOnExist: true,
    filter: (source) => {
      const name = path.basename(source);
      return name !== "node_modules" && name !== ".git" && name !== "dist";
    }
  });

  const listed = await listAtlasExtensions();

  return {
    ...listed,
    installedId: folderName,
    installedPath: targetDirectory
  };
}

async function exportAtlasExtensionAsZip(id: string) {
  await ensureExtensionsRoot();

  if (!mainWindow) {
    throw new Error("Main window is not available.");
  }

  const target = await getExtensionManifestPathById(id);
  const extensionDirectory = path.dirname(target.manifestPath);
  const extensionFolderName = path.basename(extensionDirectory);
  const selected = await dialog.showSaveDialog(mainWindow, {
    title: "Export Atlas Extension as ZIP",
    defaultPath: path.join(os.homedir(), `${extensionFolderName}.zip`),
    filters: [{ name: "Extension ZIP", extensions: ["zip"] }]
  });

  if (selected.canceled || !selected.filePath) {
    throw new Error("Export cancelled.");
  }

  const zipPath = selected.filePath.toLowerCase().endsWith(".zip")
    ? selected.filePath
    : `${selected.filePath}.zip`;

  const exportScript = String.raw`
import pathlib
import sys
import zipfile

source_dir = pathlib.Path(sys.argv[1]).resolve()
zip_path = pathlib.Path(sys.argv[2]).resolve()
root_name = sys.argv[3]

if zip_path.exists():
    zip_path.unlink()

with zipfile.ZipFile(zip_path, 'w', compression=zipfile.ZIP_DEFLATED) as archive:
    for item in source_dir.rglob('*'):
        if item.is_dir():
            continue
        rel = item.relative_to(source_dir).as_posix()
        if rel.startswith('../') or '/..' in rel:
            raise SystemExit(f'Unsafe path while zipping: {rel}')
        archive.write(item, f'{root_name}/{rel}')
`;

  await runPythonZipTask(exportScript, [extensionDirectory, zipPath, extensionFolderName]);

  return {
    ok: true as const,
    zipPath
  };
}

class TerminalWorkerClient {
  private worker: ChildProcessWithoutNullStreams | null = null;
  private rl: readline.Interface | null = null;
  private activeSessions = new Set<string>();
  private pending = new Map<
    string,
    {
      resolve: (message: TerminalWorkerMessage) => void;
      reject: (error: Error) => void;
      timeout: NodeJS.Timeout;
    }
  >();

  private start() {
    if (this.worker) {
      return this.worker;
    }

    const worker = spawn("node", [TERMINAL_WORKER_PATH], {
      stdio: "pipe",
      env: process.env
    }) as ChildProcessWithoutNullStreams;

    this.worker = worker;

    this.rl = readline.createInterface({
      input: worker.stdout
    });

    this.rl.on("line", (line) => {
      this.handleWorkerLine(line);
    });

    worker.stderr.on("data", (data) => {
      console.error(`[terminal-worker] ${data.toString()}`);
    });

    worker.on("exit", () => {
      this.worker = null;
      this.rl?.close();
      this.rl = null;

      for (const pending of this.pending.values()) {
        clearTimeout(pending.timeout);
        pending.reject(new Error("Terminal worker exited."));
      }

      this.pending.clear();

      for (const sessionId of this.activeSessions) {
        mainWindow?.webContents.send("terminal:exit", {
          sessionId,
          exitCode: null,
          signal: null
        });
      }

      this.activeSessions.clear();
    });

    return worker;
  }

  private handleWorkerLine(line: string) {
    let message: TerminalWorkerMessage;

    try {
      message = JSON.parse(line) as TerminalWorkerMessage;
    } catch {
      console.error("[terminal-worker] Invalid JSON:", line);
      return;
    }

    if (message.requestId && this.pending.has(message.requestId)) {
      const pending = this.pending.get(message.requestId)!;
      this.pending.delete(message.requestId);
      clearTimeout(pending.timeout);

      if (message.type === "error") {
        pending.reject(new Error(message.error ?? "Terminal worker error."));
      } else {
        pending.resolve(message);
      }

      return;
    }

    if (
      message.type === "data" &&
      message.sessionId &&
      typeof message.data === "string"
    ) {
      mainWindow?.webContents.send("terminal:data", {
        sessionId: message.sessionId,
        data: message.data
      });
      return;
    }

    if (message.type === "exit" && message.sessionId) {
      this.activeSessions.delete(message.sessionId);

      mainWindow?.webContents.send("terminal:exit", {
        sessionId: message.sessionId,
        exitCode: message.exitCode ?? null,
        signal: message.signal ?? null
      });
    }
  }

  private send(message: Record<string, unknown>) {
    const worker = this.start();
    worker.stdin.write(`${JSON.stringify(message)}\n`);
  }

  private request(message: Record<string, unknown>) {
    const requestId = randomUUID();

    return new Promise<TerminalWorkerMessage>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(requestId);
        reject(new Error("Terminal worker request timed out."));
      }, 5000);

      this.pending.set(requestId, {
        resolve,
        reject,
        timeout
      });

      this.send({
        ...message,
        requestId
      });
    });
  }

  async create(args: { cwd: string; cols: number; rows: number }) {
    const sessionId = randomUUID();

    await this.request({
      type: "create",
      sessionId,
      cwd: args.cwd,
      cols: args.cols,
      rows: args.rows
    });

    this.activeSessions.add(sessionId);

    return sessionId;
  }

  write(sessionId: string, data: string) {
    this.send({
      type: "write",
      sessionId,
      data
    });
  }

  resize(sessionId: string, cols: number, rows: number) {
    this.send({
      type: "resize",
      sessionId,
      cols,
      rows
    });
  }

  close(sessionId: string) {
    this.activeSessions.delete(sessionId);

    this.send({
      type: "close",
      sessionId
    });
  }

  closeAll() {
    if (!this.worker) {
      return;
    }

    this.send({
      type: "close-all"
    });

    this.worker.kill("SIGTERM");
    this.worker = null;
    this.activeSessions.clear();
  }
}

const terminalWorker = new TerminalWorkerClient();


class ModelServerManager {
  private child: ChildProcessWithoutNullStreams | null = null;
  private logTail: string[] = [];
  private state: ModelServerState = {
    status: "stopped",
    endpoint: "http://127.0.0.1:8080",
    modelPath: null,
    modelName: null,
    serverPath: null,
    error: null,
    lastLog: null
  };

  getState() {
    return this.state;
  }

  private update(patch: Partial<ModelServerState>) {
    this.state = {
      ...this.state,
      ...patch
    };

    mainWindow?.webContents.send("model:state", this.state);
  }

  private pushLog(data: Buffer | string) {
    const text = data.toString();
    const lines = text
      .split(/\r?\n/g)
      .map((line) => line.trim())
      .filter(Boolean);

    if (lines.length === 0) {
      return;
    }

    this.logTail.push(...lines);
    this.logTail = this.logTail.slice(-18);
    this.update({ lastLog: this.logTail[this.logTail.length - 1] ?? null });
  }

  private async assertFileExists(filePath: string, label: string) {
    const stat = await fs.stat(filePath);

    if (!stat.isFile()) {
      throw new Error(`${label} is not a file.`);
    }
  }

  private async findLlamaServer(preferredPath?: string | null) {
    const candidates = [
      preferredPath,
      process.env.ATLAS_LLAMA_SERVER,
      "/usr/local/bin/llama-server",
      path.join(os.homedir(), "llama.cpp", "build", "bin", "llama-server"),
      "/usr/bin/llama-server"
    ].filter((value): value is string => Boolean(value));

    for (const candidate of candidates) {
      try {
        await this.assertFileExists(candidate, "llama-server binary");
        return candidate;
      } catch {
        // Try the next candidate.
      }
    }

    throw new Error(
      "llama-server was not found. Expected /usr/local/bin/llama-server or ~/llama.cpp/build/bin/llama-server."
    );
  }

  private async waitForServer(endpoint: string, timeoutMs: number) {
    const startedAt = Date.now();
    const urls = [`${endpoint}/v1/models`, `${endpoint}/health`];

    while (Date.now() - startedAt < timeoutMs) {
      if (this.child && this.child.exitCode !== null) {
        throw new Error(
          this.logTail.slice(-8).join("\n") || "Model server exited before becoming ready."
        );
      }

      for (const url of urls) {
        try {
          const response = await fetch(url);

          if (response.ok) {
            return;
          }
        } catch {
          // Server is not ready yet.
        }
      }

      await new Promise((resolve) => setTimeout(resolve, 500));
    }

    throw new Error(
      this.logTail.slice(-8).join("\n") || "Timed out waiting for model server."
    );
  }

  async start(args: ModelStartArgs) {
    const modelPath = args.modelPath;
    const port = typeof args.port === "number" ? args.port : 8080;
    const ctxSize = typeof args.ctxSize === "number" ? args.ctxSize : 4096;
    const gpuLayers = typeof args.gpuLayers === "number" ? args.gpuLayers : 999;
    const endpoint = `http://127.0.0.1:${port}`;

    if (!modelPath) {
      throw new Error("No GGUF model selected.");
    }

    await this.assertFileExists(modelPath, "GGUF model");

    const serverPath = await this.findLlamaServer(args.serverPath);

    await this.stop();

    this.logTail = [];
    this.update({
      status: "starting",
      endpoint,
      modelPath,
      modelName: path.basename(modelPath),
      serverPath,
      error: null,
      lastLog: "Starting llama-server..."
    });

    const child = spawn(
      serverPath,
      [
        "-m",
        modelPath,
        "--host",
        "127.0.0.1",
        "--port",
        String(port),
        "--ctx-size",
        String(ctxSize),
        "--n-gpu-layers",
        String(gpuLayers)
      ],
      {
        cwd: path.dirname(serverPath),
        stdio: "pipe",
        env: {
          ...process.env,
          CUDA_VISIBLE_DEVICES: process.env.CUDA_VISIBLE_DEVICES ?? "0"
        }
      }
    ) as ChildProcessWithoutNullStreams;

    this.child = child;

    child.stdout.on("data", (data: Buffer) => {
      this.pushLog(data);
    });

    child.stderr.on("data", (data: Buffer) => {
      this.pushLog(data);
    });

    child.on("error", (error) => {
      this.child = null;
      this.update({
        status: "error",
        error: error.message,
        lastLog: error.message
      });
    });

    child.on("exit", (exitCode, signal) => {
      if (this.child !== child) {
        return;
      }

      this.child = null;

      if (this.state.status === "starting" || this.state.status === "running") {
        this.update({
          status: exitCode === 0 ? "stopped" : "error",
          error:
            exitCode === 0
              ? null
              : this.logTail.slice(-8).join("\n") || `Model server exited with code ${exitCode ?? "null"} signal ${signal ?? "null"}.`,
          lastLog: `Model server exited with code ${exitCode ?? "null"} signal ${signal ?? "null"}.`
        });
      }
    });

    try {
      await this.waitForServer(endpoint, 90000);

      this.update({
        status: "running",
        error: null,
        lastLog: "Model server is running."
      });
    } catch (error) {
      await this.stop();

      this.update({
        status: "error",
        endpoint,
        modelPath,
        modelName: path.basename(modelPath),
        serverPath,
        error: error instanceof Error ? error.message : "Model server failed to start.",
        lastLog: this.logTail[this.logTail.length - 1] ?? null
      });

      throw error;
    }

    return this.state;
  }

  async stop() {
    const child = this.child;

    if (!child) {
      this.update({
        status: "stopped",
        error: null,
        lastLog: this.state.lastLog
      });
      return this.state;
    }

    this.child = null;
    child.kill("SIGTERM");

    await new Promise<void>((resolve) => {
      const timeout = setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {
          // Ignore kill errors.
        }
        resolve();
      }, 2500);

      child.once("exit", () => {
        clearTimeout(timeout);
        resolve();
      });
    });

    this.update({
      status: "stopped",
      error: null,
      lastLog: "Model server stopped."
    });

    return this.state;
  }
}

const modelServer = new ModelServerManager();

function isInsideWorkspace(filePath: string) {
  if (!currentWorkspacePath) return false;

  const workspace = path.resolve(currentWorkspacePath);
  const target = path.resolve(filePath);

  return target === workspace || target.startsWith(workspace + path.sep);
}

function getTerminalCwd(requestedCwd?: string) {
  if (requestedCwd && currentWorkspacePath && isInsideWorkspace(requestedCwd)) {
    return requestedCwd;
  }

  if (currentWorkspacePath) {
    return currentWorkspacePath;
  }

  return os.homedir();
}

function sanitizeNewItemName(name: string) {
  const trimmed = name.trim();

  if (!trimmed) {
    throw new Error("Name cannot be empty.");
  }

  if (trimmed.includes("/") || trimmed.includes("\\")) {
    throw new Error("Name cannot contain slashes.");
  }

  if (trimmed === "." || trimmed === "..") {
    throw new Error("Invalid name.");
  }

  return trimmed;
}

function resolveCreateBase(args: CreateItemArgs) {
  if (!currentWorkspacePath) {
    throw new Error("No workspace is open.");
  }

  const basePath =
    args.baseType === "directory" ? args.basePath : path.dirname(args.basePath);

  const resolvedBasePath = path.resolve(basePath);

  if (!isInsideWorkspace(resolvedBasePath)) {
    throw new Error("Target folder is outside the current workspace.");
  }

  return resolvedBasePath;
}

function resolveWorkspaceTargetPath(targetPath: string) {
  if (!currentWorkspacePath) {
    throw new Error("No workspace is open.");
  }

  const cleanPath = typeof targetPath === "string" ? targetPath.trim() : "";

  if (!cleanPath) {
    throw new Error("Target path cannot be empty.");
  }

  if (cleanPath.includes("\0")) {
    throw new Error("Target path is invalid.");
  }

  const resolvedPath = path.isAbsolute(cleanPath)
    ? path.resolve(cleanPath)
    : path.resolve(currentWorkspacePath, cleanPath);

  if (!isInsideWorkspace(resolvedPath)) {
    throw new Error("Target path is outside the current workspace.");
  }

  return resolvedPath;
}

function resolveNewWorkspaceFolderPath(folderPath: string) {
  const cleanPath = typeof folderPath === "string" ? folderPath.trim() : "";

  if (!cleanPath) {
    throw new Error("Workspace folder name cannot be empty.");
  }

  if (cleanPath.includes("\0")) {
    throw new Error("Workspace folder path is invalid.");
  }

  const homePath = os.homedir();
  const resolvedPath = path.isAbsolute(cleanPath)
    ? path.resolve(cleanPath)
    : path.resolve(homePath, cleanPath);

  if (resolvedPath === path.parse(resolvedPath).root) {
    throw new Error("Cannot use filesystem root as a workspace.");
  }

  const resolvedHomePath = path.resolve(homePath);

  if (resolvedPath !== resolvedHomePath && !resolvedPath.startsWith(resolvedHomePath + path.sep)) {
    throw new Error("For safety, new workspaces must be created inside your home folder.");
  }

  return resolvedPath;
}

const SEARCHABLE_EXTENSIONS = new Set([
  ".c", ".cc", ".cpp", ".css", ".go", ".h", ".hpp", ".html",
  ".java", ".js", ".jsx", ".json", ".kt", ".lua", ".md", ".php",
  ".py", ".rb", ".rs", ".sh", ".sql", ".swift", ".toml", ".ts",
  ".tsx", ".txt", ".xml", ".yaml", ".yml"
]);

const MAX_SEARCH_FILE_BYTES = 500_000;
const MAX_SEARCH_MATCHES = 200;
const MAX_SEARCH_FILES = 3000;

type WorkspaceSearchMatch = {
  path: string;
  name: string;
  lineNumber: number;
  lineText: string;
};

function shouldSearchFile(filePath: string) {
  const extension = path.extname(filePath).toLowerCase();
  return Boolean(extension) && SEARCHABLE_EXTENSIONS.has(extension);
}

async function searchFileContents(
  filePath: string,
  queryLower: string,
  matches: WorkspaceSearchMatch[]
) {
  if (matches.length >= MAX_SEARCH_MATCHES || !shouldSearchFile(filePath)) return;

  let stat;
  try {
    stat = await fs.stat(filePath);
  } catch {
    return;
  }

  if (!stat.isFile() || stat.size > MAX_SEARCH_FILE_BYTES) return;

  let content: string;
  try {
    content = await fs.readFile(filePath, "utf8");
  } catch {
    return;
  }

  if (content.includes("\u0000")) return;

  const lines = content.split(/\r?\n/);

  for (let index = 0; index < lines.length; index += 1) {
    if (matches.length >= MAX_SEARCH_MATCHES) return;

    const line = lines[index];

    if (line.toLowerCase().includes(queryLower)) {
      matches.push({
        path: filePath,
        name: path.basename(filePath),
        lineNumber: index + 1,
        lineText: line.trim().slice(0, 260)
      });
    }
  }
}

async function searchWorkspaceText(query: string) {
  if (!currentWorkspacePath) throw new Error("No workspace is open.");

  const queryLower = query.trim().toLowerCase();
  if (queryLower.length < 2) return [];

  const matches: WorkspaceSearchMatch[] = [];
  let visitedFiles = 0;

  async function walk(directoryPath: string) {
    if (matches.length >= MAX_SEARCH_MATCHES || visitedFiles >= MAX_SEARCH_FILES) return;

    let entries;
    try {
      entries = await fs.readdir(directoryPath, { withFileTypes: true });
    } catch {
      return;
    }

    const sorted = entries.sort((a, b) => {
      if (a.isDirectory() && !b.isDirectory()) return -1;
      if (!a.isDirectory() && b.isDirectory()) return 1;
      return a.name.localeCompare(b.name);
    });

    for (const entry of sorted) {
      if (matches.length >= MAX_SEARCH_MATCHES || visitedFiles >= MAX_SEARCH_FILES) return;
      if (SKIP_NAMES.has(entry.name)) continue;

      const fullPath = path.join(directoryPath, entry.name);

      if (entry.isDirectory()) {
        await walk(fullPath);
        continue;
      }

      if (entry.isFile()) {
        visitedFiles += 1;
        await searchFileContents(fullPath, queryLower, matches);
      }
    }
  }

  await walk(currentWorkspacePath);
  return matches;
}

async function readDirectoryTree(
  directoryPath: string,
  depth = 0
): Promise<FileTreeNode[]> {
  const maxDepth = 5;
  const maxEntriesPerDirectory = 350;

  let entries;

  try {
    entries = await fs.readdir(directoryPath, { withFileTypes: true });
  } catch {
    return [];
  }

  const filtered = entries
    .filter((entry) => !SKIP_NAMES.has(entry.name))
    .sort((a, b) => {
      if (a.isDirectory() && !b.isDirectory()) return -1;
      if (!a.isDirectory() && b.isDirectory()) return 1;
      return a.name.localeCompare(b.name);
    })
    .slice(0, maxEntriesPerDirectory);

  const nodes: FileTreeNode[] = [];

  for (const entry of filtered) {
    const fullPath = path.join(directoryPath, entry.name);

    if (entry.isDirectory()) {
      nodes.push({
        path: fullPath,
        name: entry.name,
        type: "directory",
        children:
          depth < maxDepth ? await readDirectoryTree(fullPath, depth + 1) : []
      });

      continue;
    }

    if (entry.isFile()) {
      nodes.push({
        path: fullPath,
        name: entry.name,
        type: "file"
      });
    }
  }

  return nodes;
}

async function getWorkspaceInfo(): Promise<WorkspaceInfo | null> {
  if (!currentWorkspacePath) {
    return null;
  }

  return {
    path: currentWorkspacePath,
    name: path.basename(currentWorkspacePath),
    children: await readDirectoryTree(currentWorkspacePath)
  };
}

async function openWorkspace(): Promise<WorkspaceInfo | null> {
  if (!mainWindow) {
    return null;
  }

  const result = await dialog.showOpenDialog(mainWindow, {
    title: "Open Workspace",
    properties: ["openDirectory"]
  });

  if (result.canceled || result.filePaths.length === 0) {
    return null;
  }

  currentWorkspacePath = result.filePaths[0];

  return getWorkspaceInfo();
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1624,
    height: 955,
    minWidth: 1200,
    minHeight: 760,
    backgroundColor: "#030912",
    title: "Atlas Studio",
    frame: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  mainWindow.once("ready-to-show", () => {
    mainWindow?.show();
  });

  mainWindow.on("closed", () => {
    terminalWorker.closeAll();
    mainWindow = null;
  });

  const rendererIndex = path.join(
    app.getAppPath(),
    "apps",
    "ui",
    "dist",
    "index.html"
  );

  if (app.isPackaged || process.env.APPIMAGE) {
    void mainWindow.loadFile(rendererIndex).catch((error) => {
      console.error("Failed to load packaged Atlas Studio UI:", error);
      console.error("Expected renderer file:", rendererIndex);
    });
  } else {
    void mainWindow.loadURL(VITE_DEV_URL);
  }
}

ipcMain.handle("workspace:open-folder", async () => {
  return openWorkspace();
});

ipcMain.handle("workspace:refresh", async () => {
  const workspace = await getWorkspaceInfo();

  if (!workspace) {
    return {
      ok: false,
      error: "No workspace is open."
    };
  }

  return {
    ok: true,
    workspace
  };
});


ipcMain.handle("workspace:search-text", async (_event, query: string) => {
  try {
    const cleanQuery = typeof query === "string" ? query.trim() : "";

    if (!currentWorkspacePath) {
      return { ok: false, error: "No workspace is open." };
    }

    if (cleanQuery.length < 2) {
      return { ok: true, matches: [] };
    }

    const matches = await searchWorkspaceText(cleanQuery);

    return { ok: true, matches };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Search failed."
    };
  }
});

ipcMain.handle("workspace:read-file", async (_event, filePath: string) => {
  if (!isInsideWorkspace(filePath)) {
    return {
      ok: false,
      error: "File is outside the current workspace."
    };
  }

  const stat = await fs.stat(filePath);

  if (!stat.isFile()) {
    return {
      ok: false,
      error: "Selected path is not a file."
    };
  }

  if (stat.size > 2_000_000) {
    return {
      ok: false,
      error: "File is larger than 2 MB. Large file support comes later."
    };
  }

  const content = await fs.readFile(filePath, "utf8");

  return {
    ok: true,
    path: filePath,
    name: path.basename(filePath),
    content
  };
});

ipcMain.handle(
  "workspace:write-file",
  async (_event, filePath: string, content: string) => {
    if (!isInsideWorkspace(filePath)) {
      return {
        ok: false,
        error: "File is outside the current workspace."
      };
    }

    await fs.writeFile(filePath, content, "utf8");

    return {
      ok: true
    };
  }
);

ipcMain.handle(
  "workspace:save-file-as",
  async (_event, content: string, suggestedName: string) => {
    if (!mainWindow) {
      return {
        ok: false,
        error: "Main window is not available."
      };
    }

    const result = await dialog.showSaveDialog(mainWindow, {
      title: "Save File",
      defaultPath: suggestedName || "untitled.txt"
    });

    if (result.canceled || !result.filePath) {
      return {
        ok: false,
        error: "Save cancelled."
      };
    }

    await fs.writeFile(result.filePath, content, "utf8");

    return {
      ok: true,
      path: result.filePath,
      name: path.basename(result.filePath),
      content
    };
  }
);

ipcMain.handle("workspace:create-file", async (_event, args: CreateItemArgs) => {
  try {
    const name = sanitizeNewItemName(args.name);
    const basePath = resolveCreateBase(args);
    const targetPath = path.join(basePath, name);

    if (!isInsideWorkspace(targetPath)) {
      return {
        ok: false,
        error: "Target file is outside the current workspace."
      };
    }

    await fs.writeFile(targetPath, "", {
      encoding: "utf8",
      flag: "wx"
    });

    const workspace = await getWorkspaceInfo();

    if (!workspace) {
      return {
        ok: false,
        error: "No workspace is open."
      };
    }

    return {
      ok: true,
      workspace,
      path: targetPath,
      name
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Could not create file."
    };
  }
});

ipcMain.handle("workspace:create-folder", async (_event, args: CreateItemArgs) => {
  try {
    const name = sanitizeNewItemName(args.name);
    const basePath = resolveCreateBase(args);
    const targetPath = path.join(basePath, name);

    if (!isInsideWorkspace(targetPath)) {
      return {
        ok: false,
        error: "Target folder is outside the current workspace."
      };
    }

    await fs.mkdir(targetPath);

    const workspace = await getWorkspaceInfo();

    if (!workspace) {
      return {
        ok: false,
        error: "No workspace is open."
      };
    }

    return {
      ok: true,
      workspace,
      path: targetPath,
      name
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Could not create folder."
    };
  }
});



ipcMain.handle("workspace:create-workspace-folder", async (_event, folderPath: string) => {
  try {
    const targetPath = resolveNewWorkspaceFolderPath(folderPath);

    await fs.mkdir(targetPath, { recursive: true });

    currentWorkspacePath = targetPath;

    const workspace = await getWorkspaceInfo();

    if (!workspace) {
      return { ok: false, error: "Could not open the new workspace." };
    }

    return {
      ok: true,
      workspace,
      path: targetPath,
      name: path.basename(targetPath)
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Could not create workspace folder."
    };
  }
});

ipcMain.handle("workspace:create-folder-path", async (_event, folderPath: string) => {
  try {
    const targetPath = resolveWorkspaceTargetPath(folderPath);

    await fs.mkdir(targetPath, { recursive: true });

    const workspace = await getWorkspaceInfo();

    if (!workspace) {
      return { ok: false, error: "No workspace is open." };
    }

    return {
      ok: true,
      workspace,
      path: targetPath,
      name: path.basename(targetPath)
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Could not create folder path."
    };
  }
});

ipcMain.handle(
  "workspace:write-generated-file",
  async (_event, args: { path?: string; content?: string }) => {
    try {
      const targetPath = resolveWorkspaceTargetPath(args?.path ?? "");
      const content = typeof args?.content === "string" ? args.content : "";
      const parentPath = path.dirname(targetPath);

      await fs.mkdir(parentPath, { recursive: true });
      await fs.writeFile(targetPath, content, "utf8");

      const workspace = await getWorkspaceInfo();

      if (!workspace) {
        return { ok: false, error: "No workspace is open." };
      }

      return {
        ok: true,
        workspace,
        path: targetPath,
        name: path.basename(targetPath),
        content
      };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "Could not write generated file."
      };
    }
  }
);

ipcMain.handle(
  "workspace:rename-path",
  async (_event, targetPath: string, newName: string) => {
    try {
      if (!currentWorkspacePath) {
        return { ok: false, error: "No workspace is open." };
      }

      if (!isInsideWorkspace(targetPath)) {
        return { ok: false, error: "Target path is outside the current workspace." };
      }

      const cleanName = sanitizeNewItemName(newName);
      const resolvedTargetPath = path.resolve(targetPath);
      const resolvedWorkspacePath = path.resolve(currentWorkspacePath);
      const targetParentPath = path.dirname(resolvedTargetPath);
      const newPath = path.join(targetParentPath, cleanName);

      if (resolvedTargetPath === path.resolve(newPath)) {
        const stat = await fs.stat(resolvedTargetPath);
        const workspace = await getWorkspaceInfo();

        if (!workspace) {
          return { ok: false, error: "No workspace is open." };
        }

        return {
          ok: true,
          workspace,
          path: resolvedTargetPath,
          name: path.basename(resolvedTargetPath),
          type: stat.isDirectory() ? "directory" : "file"
        };
      }

      if (resolvedTargetPath !== resolvedWorkspacePath && !isInsideWorkspace(newPath)) {
        return { ok: false, error: "New path is outside the current workspace." };
      }

      try {
        await fs.stat(newPath);
        return { ok: false, error: "A file or folder with that name already exists." };
      } catch {
        // Target name is available.
      }

      await fs.rename(resolvedTargetPath, newPath);

      if (resolvedTargetPath === resolvedWorkspacePath) {
        currentWorkspacePath = newPath;
      }

      const stat = await fs.stat(newPath);
      const workspace = await getWorkspaceInfo();

      if (!workspace) {
        return { ok: false, error: "No workspace is open." };
      }

      return {
        ok: true,
        workspace,
        path: newPath,
        name: path.basename(newPath),
        type: stat.isDirectory() ? "directory" : "file"
      };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "Could not rename path."
      };
    }
  }
);

ipcMain.handle("workspace:delete-path", async (_event, targetPath: string) => {
  try {
    if (!isInsideWorkspace(targetPath)) {
      return {
        ok: false,
        error: "Target path is outside the current workspace."
      };
    }

    if (
      currentWorkspacePath &&
      path.resolve(targetPath) === path.resolve(currentWorkspacePath)
    ) {
      return {
        ok: false,
        error: "Cannot delete the workspace root."
      };
    }

    await fs.rm(targetPath, {
      recursive: true,
      force: false
    });

    const workspace = await getWorkspaceInfo();

    if (!workspace) {
      return {
        ok: false,
        error: "No workspace is open."
      };
    }

    return {
      ok: true,
      workspace
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Could not delete path."
    };
  }
});

ipcMain.handle("terminal:create", async (_event, args: TerminalCreateArgs) => {
  try {
    const cwd = getTerminalCwd(args?.cwd);
    const cols = typeof args?.cols === "number" ? args.cols : 80;
    const rows = typeof args?.rows === "number" ? args.rows : 24;

    const sessionId = await terminalWorker.create({
      cwd,
      cols,
      rows
    });

    return {
      ok: true,
      sessionId,
      cwd
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Could not create terminal."
    };
  }
});

ipcMain.handle("terminal:write", async (_event, sessionId: string, data: string) => {
  terminalWorker.write(sessionId, data);
  return { ok: true };
});

ipcMain.handle(
  "terminal:resize",
  async (_event, sessionId: string, cols: number, rows: number) => {
    terminalWorker.resize(sessionId, cols, rows);
    return { ok: true };
  }
);

ipcMain.handle("terminal:close", async (_event, sessionId: string) => {
  terminalWorker.close(sessionId);
  return { ok: true };
});

ipcMain.handle("app:window-action", async (_event, action: string) => {
  if (!mainWindow) {
    return { ok: true };
  }

  if (action === "minimize") {
    mainWindow.minimize();
  }

  if (action === "maximize") {
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    } else {
      mainWindow.maximize();
    }
  }

  if (action === "close") {
    mainWindow.close();
  }

  if (action === "reload") {
    mainWindow.webContents.reload();
  }

  if (action === "toggle-devtools") {
    mainWindow.webContents.toggleDevTools();
  }

  return { ok: true };
});


ipcMain.handle("model:get-state", async () => {
  return modelServer.getState();
});

ipcMain.handle("model:browse-model", async () => {
  if (!mainWindow) {
    return {
      ok: false,
      error: "Main window is not available."
    };
  }

  const result = await dialog.showOpenDialog(mainWindow, {
    title: "Select GGUF Model",
    properties: ["openFile"],
    filters: [
      { name: "GGUF Models", extensions: ["gguf"] },
      { name: "All Files", extensions: ["*"] }
    ]
  });

  if (result.canceled || result.filePaths.length === 0) {
    return {
      ok: false,
      error: "Model selection cancelled.",
      canceled: true
    };
  }

  const selectedPath = result.filePaths[0];

  return {
    ok: true,
    path: selectedPath,
    name: path.basename(selectedPath)
  };
});

ipcMain.handle("model:browse-server-binary", async () => {
  if (!mainWindow) {
    return {
      ok: false,
      error: "Main window is not available."
    };
  }

  const result = await dialog.showOpenDialog(mainWindow, {
    title: "Select llama-server Binary",
    properties: ["openFile"],
    filters: [
      { name: "Executable", extensions: ["*"] }
    ]
  });

  if (result.canceled || result.filePaths.length === 0) {
    return {
      ok: false,
      error: "Server binary selection cancelled.",
      canceled: true
    };
  }

  const selectedPath = result.filePaths[0];

  return {
    ok: true,
    path: selectedPath,
    name: path.basename(selectedPath)
  };
});

ipcMain.handle("model:start", async (_event, args: ModelStartArgs) => {
  try {
    const state = await modelServer.start(args);

    return {
      ok: true,
      state
    };
  } catch (error) {
    const state = modelServer.getState();

    return {
      ok: false,
      error: error instanceof Error ? error.message : "Could not start model server.",
      state
    };
  }
});

ipcMain.handle("model:stop", async () => {
  try {
    const state = await modelServer.stop();

    return {
      ok: true,
      state
    };
  } catch (error) {
    const state = modelServer.getState();

    return {
      ok: false,
      error: error instanceof Error ? error.message : "Could not stop model server.",
      state
    };
  }
});


ipcMain.handle("chat:send", async (_event, args: ChatSendArgs) => {
  try {
    const state = modelServer.getState();

    if (state.status !== "running") {
      return {
        ok: false,
        error: "Model server is not running. Load a GGUF model first."
      };
    }

    const messages = Array.isArray(args?.messages) ? args.messages : [];

    if (messages.length === 0) {
      return {
        ok: false,
        error: "No chat messages were provided."
      };
    }

    const endpoint = state.endpoint.replace(/\/+$/g, "");
    const response = await fetch(`${endpoint}/v1/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model: state.modelName ?? "local-model",
        messages,
        temperature: typeof args.temperature === "number" ? args.temperature : 0.7,
        max_tokens: typeof args.maxTokens === "number" ? args.maxTokens : 1024,
        stream: false
      })
    });

    const responseText = await response.text();

    if (!response.ok) {
      return {
        ok: false,
        error: responseText || `Model server returned HTTP ${response.status}.`
      };
    }

    let payload: any;

    try {
      payload = JSON.parse(responseText);
    } catch {
      return {
        ok: false,
        error: responseText || "Model server returned invalid JSON."
      };
    }

    const content =
      payload?.choices?.[0]?.message?.content ??
      payload?.choices?.[0]?.text ??
      payload?.content ??
      "";

    return {
      ok: true,
      content: String(content),
      model: payload?.model ?? state.modelName ?? undefined
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Chat request failed."
    };
  }
});



function resolveWorkspacePathForExtension(inputPath: string) {
  if (!currentWorkspacePath) {
    throw new Error("No workspace is open.");
  }

  const cleaned = String(inputPath ?? "").replace(/\\/g, "/").trim();

  if (!cleaned) {
    throw new Error("Workspace path is required.");
  }

  const targetPath = path.isAbsolute(cleaned)
    ? path.resolve(cleaned)
    : path.resolve(currentWorkspacePath, cleaned);

  if (!isInsideWorkspace(targetPath)) {
    throw new Error("Extension attempted to access a path outside the current workspace.");
  }

  return targetPath;
}

function createAtlasExtensionRuntimeApi(
  target: { id: string; path: string; manifest: AtlasExtensionManifest },
  command: { id: string; title: string },
  runtimeMessages: string[],
  runtimeOptions: { activeFile?: { path: string; name: string } | null } = {}
) {
  const permissions = target.manifest.permissions ?? [];

  function hasPermission(permission: string) {
    return permissions.includes(permission);
  }

  function hasAnyPermission(permissionList: string[]) {
    return permissionList.some((permission) => hasPermission(permission));
  }

  function requirePermission(permission: string) {
    if (!hasPermission(permission)) {
      throw new Error(`Extension ${target.id} requires permission: ${permission}`);
    }
  }

  function requireAnyPermission(permissionList: string[]) {
    if (!hasAnyPermission(permissionList)) {
      throw new Error(
        `Extension ${target.id} requires one of these permissions: ${permissionList.join(", ")}`
      );
    }
  }

  return Object.freeze({
    permissions: Object.freeze({
      list: () => [...permissions],
      has: (permission: string) => hasPermission(permission)
    }),
    extension: Object.freeze({
      id: target.id,
      name: target.manifest.name,
      path: target.path
    }),
    command: Object.freeze({
      id: command.id,
      title: command.title
    }),
    ui: Object.freeze({
      showMessage: (message: string) => {
        requirePermission("ui:commands");
        const text = String(message ?? "");
        if (text) {
          runtimeMessages.push(text);
        }
        return { ok: true, message: text };
      }
    }),
    workspace: Object.freeze({
      getInfo: async () => {
        requirePermission("workspace:read");
        const workspace = await getWorkspaceInfo();
        return workspace
          ? { ok: true, workspace }
          : { ok: false, error: "No workspace is open." };
      },
      getActiveFile: () => {
        requirePermission("workspace:read");
        const activeFile = runtimeOptions.activeFile ?? null;

        if (!activeFile) {
          return null;
        }

        return {
          path: activeFile.path,
          name: activeFile.name
        };
      },
      readFile: async (filePath: string) => {
        requirePermission("workspace:read");
        const targetPath = resolveWorkspacePathForExtension(filePath);
        const stat = await fs.stat(targetPath);

        if (!stat.isFile()) {
          throw new Error("Workspace path is not a file.");
        }

        if (stat.size > 2_000_000) {
          throw new Error("File is larger than 2 MB.");
        }

        const content = await fs.readFile(targetPath, "utf8");

        return {
          ok: true,
          path: targetPath,
          name: path.basename(targetPath),
          content
        };
      },
      writeFile: async (filePath: string, content: string) => {
        requirePermission("workspace:write");
        const targetPath = resolveWorkspacePathForExtension(filePath);
        await fs.mkdir(path.dirname(targetPath), { recursive: true });
        await fs.writeFile(targetPath, String(content ?? ""), "utf8");
        const workspace = await getWorkspaceInfo();
        return {
          ok: true,
          path: targetPath,
          name: path.basename(targetPath),
          workspace
        };
      }
    }),
    terminal: Object.freeze({
      proposeCommand: (commandText: string) => {
        requirePermission("terminal:run");
        const commandValue = String(commandText ?? "").trim();

        if (!commandValue) {
          throw new Error("Terminal command cannot be empty.");
        }

        const message = `Terminal command proposed by ${target.manifest.name}: ${commandValue}`;
        runtimeMessages.push(message);

        return {
          ok: true,
          command: commandValue,
          message,
          note: "Atlas Studio does not run extension terminal commands silently. Present this command to the user for approval."
        };
      }
    }),
    model: Object.freeze({
      getState: () => {
        requirePermission("model:read");
        return modelServer.getState();
      }
    }),
    chat: Object.freeze({
      getContextSummary: () => {
        requireAnyPermission(["chat:context", "chat:read"]);
        return {
          ok: true,
          files: [],
          note: "Chat context is owned by the renderer. Direct extension access will be expanded in a later stage."
        };
      }
    })
  });
}

function extractExtensionMessageFromSource(source: string, commandTitle: string) {
  const messageMatch = source.match(/message\s*:\s*["'`]([^"'`]+)["'`]/);

  if (messageMatch?.[1]) {
    return messageMatch[1];
  }

  const consoleMatch = source.match(/console\.log\s*\(\s*["'`]([^"'`]+)["'`]\s*\)/);

  if (consoleMatch?.[1]) {
    return consoleMatch[1];
  }

  return `Command executed: ${commandTitle}`;
}

async function runAtlasExtensionCommand(commandId: string, options: { activeFile?: { path: string; name: string } | null } = {}) {
  await ensureExtensionsRoot();

  const listed = await listAtlasExtensions();
  const target = listed.extensions.find((extension) =>
    (extension.manifest.contributes?.commands ?? []).some((command) => command.id === commandId)
  );

  if (!target) {
    throw new Error("Command was not found in installed extensions.");
  }

  const command = (target.manifest.contributes?.commands ?? []).find(
    (item) => item.id === commandId
  );

  if (!command) {
    throw new Error("Command was not found in extension manifest.");
  }

  if (!target.enabled) {
    throw new Error("Enable this extension before running its commands.");
  }

  if (!target.validation.valid) {
    throw new Error("Fix this extension manifest before running its commands.");
  }

  if (!(target.manifest.permissions ?? []).includes("ui:commands")) {
    throw new Error("This extension needs the ui:commands permission before commands can run.");
  }

  const mainRelativePath = target.manifest.main ?? "src/index.mjs";
  const mainPath = path.resolve(target.path, mainRelativePath);
  const resolvedExtensionPath = path.resolve(target.path);

  if (mainPath !== resolvedExtensionPath && !mainPath.startsWith(resolvedExtensionPath + path.sep)) {
    throw new Error("Extension main file is outside the extension folder.");
  }

  let source = "";

  try {
    source = await fs.readFile(mainPath, "utf8");
  } catch (error) {
    throw new Error(`Extension main file could not be read: ${mainRelativePath}`);
  }

  const runtimeMessages: string[] = [];
  const extensionApi = createAtlasExtensionRuntimeApi(target, command, runtimeMessages, options);

  const context = Object.freeze({
    extension: Object.freeze({
      id: target.id,
      name: target.manifest.name,
      path: target.path
    }),
    command: Object.freeze({
      id: command.id,
      title: command.title
    }),
    activeFile: options.activeFile ?? null,
    permissions: Object.freeze([...(target.manifest.permissions ?? [])]),
    api: extensionApi
  });

  const extension = path.extname(mainPath).toLowerCase();

  if ([".js", ".mjs", ".cjs"].includes(extension)) {
    try {
      const imported = await import(`${pathToFileURL(mainPath).href}?t=${Date.now()}`);
      const moduleExports = imported.default ?? imported;
      const activate = imported.activate ?? moduleExports.activate;
      const directCommands = imported.commands ?? moduleExports.commands;

      let api: unknown = null;

      if (typeof activate === "function") {
        api = await activate(context);
      }

      const apiRecord = api && typeof api === "object" ? (api as Record<string, unknown>) : {};
      const commands =
        apiRecord.commands && typeof apiRecord.commands === "object"
          ? (apiRecord.commands as Record<string, unknown>)
          : directCommands && typeof directCommands === "object"
            ? (directCommands as Record<string, unknown>)
            : null;

      const handler = commands?.[commandId];

      if (typeof handler === "function") {
        const result = await handler(context);

        if (typeof result === "string") {
          return {
            extensionId: target.id,
            commandId,
            title: command.title,
            output: result
          };
        }

        if (result && typeof result === "object") {
          const record = result as Record<string, unknown>;
          const message =
            typeof record.message === "string"
              ? record.message
              : typeof record.output === "string"
                ? record.output
                : JSON.stringify(record, null, 2);

          return {
            extensionId: target.id,
            commandId,
            title: command.title,
            output: message
          };
        }
      }

      if (runtimeMessages.length > 0) {
        return {
          extensionId: target.id,
          commandId,
          title: command.title,
          output: runtimeMessages.join("\n")
        };
      }

      if (apiRecord.message && typeof apiRecord.message === "string") {
        return {
          extensionId: target.id,
          commandId,
          title: command.title,
          output: apiRecord.message
        };
      }
    } catch (error) {
      const fallbackMessage = extractExtensionMessageFromSource(source, command.title);

      return {
        extensionId: target.id,
        commandId,
        title: command.title,
        output: `${fallbackMessage}\n\nNote: Extension code execution fallback was used because the main file could not be imported cleanly. ${error instanceof Error ? error.message : ""}`.trim()
      };
    }
  }

  return {
    extensionId: target.id,
    commandId,
    title: command.title,
    output: extractExtensionMessageFromSource(source, command.title)
  };
}

ipcMain.handle("extensions:list", async () => {
  try {
    return await listAtlasExtensions();
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Could not list extensions."
    };
  }
});

ipcMain.handle("extensions:create-example", async () => {
  try {
    return await createExampleExtension();
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Could not create example extension."
    };
  }
});

ipcMain.handle("extensions:create-sdk-docs", async () => {
  try {
    return await createExtensionSdkDocs();
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Could not create extension SDK docs."
    };
  }
});

ipcMain.handle("extensions:create-markdown-formatter", async () => {
  try {
    return await createMarkdownFormatterExtension();
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Could not create Markdown Formatter extension."
    };
  }
});

ipcMain.handle("extensions:create-generated-folder", async (_event, folderName: string) => {
  try {
    return await createGeneratedExtensionFolder(folderName);
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Could not create generated extension folder."
    };
  }
});

ipcMain.handle(
  "extensions:write-generated-file",
  async (_event, args: { path: string; content: string }) => {
    try {
      return await writeGeneratedExtensionFile(args);
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "Could not write generated extension file."
      };
    }
  }
);


ipcMain.handle("extensions:open-folder", async () => {
  try {
    await ensureExtensionsRoot();
    await shell.openPath(EXTENSIONS_ROOT);

    return {
      ok: true,
      directory: EXTENSIONS_ROOT
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Could not open extensions folder."
    };
  }
});


ipcMain.handle("extensions:install-zip", async () => {
  try {
    return await installAtlasExtensionFromZip();
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Could not install extension ZIP."
    };
  }
});


ipcMain.handle("extensions:install-folder", async () => {
  try {
    return await installAtlasExtensionFromFolder();
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Could not install extension folder."
    };
  }
});

ipcMain.handle("extensions:export-zip", async (_event, id: string) => {
  try {
    return await exportAtlasExtensionAsZip(id);
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Could not export extension ZIP."
    };
  }
});


ipcMain.handle("extensions:read-manifest", async (_event, id: string) => {
  try {
    const target = await getExtensionManifestPathById(id);
    const content = await fs.readFile(target.manifestPath, "utf8");

    return {
      ok: true,
      id: target.id,
      path: target.manifestPath,
      content
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Could not read manifest.json."
    };
  }
});

ipcMain.handle("extensions:write-manifest", async (_event, id: string, content: string) => {
  try {
    const target = await getExtensionManifestPathById(id);

    if (typeof content !== "string") {
      return {
        ok: false,
        error: "Manifest content must be text."
      };
    }

    try {
      const parsed = JSON.parse(content);

      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return {
          ok: false,
          error: "manifest.json must contain a JSON object."
        };
      }
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? `Invalid JSON: ${error.message}` : "Invalid JSON."
      };
    }

    await fs.writeFile(target.manifestPath, content, "utf8");

    return await listAtlasExtensions();
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Could not write manifest.json."
    };
  }
});

ipcMain.handle("extensions:run-command", async (_event, commandId: string, options?: { activeFile?: { path: string; name: string } | null }) => {
  try {
    if (typeof commandId !== "string" || !commandId.trim()) {
      return {
        ok: false,
        error: "Command id is required."
      };
    }

    const result = await runAtlasExtensionCommand(commandId.trim(), options ?? {});

    return {
      ok: true,
      ...result
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Could not run extension command."
    };
  }
});


async function deleteAtlasExtensionById(id: string) {
  await ensureExtensionsRoot();

  const cleanId = typeof id === "string" ? id.trim() : "";

  if (!cleanId) {
    throw new Error("Extension id is required.");
  }

  const target = await getExtensionManifestPathById(cleanId);
  const extensionDirectory = path.dirname(target.manifestPath);
  const resolvedRoot = path.resolve(EXTENSIONS_ROOT);
  const resolvedExtensionDirectory = path.resolve(extensionDirectory);

  if (
    resolvedExtensionDirectory === resolvedRoot ||
    !resolvedExtensionDirectory.startsWith(resolvedRoot + path.sep)
  ) {
    throw new Error("Refusing to delete outside the extensions folder.");
  }

  await fs.rm(resolvedExtensionDirectory, {
    recursive: true,
    force: true
  });

  const state = await readExtensionState();
  const disabled = state.disabled.filter((extensionId) => extensionId !== target.id);
  await writeExtensionState({ disabled });

  return listAtlasExtensions();
}


ipcMain.handle("extensions:delete", async (_event, id: string) => {
  try {
    return await deleteAtlasExtensionById(id);
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Could not delete extension."
    };
  }
});

ipcMain.handle("extensions:set-enabled", async (_event, id: string, enabled: boolean) => {
  try {
    const current = await listAtlasExtensions();

    const target = current.extensions.find((extension) => extension.id === id);

    if (enabled && target && !target.validation.valid) {
      return {
        ok: false,
        error: "Extension manifest is invalid. Fix manifest.json before enabling."
      };
    }

    const state = await readExtensionState();
    const disabled = new Set(state.disabled);

    if (enabled) {
      disabled.delete(id);
    } else {
      disabled.add(id);
    }

    await writeExtensionState({ disabled: [...disabled].sort() });

    return await listAtlasExtensions();
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Could not update extension state."
    };
  }
});

app.whenReady().then(() => {
  createMainWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on("before-quit", () => {
  terminalWorker.closeAll();
  void modelServer.stop();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});