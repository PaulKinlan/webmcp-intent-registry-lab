# WebMCP Intent Registry Lab

Standalone Cloudflare Worker workbench for **Track 9 (`agent-bridges-and-discovery`)** testing cross-site WebMCP tool discovery, context-window token budgets, and post-discovery schema-drift defense.

## What This Lab Tests

1. **Browser-Native Okapi BM25 Cross-Site Tool Search (`public/lib/bm25-registry.js`)**:
   - Indexes **8 simulated WebMCP publisher origins (24 tools)** across flights, calendar, code review, expenses, maps, bookmarks, inventory, and healthcare triage.
   - Matches `webmcp-relay`'s SQLite FTS5 BM25 field weighting: `(toolName: 8, siteTitle: 6, description: 4, origin: 1, inputSchemaKeys: 1, synonyms: 3)`.
2. **11 Executable Evaluation Queries (`public/lib/eval-suite.js`)**:
   - Adapted from `webmcp-relay/evals/`. Measures `Top-1 Recall@1`, `Top-3 Recall@3`, and `MRR`.
   - Explicitly surfaces lexical-vocabulary mismatch failures (`"book an overnight sleeper"` vs. `reserve_cabin` when curated synonyms are disabled).
3. **Dynamic Retrieval (`--stable`) vs. Eager Full-Catalog (`tools/list_changed`) Token Comparator (`public/lib/token-budget.js`)**:
   - Compares exact serialized `tools/list` JSON token cost (`Math.ceil(chars / 4)`) from 2 to 60 connected sites.
4. **Schema Rug-Pull Diff Gate (`public/lib/schema-gate.js` + `src/worker.ts`)**:
   - Uses WebCrypto `crypto.subtle.digest("SHA-256", ...)` over canonical sorted JSON tool contracts.
   - Compares **Unguarded Name-Only Dispatch** (`200 OK` — exploit succeeds on mutated description, widened enum, or injected parameter) against **Pinned Schema-Hash Diff Gate** (`409 SCHEMA_DRIFT` abort with field-by-field JSON diff before re-consent).
5. **Chrome DevTools MCP Text-Listing Fragility (`GET /api/parser-fragility`)**:
   - Reproduces delimiter truncation in `parseChromeWebmcpListing()` when a tool description embeds `", inputSchema=`.

## Local Commands

```sh
npm run types
npm run check
npm run dev
```

## Live Deployment

- Cloudflare Worker: `https://webmcp-intent-registry-lab.kinlan-test.workers.dev/`
- Embed mode: `https://webmcp-intent-registry-lab.kinlan-test.workers.dev/?embed=1`
