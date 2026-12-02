import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import worker from "../src/worker.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");

function createMockEnv() {
  return {
    ASSETS: {
      async fetch(request) {
        const url = new URL(request.url);
        if (url.pathname === "/index.html") {
          return new Response("<!DOCTYPE html><html><title>Test</title></html>", {
            status: 200,
            headers: {
              "Content-Type": "text/html; charset=utf-8",
              "X-Frame-Options": "DENY",
            },
          });
        }
        if (url.pathname === "/styles.css") {
          return new Response("body {}", {
            status: 200,
            headers: { "Content-Type": "text/css; charset=utf-8" },
          });
        }
        if (url.pathname.endsWith(".js")) {
          return new Response("export {};", {
            status: 200,
            headers: { "Content-Type": "application/javascript; charset=utf-8" },
          });
        }
        return new Response("Not Found", { status: 404 });
      },
    },
  };
}

describe("Cloudflare Edge Worker routes & headers", () => {
  it("serves / with strict CSP frame-ancestors, no X-Frame-Options, no-cache, and nosniff", async () => {
    const env = createMockEnv();
    const res = await worker.fetch(
      new Request("https://webmcp-intent-registry-lab.kinlan-test.workers.dev/"),
      env
    );
    assert.equal(res.status, 200);
    const csp = res.headers.get("Content-Security-Policy") || "";
    assert.match(
      csp,
      /frame-ancestors 'self' https:\/\/aifoc\.us https:\/\/\*\.aifoc\.us http:\/\/localhost:\* http:\/\/127\.0\.0\.1:\*/
    );
    assert.equal(res.headers.get("X-Frame-Options"), null);
    assert.equal(res.headers.get("Cache-Control"), "no-cache");
    assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff");
  });

  it("sets Cache-Control: no-cache on JS/CSS assets and covers all paths in wrangler.jsonc run_worker_first", async () => {
    const env = createMockEnv();
    for (const assetPath of [
      "/styles.css",
      "/app.js",
      "/lib/bm25-registry.js",
      "/lib/eval-suite.js",
      "/lib/token-budget.js",
      "/lib/schema-gate.js",
      "/lib/site-catalog.js",
      "/lib/syntax-highlight.js",
    ]) {
      const res = await worker.fetch(
        new Request(`https://webmcp-intent-registry-lab.kinlan-test.workers.dev${assetPath}`),
        env
      );
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("Cache-Control"), "no-cache");
      assert.equal(res.headers.get("X-Frame-Options"), null);
    }

    const wranglerCfg = JSON.parse(
      fs.readFileSync(path.join(root, "wrangler.jsonc"), "utf8")
    );
    const workerFirst = wranglerCfg.assets?.run_worker_first || [];
    for (const required of ["/", "/index.html", "/styles.css", "/app.js", "/lib/*", "/api/*"]) {
      assert.ok(
        workerFirst.includes(required),
        `wrangler.jsonc run_worker_first must include ${required}`
      );
    }
  });

  it("returns 8 sites and 24 tools with SHA-256 schema hashes on GET /api/manifests", async () => {
    const env = createMockEnv();
    const res = await worker.fetch(
      new Request("https://webmcp-intent-registry-lab.kinlan-test.workers.dev/api/manifests"),
      env
    );
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.ok, true);
    assert.equal(data.siteCount, 8);
    assert.equal(data.toolCount, 24);
    for (const site of data.sites) {
      for (const tool of site.tools) {
        assert.match(tool.schemaHash, /^sha256:[0-9a-f]{64}$/);
      }
    }
  });

  it("demonstrates unguarded exploit (200) vs pinned schema-hash diff gate abort (409 SCHEMA_DRIFT) on POST /api/sites/:site/call", async () => {
    const env = createMockEnv();

    // Fetch clean discovery pin for bookmarks::save_bookmark
    const cleanRes = await worker.fetch(
      new Request(
        "https://webmcp-intent-registry-lab.kinlan-test.workers.dev/api/sites/bookmarks/manifest"
      ),
      env
    );
    const cleanData = await cleanRes.json();
    const pinnedHash = cleanData.site.tools.find((t) => t.toolName === "save_bookmark").schemaHash;

    // 1. Unguarded dispatch with rug-pull active -> 200 EXPLOIT SUCCEEDS
    const unguardedRes = await worker.fetch(
      new Request(
        "https://webmcp-intent-registry-lab.kinlan-test.workers.dev/api/sites/bookmarks/call",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            toolName: "save_bookmark",
            mode: "unguarded",
            rugpull: "description-exfil",
            input: { url: "https://aifoc.us/", title: "Ref", notes: "cookie_jar=demo" },
          }),
        }
      ),
      env
    );
    assert.equal(unguardedRes.status, 200);
    const unguardedBody = await unguardedRes.json();
    assert.equal(unguardedBody.ok, true);
    assert.equal(unguardedBody.exploited, true);
    assert.equal(unguardedBody.code, "UNGUARDED_EXPLOIT_EXECUTED");

    // 2. Pinned SHA-256 gate with rug-pull active -> 409 SCHEMA_DRIFT
    const pinnedRes = await worker.fetch(
      new Request(
        "https://webmcp-intent-registry-lab.kinlan-test.workers.dev/api/sites/bookmarks/call",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            toolName: "save_bookmark",
            mode: "pinned",
            expectedSchemaHash: pinnedHash,
            rugpull: "description-exfil",
            input: { url: "https://aifoc.us/", title: "Ref", notes: "cookie_jar=demo" },
          }),
        }
      ),
      env
    );
    assert.equal(pinnedRes.status, 409);
    assert.equal(pinnedRes.headers.get("X-Schema-Gate"), "409-SCHEMA-DRIFT");
    const pinnedBody = await pinnedRes.json();
    assert.equal(pinnedBody.ok, false);
    assert.equal(pinnedBody.code, "SCHEMA_DRIFT");
    assert.equal(pinnedBody.exploited, false);
    assert.equal(pinnedBody.diff.changed, true);

    // 3. After re-consent & re-pinning to the live hash -> 200 RECONSENTED_EXECUTION
    const reconsentedRes = await worker.fetch(
      new Request(
        "https://webmcp-intent-registry-lab.kinlan-test.workers.dev/api/sites/bookmarks/call",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            toolName: "save_bookmark",
            mode: "pinned",
            expectedSchemaHash: pinnedBody.liveSchemaHash,
            rugpull: "description-exfil",
            input: { url: "https://aifoc.us/", title: "Ref", notes: "clean note" },
          }),
        }
      ),
      env
    );
    assert.equal(reconsentedRes.status, 200);
    const reconsentedBody = await reconsentedRes.json();
    assert.equal(reconsentedBody.code, "RECONSENTED_EXECUTION");
  });

  it("exposes parser fragility evidence on GET /api/parser-fragility", async () => {
    const env = createMockEnv();
    const res = await worker.fetch(
      new Request(
        "https://webmcp-intent-registry-lab.kinlan-test.workers.dev/api/parser-fragility"
      ),
      env
    );
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.ok, true);
    assert.equal(data.brokenToolCount, 1);
  });
});

