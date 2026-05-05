import { existsSync, statSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";

const root = process.cwd();
const report = [];
let failed = false;

function mark(ok, label, detail = "") {
  const status = ok ? "PASS" : "FAIL";
  const line = `${status}  ${label}${detail ? ` — ${detail}` : ""}`;
  report.push(line);
  console.log(line);

  if (!ok) {
    failed = true;
  }
}

function checkFile(file, minBytes = 1) {
  const fullPath = path.join(root, file);

  if (!existsSync(fullPath)) {
    mark(false, `File exists: ${file}`, "missing");
    return;
  }

  const size = statSync(fullPath).size;
  mark(size >= minBytes, `File not empty: ${file}`, `${size} bytes`);
}

function run(label, command, args) {
  console.log(`\n▶ ${label}`);
  console.log(`  ${command} ${args.join(" ")}`);

  const result = spawnSync(command, args, {
    cwd: root,
    stdio: "inherit",
    shell: false
  });

  mark(result.status === 0, label, `exit ${result.status}`);

  return result.status === 0;
}

console.log("\nAtlas Studio Release Check\n");

console.log("Checking release docs...");
checkFile("README.md", 1000);
checkFile("EXTENSIONS.md", 1000);
checkFile("RELEASE_CHECKLIST.md", 1000);

console.log("\nChecking package foundation files...");
const packageFiles = [
  "packages/contracts/src/index.ts",
  "packages/contracts/tsconfig.json",
  "packages/extension-api/src/index.ts",
  "packages/extension-api/tsconfig.json",
  "packages/extension/src/index.ts",
  "packages/extension/tsconfig.json",
  "packages/model-service/src/index.ts",
  "packages/model-service/tsconfig.json",
  "packages/workspace-service/src/index.ts",
  "packages/workspace-service/tsconfig.json"
];

for (const file of packageFiles) {
  checkFile(file, 100);
}

console.log("\nChecking TypeScript foundation packages...");
run("contracts tsc", "pnpm", ["exec", "tsc", "-p", "packages/contracts/tsconfig.json"]);
run("extension-api tsc", "pnpm", ["exec", "tsc", "-p", "packages/extension-api/tsconfig.json"]);
run("extension service tsc", "pnpm", ["exec", "tsc", "-p", "packages/extension/tsconfig.json"]);
run("model-service tsc", "pnpm", ["exec", "tsc", "-p", "packages/model-service/tsconfig.json"]);
run("workspace-service tsc", "pnpm", ["exec", "tsc", "-p", "packages/workspace-service/tsconfig.json"]);

console.log("\nChecking main app builds...");
run("terminal-service build", "pnpm", ["--filter", "@atlas/terminal-service", "build"]);
run("ui build", "pnpm", ["--filter", "@atlas/ui", "build"]);
run("desktop-shell build", "pnpm", ["--filter", "@atlas/desktop-shell", "build"]);

const output = [
  "# Atlas Studio Automated Release Check",
  "",
  `Date: ${new Date().toISOString()}`,
  "",
  "```text",
  ...report,
  "```",
  "",
  failed
    ? "Result: FAILED — fix the failed items before release."
    : "Result: PASSED — automated checks passed. Manual UI checklist still required."
].join("\n");

writeFileSync(path.join(root, "RELEASE_CHECK_REPORT.md"), output, "utf8");

console.log("\nReport written to RELEASE_CHECK_REPORT.md");

if (failed) {
  process.exit(1);
}

process.exit(0);
