// scripts/download-whisper-model.ts
// Downloads the ggml-tiny.en.bin model automatically if missing
import { createWriteStream, existsSync, mkdirSync } from "fs";
import { basename, resolve } from "path";
import https from "https";
import http from "http";

const MODEL_URL = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.en.bin";
const MODEL_DIR = resolve(__dirname, "../bin/whisper.cpp/models");
const MODEL_PATH = resolve(MODEL_DIR, basename(MODEL_URL));

function downloadModel(url: string, dest: string, maxRedirects = 5): Promise<void> {
  return new Promise((resolve, reject) => {
    const doRequest = (urlToGet: string, redirectsLeft: number) => {
      const getter = urlToGet.startsWith("https:") ? https : http;
      getter.get(urlToGet, (response) => {
        if (response.statusCode && response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
          if (redirectsLeft === 0) {
            reject(new Error("Too many redirects"));
            return;
          }
          doRequest(response.headers.location, redirectsLeft - 1);
          return;
        }
        if (response.statusCode !== 200) {
          reject(new Error(`Failed to download: ${response.statusCode}`));
          return;
        }
        const file = createWriteStream(dest);
        response.pipe(file);
        file.on("finish", () => file.close(() => resolve()));
      }).on("error", (err) => {
        reject(err);
      });
    };
    doRequest(url, maxRedirects);
  });
}

async function ensureModel() {
  if (!existsSync(MODEL_DIR)) mkdirSync(MODEL_DIR, { recursive: true });
  if (existsSync(MODEL_PATH)) {
    console.log("Whisper model already present:", MODEL_PATH);
    return;
  }
  console.log("Downloading Whisper model to:", MODEL_PATH);
  await downloadModel(MODEL_URL, MODEL_PATH);
  console.log("Download complete.");
}

ensureModel().catch((err) => {
  console.error("Failed to download Whisper model:", err);
  process.exit(1);
});
