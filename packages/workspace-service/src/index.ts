/**
 * Atlas Studio workspace service helpers.
 *
 * This package contains shared workspace/file-tree types and pure path helpers.
 * The Electron shell performs actual filesystem IO; this package provides
 * reusable validation and normalisation logic.
 */

export type AtlasFileTreeNodeType = "file" | "directory";

export type AtlasFileTreeNode = {
  path: string;
  name: string;
  type: AtlasFileTreeNodeType;
  children?: AtlasFileTreeNode[];
};

export type AtlasWorkspaceInfo = {
  path: string;
  name: string;
  children: AtlasFileTreeNode[];
};

export type AtlasCreateItemArgs = {
  basePath: string;
  baseType: AtlasFileTreeNodeType;
  name: string;
};

export type AtlasWorkspaceSearchMatch = {
  path: string;
  name: string;
  lineNumber: number;
  lineText: string;
};

export const DEFAULT_IGNORED_WORKSPACE_NAMES = [
  "node_modules",
  ".git",
  "dist",
  "build",
  ".next",
  ".vite",
  "coverage",
  ".cache"
] as const;

export const DEFAULT_TEXT_FILE_EXTENSIONS = [
  ".txt",
  ".md",
  ".json",
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".css",
  ".html",
  ".xml",
  ".yml",
  ".yaml",
  ".py",
  ".rs",
  ".go",
  ".c",
  ".h",
  ".cpp",
  ".hpp",
  ".sh",
  ".env",
  ".gitignore"
] as const;

export function toPosixPath(path: string) {
  return path.replace(/\\/g, "/");
}

export function getBaseName(path: string) {
  const clean = toPosixPath(path).replace(/\/+$/, "");
  return clean.split("/").filter(Boolean).pop() ?? clean;
}

export function isIgnoredWorkspaceName(
  name: string,
  ignoredNames: readonly string[] = DEFAULT_IGNORED_WORKSPACE_NAMES
) {
  return ignoredNames.includes(name);
}

export function isLikelyTextFile(
  path: string,
  extensions: readonly string[] = DEFAULT_TEXT_FILE_EXTENSIONS
) {
  const lower = path.toLowerCase();

  return extensions.some((extension) => lower.endsWith(extension));
}

export function normaliseRelativePath(path: string) {
  return toPosixPath(path)
    .replace(/^\.?\//, "")
    .replace(/\/+/g, "/")
    .trim();
}

export function assertSafeRelativePath(path: string) {
  const clean = normaliseRelativePath(path);

  if (!clean) {
    throw new Error("Path cannot be empty.");
  }

  if (clean.includes("..")) {
    throw new Error("Path cannot contain '..'.");
  }

  if (clean.startsWith("/")) {
    throw new Error("Path must be relative.");
  }

  return clean;
}

export function joinWorkspacePath(workspacePath: string, relativePath: string) {
  const root = toPosixPath(workspacePath).replace(/\/+$/, "");
  const cleanRelativePath = assertSafeRelativePath(relativePath);

  return `${root}/${cleanRelativePath}`;
}

export function relativeWorkspacePath(filePath: string, workspacePath: string) {
  const file = toPosixPath(filePath);
  const workspace = toPosixPath(workspacePath).replace(/\/+$/, "");

  if (file === workspace) {
    return ".";
  }

  if (file.startsWith(`${workspace}/`)) {
    return file.slice(workspace.length + 1);
  }

  return file;
}

export function sortFileTreeNodes(nodes: AtlasFileTreeNode[]) {
  return [...nodes].sort((a, b) => {
    if (a.type !== b.type) {
      return a.type === "directory" ? -1 : 1;
    }

    return a.name.localeCompare(b.name);
  });
}

export function flattenFileTree(nodes: AtlasFileTreeNode[]) {
  const files: AtlasFileTreeNode[] = [];

  function walk(items: AtlasFileTreeNode[]) {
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

export function findFileTreeNode(
  nodes: AtlasFileTreeNode[],
  path: string
): AtlasFileTreeNode | null {
  const targetPath = toPosixPath(path);

  for (const node of nodes) {
    if (toPosixPath(node.path) === targetPath) {
      return node;
    }

    if (node.children) {
      const child = findFileTreeNode(node.children, targetPath);

      if (child) {
        return child;
      }
    }
  }

  return null;
}

export function createUntitledFileNode(name = "untitled.txt"): AtlasFileTreeNode {
  return {
    path: `untitled://${Date.now()}-${name}`,
    name,
    type: "file"
  };
}

export function estimateContextTokens(characterCount: number) {
  return Math.ceil(characterCount / 4);
}
