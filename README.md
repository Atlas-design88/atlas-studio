# Atlas Studio

Atlas Studio is a local-first desktop AI coding workspace by **Atlas Core Systems**.

It combines a code editor, file tree, integrated terminal, local GGUF model loading, context-aware chat, approved AI actions, and a local extension ecosystem.

Atlas Studio is designed for users who want a polished local AI development environment without depending on mandatory cloud AI subscriptions.

## Current V1 Status

Atlas Studio V1 includes:

- Electron desktop shell
- React/Vite UI
- Monaco code editor
- Integrated xterm terminal
- Workspace file tree
- File create, rename, delete, save, and search
- Content search with jump-to-line
- Local GGUF model loading through `llama-server`
- Real local model chat
- Context-aware chat using attached project files
- Approved AI actions for creating folders, creating files, editing files, and running terminal commands
- Local extension ecosystem
- Extension install from ZIP
- Extension install from folder
- Extension export to ZIP
- Extension manifest validation
- Extension command registry
- Controlled extension API
- Example SDK docs
- Markdown Formatter extension example

## Design Goals

Atlas Studio is built around these principles:

- Local-first workflow
- User-controlled AI actions
- No silent file edits
- No silent terminal execution
- Clear extension permissions
- Simple extension installation
- Linux/NVIDIA/CUDA-first local model support
- Privacy-conscious desktop workflow

## Tech Stack

Atlas Studio currently uses:

- Electron for the desktop shell
- React for the UI
- Vite for frontend development
- TypeScript
- Monaco Editor
- xterm.js
- pnpm workspaces
- llama.cpp `llama-server` for local GGUF inference

## Requirements

Recommended development environment:

- Linux
- NVIDIA GPU
- CUDA support
- Node.js
- pnpm
- llama.cpp with `llama-server`
- A compatible GGUF model

Atlas Studio auto-detects `llama-server` from common paths such as:

```text
/usr/local/bin/llama-server
~/llama.cpp/build/bin/llama-server
/usr/bin/llama-server
```

## Development

Install dependencies:

```bash
pnpm install
```

Build packages:

```bash
pnpm --filter @atlas/terminal-service build
pnpm --filter @atlas/ui build
pnpm --filter @atlas/desktop-shell build
```

Run Atlas Studio:

```bash
pnpm dev
```

## Local Model Usage

1. Open Atlas Studio.
2. Go to the Model tab.
3. Click **Browse GGUF**.
4. Select a `.gguf` model.
5. Click **Load Model**.
6. Wait for the server status to show running.
7. Go to Chat and send a message.

Atlas Studio runs the local model through an OpenAI-compatible local endpoint:

```text
http://127.0.0.1:8080/v1/chat/completions
```

This is local. It does not mean OpenAI cloud is being used.

## Approved AI Actions

Atlas Studio can ask the local model to propose project actions.

Supported action types include:

- Create folder
- Create file
- Edit/write file
- Create workspace
- Run terminal command

Actions are not applied automatically. Atlas Studio shows action cards first. The user must approve before anything changes.

## Extension System

Extensions are stored locally at:

```text
~/.atlas-studio/extensions/
```

Atlas Studio supports:

- Installing extensions from ZIP
- Installing extensions from folder
- Exporting extensions as ZIP
- Editing manifests
- Validating manifests
- Enabling/disabling extensions
- Running extension commands
- Deleting extensions

See `EXTENSIONS.md` for extension development details.

## Safety Model

Atlas Studio V1 uses a user-approval model. The app should not silently edit files, delete files, run terminal commands, enable extensions, or grant extension permissions.

## Project Status

Atlas Studio is in active V1 development. The current goal is a polished, usable GitHub release with a strong local-first AI workflow and an extension foundation ready for community experimentation.
