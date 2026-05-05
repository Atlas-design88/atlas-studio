const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");

function isElfExecutable(filePath) {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return false;

    const fd = fs.openSync(filePath, "r");
    const buffer = Buffer.alloc(4);
    fs.readSync(fd, buffer, 0, 4, 0);
    fs.closeSync(fd);

    return buffer[0] === 0x7f && buffer[1] === 0x45 && buffer[2] === 0x4c && buffer[3] === 0x46;
  } catch {
    return false;
  }
}

module.exports = async function afterPack(context) {
  if (context.electronPlatformName !== "linux") {
    return;
  }

  const appOutDir = context.appOutDir;

  const candidates = [
    "atlas-studio",
    "Atlas Studio",
    context.packager?.appInfo?.productFilename,
    context.packager?.executableName
  ].filter(Boolean);

  let executableName = null;
  let executablePath = null;

  for (const candidate of candidates) {
    const candidatePath = path.join(appOutDir, candidate);

    if (isElfExecutable(candidatePath)) {
      executableName = candidate;
      executablePath = candidatePath;
      break;
    }
  }

  if (!executablePath) {
    const files = fs.readdirSync(appOutDir).map((file) => {
      const full = path.join(appOutDir, file);
      return `${file} ${isElfExecutable(full) ? "(ELF executable)" : ""}`;
    });

    throw new Error(
      `Could not find Linux Electron executable in ${appOutDir}\nFiles:\n${files.join("\n")}`
    );
  }

  const realExecutableName = `${executableName}-bin`;
  const realExecutablePath = path.join(appOutDir, realExecutableName);

  if (!fs.existsSync(realExecutablePath)) {
    await fsp.rename(executablePath, realExecutablePath);
  }

  const wrapper = `#!/usr/bin/env bash
set -e

HERE="$(cd "$(dirname "$0")" && pwd)"

export ELECTRON_DISABLE_SANDBOX=1
export CHROME_DEVEL_SANDBOX=""

exec "$HERE/${realExecutableName}" --no-sandbox --disable-setuid-sandbox "$@"
`;

  await fsp.writeFile(executablePath, wrapper, "utf8");
  await fsp.chmod(executablePath, 0o755);

  console.log("Atlas Studio Linux executable wrapped:");
  console.log("  wrapper:", executablePath);
  console.log("  real binary:", realExecutablePath);
};
