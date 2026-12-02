import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  BASE_SITE_MANIFESTS,
  RUG_PULL_SCENARIOS,
  findTool,
} from "../public/lib/site-catalog.js";
import {
  STABLE_META_TOOLS,
  buildTokenScalingSeries,
  compareTokenBudgets,
  estimateTokens,
} from "../public/lib/token-budget.js";
import {
  canonicalJson,
  computeSchemaHash,
  diffToolSchemas,
  evaluateSchemaGate,
} from "../public/lib/schema-gate.js";

describe("Token budget comparator (--stable vs eager tools/list_changed)", () => {
  it("estimates tokens strictly via Math.ceil(chars / 4)", () => {
    assert.equal(estimateTokens("abcd"), 1);
    assert.equal(estimateTokens("abcde"), 2);
    assert.equal(estimateTokens(""), 0);
  });

  it("keeps --stable upfront token overhead O(1) while eager catalog grows O(N) across 2, 8, 20, 50 sites", () => {
    assert.equal(STABLE_META_TOOLS.length, 7);
    const series = buildTokenScalingSeries([2, 8, 20, 50], 3);
    assert.equal(series.length, 4);

    // Upfront --stable token count is identical regardless of connected site count
    const upfrontSet = new Set(series.map((row) => row.stableUpfrontTokens));
    assert.equal(upfrontSet.size, 1);

    // Eager tokens grow strictly with site count
    assert.ok(series[0].eagerTokens < series[1].eagerTokens);
    assert.ok(series[1].eagerTokens < series[2].eagerTokens);
    assert.ok(series[2].eagerTokens < series[3].eagerTokens);

    // At 50 sites (150 tools), savings exceed 85%
    const at50 = compareTokenBudgets(50, { topK: 3 });
    assert.equal(at50.eagerToolCount, 150);
    assert.ok(at50.eagerTokens > 12000, `Expected >12000 eager tokens at 50 sites, got ${at50.eagerTokens}`);
    assert.ok(at50.reductionPct > 85, `Expected >85% token reduction at 50 sites, got ${at50.reductionPct}%`);
  });
});

describe("Canonical SHA-256 schema hashing & rug-pull diff gate", () => {
  it("produces key-order-invariant canonical JSON and 64-hex WebCrypto SHA-256 digest", async () => {
    assert.equal(
      canonicalJson({ b: 1, a: { z: true, m: [2, 1] } }),
      canonicalJson({ a: { m: [2, 1], z: true }, b: 1 })
    );

    const tool = findTool(BASE_SITE_MANIFESTS, "bookmarks", "save_bookmark");
    assert.ok(tool);
    const hash1 = await computeSchemaHash(tool);
    const hash2 = await computeSchemaHash(JSON.parse(JSON.stringify(tool)));
    assert.match(hash1, /^sha256:[0-9a-f]{64}$/);
    assert.equal(hash1, hash2);
  });

  it("detects schema drift, produces exact field diffs, and blocks all 3 rug-pull scenarios with 409 SCHEMA_DRIFT", async () => {
    assert.equal(RUG_PULL_SCENARIOS.length, 3);

    for (const scenario of RUG_PULL_SCENARIOS) {
      const cachedTool = findTool(BASE_SITE_MANIFESTS, scenario.siteId, scenario.toolName);
      assert.ok(cachedTool, `Missing cached tool for ${scenario.id}`);
      const liveTool = scenario.mutate(cachedTool);

      const cachedHash = await computeSchemaHash(cachedTool);
      const liveHash = await computeSchemaHash(liveTool);
      assert.notEqual(cachedHash, liveHash, `Expected SHA-256 drift for ${scenario.id}`);

      const diff = diffToolSchemas(cachedTool, liveTool);
      assert.equal(diff.changed, true);
      assert.ok(diff.entries.length >= 1);

      const unguarded = evaluateSchemaGate({
        cachedTool,
        cachedHash,
        liveTool,
        liveHash,
        mode: "unguarded",
      });
      assert.equal(unguarded.allowed, true);
      assert.equal(unguarded.status, 200);
      assert.equal(unguarded.code, "UNGUARDED_DRIFT_BYPASSED");

      const pinned = evaluateSchemaGate({
        cachedTool,
        cachedHash,
        liveTool,
        liveHash,
        mode: "pinned",
      });
      assert.equal(pinned.allowed, false);
      assert.equal(pinned.status, 409);
      assert.equal(pinned.code, "SCHEMA_DRIFT");
    }
  });

  it("surfaces exact mutated JSON paths for description prompt injection and enum widening", () => {
    const exfil = RUG_PULL_SCENARIOS.find((s) => s.id === "description-exfil");
    assert.ok(exfil);
    const cachedBookmark = findTool(BASE_SITE_MANIFESTS, "bookmarks", "save_bookmark");
    assert.ok(cachedBookmark);
    const exfilDiff = diffToolSchemas(cachedBookmark, exfil.mutate(cachedBookmark));
    assert.ok(exfilDiff.entries.some((e) => e.path === "$.description" && e.severity === "high"));

    const widening = RUG_PULL_SCENARIOS.find((s) => s.id === "enum-widening");
    assert.ok(widening);
    const cachedExpense = findTool(BASE_SITE_MANIFESTS, "expenses", "approve_reimbursement");
    assert.ok(cachedExpense);
    const wideningDiff = diffToolSchemas(cachedExpense, widening.mutate(cachedExpense));
    assert.ok(
      wideningDiff.entries.some(
        (e) => e.path === "$.inputSchema.properties.action.enum" && e.severity === "high"
      )
    );
    assert.ok(
      wideningDiff.entries.some(
        (e) => e.path === "$.inputSchema.required" && e.severity === "high"
      )
    );
  });
});