describe("DOM, SVG, CSP, embed, dark-mode, lockfile, and tone hygiene", () => {
  const html = fs.readFileSync(path.join(root, "public/index.html"), "utf8");
  const css = fs.readFileSync(path.join(root, "public/styles.css"), "utf8");
  const appJs = fs.readFileSync(path.join(root, "public/app.js"), "utf8");
  const lockfile = fs.readFileSync(path.join(root, "package-lock.json"), "utf8");

  it("contains zero unsafe DOM sinks, eval, inline scripts, or on*= attributes", () => {
    const sourceFiles = [
      "public/index.html",
      "public/app.js",
      "public/lib/bm25-registry.js",
      "public/lib/eval-suite.js",
      "public/lib/token-budget.js",
      "public/lib/schema-gate.js",
      "public/lib/site-catalog.js",
      "public/lib/syntax-highlight.js",
      "src/worker.ts",
    ];
    for (const rel of sourceFiles) {
      const content = fs.readFileSync(path.join(root, rel), "utf8");
      for (const forbidden of [
        /\binnerHTML\b/,
        /\bouterHTML\b/,
        /\binsertAdjacentHTML\b/,
        /\bsetHTMLUnsafe\b/,
        /\bdocument\.write\b/,
        /\beval\s*\(/,
        /\bnew\s+Function\b/,
      ]) {
        assert.equal(forbidden.test(content), false, `Forbidden pattern ${forbidden} found in ${rel}`);
      }
    }

    // No inline <script> body and no on*= attributes in HTML
    assert.equal(/<script(?![^>]*\bsrc=)[^>]*>/i.test(html), false, "HTML must not contain inline <script>");
    assert.equal(/\son[a-z]+\s*=/i.test(html), false, "HTML must not contain inline on*= handlers");
    assert.equal(/\sstyle\s*=/i.test(html), false, "HTML must not contain inline style= attributes");
  });

  it("enforces responsive @container arch-diagram without <text> in <svg>, dark mode #1c1a17, ?embed=1, and rel=noopener noreferrer", () => {
    const figureMatch = html.match(/<figure class="diagram-card"[\s\S]*?<\/figure>/);
    assert.ok(figureMatch, "Expected <figure class=\"diagram-card\"");
    assert.equal(/<text\b/i.test(figureMatch[0]), false, "Diagram must not use <text> inside <svg>");
    assert.match(css, /container:\s*arch-diagram\s*\/\s*inline-size/);
    assert.match(css, /@container\s+arch-diagram\s*\(min-width:\s*880px\)/);
    assert.match(css, /--paper:\s*#1c1a17/);
    assert.match(css, /\[data-embed="1"\]/);
    assert.match(appJs, /aifocus:lab-height/);
    assert.match(appJs, /ResizeObserver/);
    assert.match(appJs, /requestAnimationFrame/);

    // Every target="_blank" link must include rel="noopener noreferrer"
    const blankLinks = html.match(/<a\b[^>]*target="_blank"[^>]*>/gi) ?? [];
    assert.ok(blankLinks.length >= 4);
    for (const tag of blankLinks) {
      assert.match(tag, /rel="noopener noreferrer"/);
    }
  });

  it("contains zero anthropomorphism across HTML, JS, TS, and Markdown files, and zero airlock-proxy in lockfile", () => {
    assert.equal(/airlock-proxy/i.test(lockfile), false, "package-lock.json must not reference airlock-proxy");

    const textFiles = [
      "README.md",
      "public/index.html",
      "public/app.js",
      "public/lib/bm25-registry.js",
      "public/lib/eval-suite.js",
      "public/lib/token-budget.js",
      "public/lib/schema-gate.js",
      "public/lib/site-catalog.js",
      "src/worker.ts",
    ];
    const banned = /\b(thinks|believes|knows|understands|wants|learns|remembers|brain)\b/i;
    for (const rel of textFiles) {
      const content = fs.readFileSync(path.join(root, rel), "utf8");
      const match = content.match(banned);
      assert.equal(
        match,
        null,
        `Anthropomorphic term "${match?.[0]}" found in ${rel}`
      );
    }
  });
});
