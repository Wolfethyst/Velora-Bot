#!/usr/bin/env node
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const sourceDir = path.join(__dirname, "..", "agent-bundle", "node_modules");
const destDir = path.join(__dirname, "..", "agent-bundle", "node_modules_flat");
const pnpmDir = path.join(sourceDir, ".pnpm");

/**
 * Recursively copy all files, following symlinks completely
 */
function copyDirDeref(src, dst, depth = 0) {
  if (!fs.existsSync(src)) {
    console.log(`⚠ Source does not exist: ${src}`);
    return;
  }

  // Get real path to follow symlinks
  let realSrc;
  try {
    realSrc = fs.realpathSync(src);
  } catch (err) {
    console.error(`❌ Failed to resolve: ${src}`, err.message);
    return;
  }

  // Create destination directory
  if (!fs.existsSync(dst)) {
    fs.mkdirSync(dst, { recursive: true });
  }

  let entries;
  try {
    entries = fs.readdirSync(realSrc);
  } catch (err) {
    console.error(`❌ Failed to read: ${realSrc}`, err.message);
    return;
  }

  for (const entry of entries) {
    // Skip .pnpm directory - we don't need the virtual store in the flattened output
    if (entry === ".pnpm") {
      continue;
    }

    const srcPath = path.join(realSrc, entry);
    const dstPath = path.join(dst, entry);

    let stat;
    try {
      stat = fs.lstatSync(srcPath);
    } catch (err) {
      console.error(`❌ Failed to stat: ${srcPath}`, err.message);
      continue;
    }

    try {
      if (stat.isSymbolicLink()) {
        // Follow symlinks by resolving to real path
        const realPath = fs.realpathSync(srcPath);
        const realStat = fs.statSync(realPath);
        if (realStat.isDirectory()) {
          // Recursively copy directory
          copyDirDeref(realPath, dstPath, depth + 1);
        } else {
          // Copy file
          fs.copyFileSync(realPath, dstPath);
        }
      } else if (stat.isDirectory()) {
        // Recursively copy directory
        copyDirDeref(srcPath, dstPath, depth + 1);
      } else {
        // Copy file
        fs.copyFileSync(srcPath, dstPath);
      }
    } catch (err) {
      console.error(`❌ Failed to copy ${srcPath} -> ${dstPath}:`, err.message);
      // Continue with other files
    }
  }
}

console.log(`📦 Flattening node_modules from ${sourceDir}...`);
if (fs.existsSync(destDir)) {
  console.log(`🗑️  Removing existing flattened directory...`);
  fs.rmSync(destDir, { recursive: true, force: true });
}

try {
  copyDirDeref(sourceDir, destDir);
  console.log(`✅ Flattened successfully to ${destDir}`);

  // Verify fastify exists
  const fastifyPath = path.join(destDir, "fastify");
  if (fs.existsSync(fastifyPath)) {
    console.log(`✓ Verified: fastify exists at ${fastifyPath}`);
  } else {
    console.error(`❌ ERROR: fastify not found in flattened output!`);
    process.exit(1);
  }

  // Replace original with flat version
  console.log(`🔄 Replacing original node_modules...`);
  fs.rmSync(sourceDir, { recursive: true, force: true });
  fs.renameSync(destDir, sourceDir);
  console.log(`✅ node_modules flattened successfully`);
} catch (err) {
  console.error(`❌ Fatal error during flattening:`, err);
  process.exit(1);
}

