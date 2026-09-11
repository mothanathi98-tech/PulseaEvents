#!/usr/bin/env node

import { createHash } from "node:crypto";

const urls = process.argv.slice(2);

if (urls.length === 0) {
  console.error("Usage: node scripts/generate-sri.mjs <https-url> [<https-url> ...]");
  process.exit(1);
}

for (const url of urls) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    console.error(`Invalid URL: ${url}`);
    process.exitCode = 1;
    continue;
  }

  if (parsed.protocol !== "https:") {
    console.error(`Refusing non-HTTPS URL: ${url}`);
    process.exitCode = 1;
    continue;
  }

  try {
    const response = await fetch(url, { redirect: "error" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    const digest = createHash("sha384").update(bytes).digest("base64");
    console.log(`${url}\n  integrity="sha384-${digest}"\n`);
  } catch (error) {
    console.error(`Failed to fetch ${url}: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
