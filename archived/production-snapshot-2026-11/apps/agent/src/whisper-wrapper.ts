// whisper-wrapper.ts
// Node.js wrapper for whisper.cpp CLI

import { spawn } from "child_process";
import * as path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const WHISPER_PATH = process.env.WHISPER_PATH || path.resolve(__dirname, "../../../bin/whisper.cpp/whisper");
const DEFAULT_MODEL_DIR = process.env.WHISPER_MODEL_DIR || path.resolve(__dirname, "../../../bin/whisper.cpp/models");
const DEFAULT_MODEL = path.join(DEFAULT_MODEL_DIR, "ggml-tiny.en.bin");

type TranscribeOptions = {
  model?: string;
  language?: string;
};

export async function transcribeAudioWithWhisper(
  filePath: string,
  options: TranscribeOptions = {},
): Promise<string> {
  return new Promise((resolve, reject) => {
    const modelPath = options.model || DEFAULT_MODEL;
    const language = options.language || "en";

    const args = [
      "-m",
      modelPath,
      "-l",
      language,
      "-f",
      filePath,
      "-otxt",
      "-of",
      "-", // output to stdout
    ];

    const proc = spawn(WHISPER_PATH, args, { stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    let error = "";

    proc.stdout.on("data", (data) => {
      output += data.toString();
    });

    proc.stderr.on("data", (data) => {
      error += data.toString();
    });

    proc.on("close", (code) => {
      if (code === 0) {
        resolve(output.trim());
      } else {
        reject(new Error(`Whisper exited with code ${code}: ${error}`));
      }
    });

    proc.on("error", (err) => {
      reject(err);
    });
  });
}
