import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export type CSharpRunInput = {
  code: string;
  timeoutMs: number;
  preferredRunner?: string;
};

export type CSharpRunResult = {
  ok: boolean;
  runner: "dotnet-script" | "csi" | "none";
  stdout: string;
  stderr: string;
  exitCode: number | null;
};

async function commandExists(command: string): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn("which", [command], { stdio: "ignore" });
    child.on("close", (code) => resolve(code === 0));
    child.on("error", () => resolve(false));
  });
}

async function detectRunner(preferredRunner?: string): Promise<"dotnet-script" | "csi" | "none"> {
  if (preferredRunner === "dotnet-script" && (await commandExists("dotnet-script"))) {
    return "dotnet-script";
  }
  if (preferredRunner === "csi" && (await commandExists("csi"))) {
    return "csi";
  }
  if (await commandExists("dotnet-script")) {
    return "dotnet-script";
  }
  if (await commandExists("csi")) {
    return "csi";
  }
  return "none";
}

export { detectRunner };

function runProcess(command: string, args: string[], timeoutMs: number): Promise<CSharpRunResult> {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      stdio: ["ignore", "pipe", "pipe"]
    });

    let stdout = "";
    let stderr = "";
    let finished = false;

    const timer = setTimeout(() => {
      if (!finished) {
        stderr += `\nExecution timed out after ${timeoutMs}ms`;
        child.kill("SIGKILL");
      }
    }, timeoutMs);

    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });

    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });

    child.on("close", (code) => {
      finished = true;
      clearTimeout(timer);
      resolve({
        ok: code === 0,
        runner: command === "dotnet-script" ? "dotnet-script" : "csi",
        stdout: stdout.trim(),
        stderr: stderr.trim(),
        exitCode: code
      });
    });

    child.on("error", (error) => {
      finished = true;
      clearTimeout(timer);
      resolve({
        ok: false,
        runner: command === "dotnet-script" ? "dotnet-script" : "csi",
        stdout: stdout.trim(),
        stderr: `${stderr}\n${String(error)}`.trim(),
        exitCode: null
      });
    });
  });
}

export async function runCSharpSnippet(input: CSharpRunInput): Promise<CSharpRunResult> {
  const runner = await detectRunner(input.preferredRunner);

  if (runner === "none") {
    return {
      ok: false,
      runner: "none",
      stdout: "",
      stderr: "No C# runner found. Install dotnet-script or csi.",
      exitCode: null
    };
  }

  const tempDir = await mkdtemp(join(tmpdir(), "velora-csharp-"));
  const scriptPath = join(tempDir, "action.csx");

  try {
    await writeFile(scriptPath, input.code, "utf8");

    if (runner === "dotnet-script") {
      return await runProcess("dotnet-script", [scriptPath], input.timeoutMs);
    }

    return await runProcess("csi", [scriptPath], input.timeoutMs);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}
