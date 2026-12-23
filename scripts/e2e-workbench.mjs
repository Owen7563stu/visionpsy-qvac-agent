#!/usr/bin/env node
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number(process.env.E2E_PORT || 3528);
const BASE_URL = `http://127.0.0.1:${PORT}`;
const CHROME_PATH = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const QA_DIR =
  process.env.QA_SCREENSHOT_DIR ||
  path.join(os.tmpdir(), "visionpsy-qa");

fs.mkdirSync(QA_DIR, { recursive: true });

async function waitForServer(url, timeoutMs = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Server at ${url} did not become ready within ${timeoutMs}ms`);
}

async function main() {
  const server = spawn(
    path.join(ROOT, "node_modules", ".bin", "next"),
    ["start", "--port", String(PORT)],
    {
      cwd: ROOT,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, NODE_ENV: "production" },
    }
  );

  const consoleErrors = [];
  const pageErrors = [];
  const httpErrors = [];

  let browser;
  try {
    await waitForServer(BASE_URL);

    browser = await chromium.launch({
      headless: true,
      ...(fs.existsSync(CHROME_PATH) ? { executablePath: CHROME_PATH } : {}),
    });

    // 1. Desktop 1440x900 full walkthrough
    const desktopCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
    });
    const page = await desktopCtx.newPage();

    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("response", (res) => {
      if (res.status() >= 400 && !res.url().includes("/api/visionpsy")) {
        httpErrors.push(`${res.status()} ${res.url()}`);
      }
    });

    await page.goto(BASE_URL, { waitUntil: "networkidle" });
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(QA_DIR, "01-desktop-inspector-original.png") });

    // Switch to Rearranged layout & scrub to Step 2
    await page.getByRole("button", { name: /03 · Rearranged/i }).click();
    await page.getByRole("button", { name: /Step 2:/i }).click();
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(QA_DIR, "02-desktop-inspector-rearranged-step2.png") });

    // Switch to Duplicate Twin Safe-Stop scenario
    await page.getByRole("button", { name: /05 · Identical Twins/i }).click();
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(QA_DIR, "03-desktop-inspector-duplicate-stop.png") });

    // Switch to Tab 3: Failure Boundaries & Research Notes
    await page.getByRole("button", { name: /03 · Failure Boundaries/i }).click();
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(QA_DIR, "04-desktop-diagnostics-tab.png") });

    // Switch to Tab 2: Live Layout Sandbox
    await page.getByRole("button", { name: /02 · Live Layout Sandbox/i }).click();
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(QA_DIR, "05-desktop-sandbox-tab.png") });

    // Verify SSRF guard on /api/visionpsy blocks non-loopback hosts with HTTP 400
    const ssrfRes = await fetch(`${BASE_URL}/api/visionpsy`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        baseUrl: "https://example.com/v1",
        imageBase64: "iVBORw0KGgo=",
        prompt: "test",
      }),
    });
    if (ssrfRes.status !== 400) {
      throw new Error(`Expected /api/visionpsy SSRF check to return 400, got ${ssrfRes.status}`);
    }

    await desktopCtx.close();

    // 2. Mobile 390x844 responsive check + zero horizontal scroll overflow
    const mobileCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
    });
    const mPage = await mobileCtx.newPage();
    mPage.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(`[mobile] ${msg.text()}`);
    });
    mPage.on("pageerror", (err) => pageErrors.push(`[mobile] ${err.message}`));

    await mPage.goto(BASE_URL, { waitUntil: "networkidle" });
    await mPage.waitForTimeout(300);

    const overflowPx = await mPage.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    );
    if (overflowPx > 1) {
      throw new Error(`Mobile horizontal overflow detected: +${overflowPx}px`);
    }

    await mPage.screenshot({ path: path.join(QA_DIR, "06-mobile-390x844.png"), fullPage: false });
    await mobileCtx.close();

    if (consoleErrors.length || pageErrors.length || httpErrors.length) {
      throw new Error(
        JSON.stringify({ consoleErrors, pageErrors, httpErrors }, null, 2)
      );
    }

    console.log(
      `[PASS] E2E Workbench verified on desktop (1440x900) and mobile (390x844): 0 console errors, 0 page errors, 0 HTTP asset errors, SSRF loopback guard 400 verified. Screenshots saved to ${QA_DIR}`
    );
  } finally {
    if (browser) await browser.close();
    server.kill("SIGTERM");
  }
}

main().catch((err) => {
  console.error(`[FAIL] ${err instanceof Error ? err.stack || err.message : String(err)}`);
  process.exit(1);
});
