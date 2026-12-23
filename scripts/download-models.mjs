#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MODEL_DIR = process.env.VISIONPSY_MODEL_DIR
  ? path.resolve(process.env.VISIONPSY_MODEL_DIR)
  : path.join(ROOT, "models", "VisionPsy2-850M-GGUF");

const FILES = [
  {
    name: "VisionPsy2-850M-q4_k_m-imat.gguf",
    url: "https://huggingface.co/qvac/VisionPsy2-850M-GGUF/resolve/main/VisionPsy2-850M-q4_k_m-imat.gguf",
    bytes: 463741120,
    sha256: "099b4eb34a15721bcc30f0213b8e46de86b2a7a4408b9d3c27cb1770233b4c46",
  },
  {
    name: "mmproj-VisionPsy2-850M-q8.gguf",
    url: "https://huggingface.co/qvac/VisionPsy2-850M-GGUF/resolve/main/mmproj-VisionPsy2-850M-q8.gguf",
    bytes: 113564288,
    sha256: "fb80f1cd24bc14b359cc19e5507bcd27b002b52bf82efe9e2810fed435cbc5d8",
  },
];

async function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  const stream = fs.createReadStream(filePath);
  for await (const chunk of stream) {
    hash.update(chunk);
  }
  return hash.digest("hex");
}

async function downloadWithVerify(entry) {
  const dest = path.join(MODEL_DIR, entry.name);
  if (fs.existsSync(dest)) {
    const stat = fs.statSync(dest);
    if (stat.size === entry.bytes) {
      const digest = await sha256File(dest);
      if (digest === entry.sha256) {
        console.log(`[ok] ${entry.name} verified (${(stat.size / 1048576).toFixed(1)} MiB, sha256:${digest.slice(0, 12)})`);
        return;
      }
    }
  }

  console.log(`[download] Fetching ${entry.name} from qvac/VisionPsy2-850M-GGUF...`);
  const res = await fetch(entry.url, { redirect: "follow" });
  if (!res.ok || !res.body) {
    throw new Error(`HTTP ${res.status} while downloading ${entry.url}`);
  }

  const tmpDest = `${dest}.part`;
  await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(tmpDest));
  const digest = await sha256File(tmpDest);
  if (digest !== entry.sha256) {
    fs.unlinkSync(tmpDest);
    throw new Error(`SHA-256 mismatch for ${entry.name}: expected ${entry.sha256}, got ${digest}`);
  }
  fs.renameSync(tmpDest, dest);
  console.log(`[ok] ${entry.name} saved and verified (sha256:${digest.slice(0, 12)})`);
}

async function main() {
  fs.mkdirSync(MODEL_DIR, { recursive: true });
  for (const entry of FILES) {
    await downloadWithVerify(entry);
  }
  console.log(`[ready] QVAC VisionPsy2-850M GGUF weights ready at ${MODEL_DIR}`);
}

main().catch((err) => {
  console.error(`[error] ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
