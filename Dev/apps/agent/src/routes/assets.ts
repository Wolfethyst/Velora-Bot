import type { FastifyInstance } from "fastify";
import { mkdir, readdir, stat, unlink, writeFile, readFile as fsReadFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { z } from "zod";

const soundUploadSchema = z.object({
  fileName: z.string().min(1),
  contentType: z.string().min(1).default("application/octet-stream"),
  dataBase64: z.string().min(1)
});

const mediaUploadSchema = z.object({
  fileName: z.string().min(1),
  contentType: z.string().min(1).default("application/octet-stream"),
  dataBase64: z.string().min(1)
});

function assetsRootDir(): string {
  const configured = process.env.VELORA_DATA_DIR?.trim();
  return configured ? resolve(configured, "assets") : resolve(process.cwd(), "data");
}

function mediaDir(): string {
  return resolve(assetsRootDir(), "media");
}

function soundsDir(): string {
  return resolve(assetsRootDir(), "sounds");
}

function isWithinDir(parentDir: string, candidatePath: string): boolean {
  return candidatePath === parentDir || candidatePath.startsWith(`${parentDir}${sep}`);
}

export function registerAssetsRoutes(app: FastifyInstance): void {
  app.post("/assets/sounds", async (request, reply) => {
    const input = soundUploadSchema.parse(request.body);
    const fileBuffer = Buffer.from(input.dataBase64, "base64");
    if (!fileBuffer.length) {
      return reply.code(400).send({ ok: false, error: "Uploaded sound payload is empty" });
    }

    if (fileBuffer.length > 25 * 1024 * 1024) {
      return reply.code(413).send({ ok: false, error: "Sound file is too large (max 25MB)" });
    }

    const originalName = input.fileName.trim();
    const ext = extname(originalName).toLowerCase();
    const supported = new Set([".mp3", ".wav", ".ogg", ".m4a", ".flac", ".aac"]);
    if (!supported.has(ext)) {
      return reply.code(400).send({ ok: false, error: "Unsupported sound format" });
    }

    const stem = originalName.slice(0, Math.max(1, originalName.length - ext.length));
    const safeStem = stem
      .replace(/[^a-zA-Z0-9._-]+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 64) || "sound";
    const fileName = `${Date.now()}-${safeStem}${ext}`;
    const soundsStorageDir = soundsDir();
    const absolutePath = resolve(soundsStorageDir, fileName);

    await mkdir(soundsStorageDir, { recursive: true });
    await writeFile(absolutePath, fileBuffer);

    return {
      ok: true,
      path: absolutePath,
      fileName,
      bytes: fileBuffer.length
    };
  });

  app.post("/assets/media", async (request, reply) => {
    const input = mediaUploadSchema.parse(request.body);
    const fileBuffer = Buffer.from(input.dataBase64, "base64");
    if (!fileBuffer.length) {
      return reply.code(400).send({ ok: false, error: "Uploaded media payload is empty" });
    }

    if (fileBuffer.length > 50 * 1024 * 1024) {
      return reply.code(413).send({ ok: false, error: "Media file is too large (max 50MB)" });
    }

    const originalName = input.fileName.trim();
    const ext = extname(originalName).toLowerCase();
    const supported = new Set([
      ".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg",
      ".mp4", ".webm", ".mov",
      ".mp3", ".wav", ".ogg", ".m4a", ".flac", ".aac"
    ]);
    if (!supported.has(ext)) {
      return reply.code(400).send({ ok: false, error: `Unsupported media format: ${ext}` });
    }

    const stem = originalName.slice(0, Math.max(1, originalName.length - ext.length));
    const safeStem = stem
      .replace(/[^a-zA-Z0-9._-]+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 64) || "media";
    const fileName = `${Date.now()}-${safeStem}${ext}`;
    const mediaStorageDir = mediaDir();
    const absolutePath = resolve(mediaStorageDir, fileName);

    await mkdir(mediaStorageDir, { recursive: true });
    await writeFile(absolutePath, fileBuffer);

    return {
      ok: true,
      path: absolutePath,
      fileName,
      bytes: fileBuffer.length
    };
  });

  app.get("/assets/media", async (_request, reply) => {
    const mediaStorageDir = mediaDir();
    try {
      await mkdir(mediaStorageDir, { recursive: true });
      const entries = await readdir(mediaStorageDir);
      const files = (await Promise.all(entries.map(async (name) => {
        const filePath = resolve(mediaStorageDir, name);
        const s = await stat(filePath).catch(() => null);
        return s ? { fileName: name, bytes: s.size } : null;
      }))).filter(Boolean);
      return { ok: true, files };
    } catch {
      return reply.send({ ok: true, files: [] });
    }
  });

  app.get("/assets/sounds", async (_request, reply) => {
    const soundsStorageDir = soundsDir();
    try {
      await mkdir(soundsStorageDir, { recursive: true });
      const entries = await readdir(soundsStorageDir);
      const files = (await Promise.all(entries.map(async (name) => {
        const filePath = resolve(soundsStorageDir, name);
        const s = await stat(filePath).catch(() => null);
        return s ? { fileName: name, bytes: s.size } : null;
      }))).filter(Boolean);
      return { ok: true, files };
    } catch {
      return reply.send({ ok: true, files: [] });
    }
  });

  app.delete("/assets/media/:filename", async (request, reply) => {
    const filename = (request.params as { filename: string }).filename;
    const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, "");
    const mediaStorageDir = mediaDir();
    const filePath = resolve(mediaStorageDir, safeName);
    if (!isWithinDir(mediaStorageDir, filePath)) {
      return reply.code(403).send({ ok: false, error: "Forbidden" });
    }
    try {
      await unlink(filePath);
      return { ok: true };
    } catch {
      return reply.code(404).send({ ok: false, error: "Not found" });
    }
  });

  app.delete("/assets/sounds/:filename", async (request, reply) => {
    const filename = (request.params as { filename: string }).filename;
    const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, "");
    const soundsStorageDir = soundsDir();
    const filePath = resolve(soundsStorageDir, safeName);
    if (!isWithinDir(soundsStorageDir, filePath)) {
      return reply.code(403).send({ ok: false, error: "Forbidden" });
    }
    try {
      await unlink(filePath);
      return { ok: true };
    } catch {
      return reply.code(404).send({ ok: false, error: "Not found" });
    }
  });

  app.post("/assets/media/rename", async (request, reply) => {
    const input = request.body as { oldName?: string; newName?: string };
    const oldName = String(input.oldName || "").trim();
    const newName = String(input.newName || "").trim();

    if (!oldName || !newName) {
      return reply.code(400).send({ ok: false, error: "oldName and newName are required" });
    }

    const mediaStorageDir = mediaDir();
    const oldPath = resolve(mediaStorageDir, oldName);

    if (!isWithinDir(mediaStorageDir, oldPath)) {
      return reply.code(403).send({ ok: false, error: "Forbidden" });
    }

    try {
      const ext = extname(oldName).toLowerCase();
      const newStem = newName.slice(0, Math.max(1, newName.length - ext.length));
      const safeStem = newStem
        .replace(/[^a-zA-Z0-9._-]+/g, "-")
        .replace(/-+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 64) || "media";
      const newFileName = `${safeStem}${ext}`;
      const newPath = resolve(mediaStorageDir, newFileName);

      if (!isWithinDir(mediaStorageDir, newPath)) {
        return reply.code(403).send({ ok: false, error: "Forbidden" });
      }

      const { rename: fsRename } = await import("node:fs/promises");
      await fsRename(oldPath, newPath);
      return { ok: true, fileName: newFileName };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return reply.code(400).send({ ok: false, error: `Rename failed: ${msg}` });
    }
  });

  app.post("/assets/sounds/rename", async (request, reply) => {
    const input = request.body as { oldName?: string; newName?: string };
    const oldName = String(input.oldName || "").trim();
    const newName = String(input.newName || "").trim();

    if (!oldName || !newName) {
      return reply.code(400).send({ ok: false, error: "oldName and newName are required" });
    }

    const soundsStorageDir = soundsDir();
    const oldPath = resolve(soundsStorageDir, oldName);

    if (!isWithinDir(soundsStorageDir, oldPath)) {
      return reply.code(403).send({ ok: false, error: "Forbidden" });
    }

    try {
      const ext = extname(oldName).toLowerCase();
      const newStem = newName.slice(0, Math.max(1, newName.length - ext.length));
      const safeStem = newStem
        .replace(/[^a-zA-Z0-9._-]+/g, "-")
        .replace(/-+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 64) || "sound";
      const newFileName = `${safeStem}${ext}`;
      const newPath = resolve(soundsStorageDir, newFileName);

      if (!isWithinDir(soundsStorageDir, newPath)) {
        return reply.code(403).send({ ok: false, error: "Forbidden" });
      }

      const { rename: fsRename } = await import("node:fs/promises");
      await fsRename(oldPath, newPath);
      return { ok: true, fileName: newFileName };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return reply.code(400).send({ ok: false, error: `Rename failed: ${msg}` });
    }
  });

  app.get("/assets/media/:filename", async (request, reply) => {
    const filename = (request.params as { filename: string }).filename;
    const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, "");
    const mediaStorageDir = mediaDir();
    const filePath = resolve(mediaStorageDir, safeName);
    if (!isWithinDir(mediaStorageDir, filePath)) {
      return reply.code(403).send({ error: "Forbidden" });
    }
    try {
      await stat(filePath);
      const ext = extname(safeName).toLowerCase();
      const mimeMap: Record<string, string> = {
        ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif",
        ".webp": "image/webp", ".svg": "image/svg+xml",
        ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime",
        ".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg",
        ".m4a": "audio/mp4", ".flac": "audio/flac", ".aac": "audio/aac"
      };
      reply.header("content-type", mimeMap[ext] ?? "application/octet-stream");
      reply.header("cache-control", "public, max-age=3600");
      return reply.send(await fsReadFile(filePath));
    } catch {
      return reply.code(404).send({ error: "Not found" });
    }
  });

  app.get("/assets/sounds/:filename", async (request, reply) => {
    const filename = (request.params as { filename: string }).filename;
    const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, "");
    const soundsStorageDir = soundsDir();
    const filePath = resolve(soundsStorageDir, safeName);
    if (!isWithinDir(soundsStorageDir, filePath)) {
      return reply.code(403).send({ error: "Forbidden" });
    }
    try {
      await stat(filePath);
      const ext = extname(safeName).toLowerCase();
      const mimeMap: Record<string, string> = {
        ".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg",
        ".m4a": "audio/mp4", ".flac": "audio/flac", ".aac": "audio/aac"
      };
      reply.header("content-type", mimeMap[ext] ?? "application/octet-stream");
      reply.header("cache-control", "public, max-age=3600");
      return reply.send(await fsReadFile(filePath));
    } catch {
      return reply.code(404).send({ error: "Not found" });
    }
  });
}