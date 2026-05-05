# Atlas Studio Extensions

Atlas Studio extensions are local add-ons stored in:

```text
~/.atlas-studio/extensions/
```

Each extension is a folder containing a `manifest.json` file.

Example:

```text
markdown-formatter/
  manifest.json
  README.md
  src/
    index.mjs
```

## Installing Extensions

Atlas Studio supports three install flows:

1. **Install Extension from ZIP**
2. **Install Extension from Folder**
3. **Create Extension with Atlas AI**

After installing:

```text
Extensions → Refresh / Validate → Enable
```

Invalid extensions cannot be enabled.

## Exporting Extensions

Installed extensions can be exported as ZIP files from the Extensions panel. This allows users to share local extensions with others.

## Manifest Format

Basic `manifest.json` example:

```json
{
  "id": "atlas.markdown-formatter",
  "name": "Atlas Markdown Formatter",
  "version": "0.1.0",
  "description": "Formats the active Markdown file.",
  "author": "Atlas Core Systems",
  "main": "src/index.mjs",
  "permissions": [
    "ui:commands",
    "workspace:read",
    "workspace:write"
  ],
  "contributes": {
    "commands": [
      {
        "id": "atlas.markdown.formatActiveFile",
        "title": "Markdown: Format Active File"
      }
    ]
  }
}
```

## Required Fields

A valid extension manifest should include:

- `id`
- `name`
- `version`
- `description`
- `author`
- `main`
- `permissions`
- `contributes.commands`

## Permissions

Supported V1 permissions:

```text
ui:commands
workspace:read
workspace:write
terminal:run
chat:context
model:read
```

### `ui:commands`

Allows the extension to contribute and run commands from the Command Registry.

### `workspace:read`

Allows controlled reading of workspace files.

### `workspace:write`

Allows controlled writing of workspace files.

### `terminal:run`

Allows an extension to propose terminal commands. Commands should still require approval before execution.

### `chat:context`

Allows access to attached chat context.

### `model:read`

Allows reading model/server state.

## Command Registry

Extensions can contribute commands through `manifest.json`.

Example:

```json
"contributes": {
  "commands": [
    {
      "id": "atlas.example.hello",
      "title": "Example: Say Hello"
    }
  ]
}
```

Commands appear in:

```text
Extensions → Command Registry
```

## Extension Entry File

Recommended V1 entry file:

```text
src/index.mjs
```

Example:

```js
export async function activate(atlas) {
  return {
    commands: {
      "atlas.example.hello": async () => {
        await atlas.ui.showMessage("Hello from an Atlas Studio extension.");

        return {
          ok: true,
          message: "Hello from the extension."
        };
      }
    }
  };
}
```

## Controlled API

Atlas Studio passes a controlled API object into extensions. Extensions should not assume unrestricted Node.js access.

Example API areas:

```text
atlas.ui
atlas.workspace
atlas.terminal
atlas.model
```

Actual access depends on permissions declared in the manifest.

## AI-Created Extensions

Atlas AI can generate extension scaffolds.

Expected flow:

```text
User asks Atlas AI to create an extension.
Atlas AI proposes extension files.
User reviews action cards.
User clicks Apply.
Atlas writes files into ~/.atlas-studio/extensions/<extension-id>/
User validates and enables the extension.
```

AI-created extensions should start disabled until the user enables them.

## V1 Extension Rules

- Extensions are local folders.
- Extensions require a valid manifest.
- Invalid extensions cannot be enabled.
- Commands require `ui:commands`.
- File access requires workspace permissions.
- Terminal access must be explicit and user-approved.
- Extensions should be inspectable and removable.

## Sharing Extensions

Recommended V1 sharing format:

```text
my-extension.zip
```

Users can install it through:

```text
Extensions → Install Extension from ZIP
```
