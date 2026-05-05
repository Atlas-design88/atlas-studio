import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

type IncomingMessage = {
  type: string;
  requestId?: string;
  sessionId?: string;
  cwd?: string;
  cols?: number;
  rows?: number;
  data?: string;
};

type TerminalSession = {
  process: ChildProcessWithoutNullStreams;
};

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PTY_BRIDGE_PATH = path.join(__dirname, "pty_bridge.py");

const sessions = new Map<string, TerminalSession>();

function send(message: unknown) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function sendError(
  requestId: string | undefined,
  sessionId: string | undefined,
  error: string
) {
  send({
    type: "error",
    requestId,
    sessionId,
    error
  });
}

function safeNumber(value: unknown, fallback: number, min: number) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }

  return Math.max(min, Math.floor(value));
}

function createTerminal(message: IncomingMessage) {
  const sessionId = message.sessionId ?? randomUUID();
  const cwd = message.cwd || os.homedir();
  const shell = process.env.SHELL || "/bin/bash";
  const cols = safeNumber(message.cols, 80, 20);
  const rows = safeNumber(message.rows, 24, 6);

  try {
    const child = spawn(
      "python3",
      [PTY_BRIDGE_PATH, cwd, shell, String(cols), String(rows)],
      {
        cwd,
        stdio: "pipe",
        env: process.env
      }
    ) as ChildProcessWithoutNullStreams;

    sessions.set(sessionId, {
      process: child
    });

    child.stdout.on("data", (data: Buffer) => {
      send({
        type: "data",
        sessionId,
        data: data.toString("utf8")
      });
    });

    child.stderr.on("data", (data: Buffer) => {
      send({
        type: "data",
        sessionId,
        data: data.toString("utf8")
      });
    });

    child.on("error", (error) => {
      sessions.delete(sessionId);

      sendError(
        message.requestId,
        sessionId,
        error.message.includes("ENOENT")
          ? "python3 was not found. Install python3."
          : error.message
      );
    });

    child.on("exit", (exitCode, signal) => {
      sessions.delete(sessionId);

      send({
        type: "exit",
        sessionId,
        exitCode,
        signal
      });
    });

    send({
      type: "created",
      requestId: message.requestId,
      sessionId
    });
  } catch (error) {
    sendError(
      message.requestId,
      sessionId,
      error instanceof Error ? error.message : "Failed to create terminal."
    );
  }
}

function writeTerminal(message: IncomingMessage) {
  if (!message.sessionId || typeof message.data !== "string") {
    return;
  }

  const session = sessions.get(message.sessionId);

  if (!session) {
    return;
  }

  session.process.stdin.write(message.data);
}

function resizeTerminal(_message: IncomingMessage) {
  // Initial PTY size is set when the session starts.
  // Dynamic resize can be added after the real terminal is stable.
}

function closeTerminal(message: IncomingMessage) {
  if (!message.sessionId) {
    return;
  }

  const session = sessions.get(message.sessionId);

  if (!session) {
    return;
  }

  session.process.kill("SIGTERM");
  sessions.delete(message.sessionId);
}

function closeAll() {
  for (const session of sessions.values()) {
    session.process.kill("SIGTERM");
  }

  sessions.clear();
}

const rl = readline.createInterface({
  input: process.stdin
});

rl.on("line", (line) => {
  try {
    const message = JSON.parse(line) as IncomingMessage;

    if (message.type === "create") createTerminal(message);
    if (message.type === "write") writeTerminal(message);
    if (message.type === "resize") resizeTerminal(message);
    if (message.type === "close") closeTerminal(message);
    if (message.type === "close-all") closeAll();
  } catch (error) {
    sendError(
      undefined,
      undefined,
      error instanceof Error ? error.message : "Invalid terminal worker message."
    );
  }
});

process.on("SIGTERM", () => {
  closeAll();
  process.exit(0);
});

process.on("SIGINT", () => {
  closeAll();
  process.exit(0);
});