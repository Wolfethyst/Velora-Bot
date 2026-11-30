import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const appRoot = path.resolve(__dirname, "..");
const workspaceRoot = path.resolve(appRoot, "..", "..");

const assets = [
  {
    label: "dashboard",
    sourceOut: path.join(workspaceRoot, "apps", "dashboard", "out"),
    targetOut: path.join(appRoot, "dashboard-out")
  }
];

for (const asset of assets) {
  if (!fs.existsSync(asset.sourceOut)) {
    throw new Error(`${asset.label} export not found at ${asset.sourceOut}. Run build:web first.`);
  }

  fs.rmSync(asset.targetOut, { recursive: true, force: true });
  fs.cpSync(asset.sourceOut, asset.targetOut, { recursive: true });
  console.log(`Copied ${asset.label} assets to ${asset.targetOut}`);
}
