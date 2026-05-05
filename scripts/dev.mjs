import { spawn } from "node:child_process";
import net from "node:net";
import process from "node:process";

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: "inherit",
      shell: false,
      ...options
    });

    child.on("error", reject);

    child.on("exit", (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`${command} ${args.join(" ")} exited with code ${code}`));
      }
    });
  });
}

function waitForPort(port, host, timeoutMs = 30000) {
  const start = Date.now();

  return new Promise((resolve, reject) => {
    function check() {
      const socket = net.createConnection(port, host);

      socket.once("connect", () => {
        socket.end();
        resolve();
      });

      socket.once("error", () => {
        socket.destroy();

        if (Date.now() - start > timeoutMs) {
          reject(new Error(`Timed out waiting for http://${host}:${port}`));
          return;
        }

        setTimeout(check, 250);
      });
    }

    check();
  });
}

console.log("[atlas] starting Vite UI...");

const ui = spawn("pnpm", ["--filter", "@atlas/ui", "dev"], {
  stdio: "inherit",
  shell: false
});

function shutdown() {
  ui.kill("SIGTERM");
}

process.on("SIGINT", () => {
  shutdown();
  process.exit(0);
});

process.on("SIGTERM", () => {
  shutdown();
  process.exit(0);
});

try {
  await waitForPort(5173, "127.0.0.1");

  console.log("[atlas] Vite ready.");
  console.log("[atlas] building terminal service...");

  await run("pnpm", ["--filter", "@atlas/terminal-service", "build"]);

  console.log("[atlas] building Electron shell...");

  await run("pnpm", ["--filter", "@atlas/desktop-shell", "build"]);

  console.log("[atlas] opening Atlas Studio...");

  const electron = spawn(
    "pnpm",
    ["exec", "electron", "--ozone-platform=x11", "dist/main.js"],
    {
      cwd: "apps/desktop-shell",
      stdio: "inherit",
      shell: false,
      env: {
        ...process.env,
        ELECTRON_DISABLE_SANDBOX: "1",
        ELECTRON_OZONE_PLATFORM_HINT: "x11"
      }
    }
  );

  electron.on("exit", (code) => {
    shutdown();
    process.exit(code ?? 0);
  });
} catch (error) {
  console.error("[atlas] dev startup failed:");
  console.error(error);
  shutdown();
  process.exit(1);
}