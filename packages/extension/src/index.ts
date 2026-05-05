/**
 * Atlas Studio extension service helpers.
 *
 * This package contains shared validation and helper utilities for Atlas Studio
 * local extensions. It is intentionally lightweight so the desktop shell and
 * future tooling can share the same extension rules.
 */

export const ATLAS_EXTENSION_MANIFEST_FILE = "manifest.json";

export const ATLAS_ALLOWED_EXTENSION_PERMISSIONS = [
  "ui:commands",
  "workspace:read",
  "workspace:write",
  "terminal:run",
  "chat:context",
  "model:read"
] as const;

export type AtlasExtensionPermission =
  (typeof ATLAS_ALLOWED_EXTENSION_PERMISSIONS)[number];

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

export function isAtlasExtensionPermission(
  value: string
): value is AtlasExtensionPermission {
  return ATLAS_ALLOWED_EXTENSION_PERMISSIONS.includes(
    value as AtlasExtensionPermission
  );
}

export function slugifyExtensionId(value: string) {
  const slug = value
    .trim()
    .replace(/\\/g, "/")
    .split("/")
    .filter(Boolean)
    .pop()
    ?.toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");

  return slug || "atlas-extension";
}

export function isSafeExtensionFolderName(value: string) {
  return /^[a-zA-Z0-9._-]+$/.test(value) && !value.includes("..");
}

export function normaliseExtensionMainPath(value: string) {
  return value.replace(/\\/g, "/").replace(/^\.?\//, "").trim();
}

export function validateExtensionManifest(
  manifest: Partial<AtlasExtensionManifest>,
  seenIds: readonly string[] = []
): AtlasExtensionValidation {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!manifest.id || typeof manifest.id !== "string") {
    errors.push("Manifest requires a string id.");
  } else {
    if (!isSafeExtensionFolderName(manifest.id)) {
      errors.push("Extension id may only contain letters, numbers, dots, dashes, and underscores.");
    }

    if (seenIds.includes(manifest.id)) {
      errors.push(`Duplicate extension id: ${manifest.id}`);
    }
  }

  if (!manifest.name || typeof manifest.name !== "string") {
    errors.push("Manifest requires a string name.");
  }

  if (!manifest.version || typeof manifest.version !== "string") {
    errors.push("Manifest requires a string version.");
  }

  if (!manifest.description || typeof manifest.description !== "string") {
    warnings.push("Manifest should include a description.");
  }

  if (!manifest.author || typeof manifest.author !== "string") {
    warnings.push("Manifest should include an author.");
  }

  if (!manifest.main || typeof manifest.main !== "string") {
    errors.push("Manifest requires a main entry file.");
  } else {
    const main = normaliseExtensionMainPath(manifest.main);

    if (!main || main.includes("..") || main.startsWith("/")) {
      errors.push("Manifest main path must be a safe relative path.");
    }

    if (!main.endsWith(".js") && !main.endsWith(".mjs") && !main.endsWith(".ts")) {
      warnings.push("Recommended extension entry files use .mjs or .js.");
    }
  }

  const permissions = manifest.permissions ?? [];

  if (!Array.isArray(permissions)) {
    errors.push("Manifest permissions must be an array.");
  } else {
    for (const permission of permissions) {
      if (!isAtlasExtensionPermission(permission)) {
        errors.push(`Unknown permission: ${permission}`);
      }
    }
  }

  const commands = manifest.contributes?.commands ?? [];

  if (commands.length > 0 && !permissions.includes("ui:commands")) {
    errors.push("Extensions that contribute commands must request ui:commands.");
  }

  for (const command of commands) {
    if (!command.id || typeof command.id !== "string") {
      errors.push("Every contributed command requires a string id.");
    }

    if (!command.title || typeof command.title !== "string") {
      errors.push("Every contributed command requires a string title.");
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings
  };
}

export function createExtensionManifestTemplate(input: {
  id: string;
  name: string;
  description?: string;
  author?: string;
}) {
  const id = slugifyExtensionId(input.id);

  return {
    id,
    name: input.name,
    version: "0.1.0",
    description: input.description ?? "Atlas Studio local extension.",
    author: input.author ?? "Atlas Studio User",
    main: "src/index.mjs",
    permissions: ["ui:commands"] satisfies AtlasExtensionPermission[],
    contributes: {
      commands: [
        {
          id: `${id}.hello`,
          title: "Show Extension Message"
        }
      ]
    }
  } satisfies AtlasExtensionManifest;
}
