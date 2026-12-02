import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  BASE_SITE_MANIFESTS,
  PARSER_FRAGILITY_FIXTURE,
  flattenTools,
  parseChromeWebmcpListingNaive,
} from "../public/lib/site-catalog.js";
import {
  BM25RegistryIndex,
  DEFAULT_BM25_WEIGHTS,
  extractSchemaSearchText,
} from "../public/lib/bm25-registry.js";
import { EVAL_QUERIES, runEvalSuite } from "../public/lib/eval-suite.js";

describe("Catalog & BM25 cross-site search index", () => {
  const tools = flattenTools(BASE_SITE_MANIFESTS);
  const index = new BM25RegistryIndex(tools);

  it("exposes 8 multi-site WebMCP publishers and 24 realistic tools", () => {
    assert.equal(BASE_SITE_MANIFESTS.length, 8);
    assert.equal(tools.length, 24);
    const categories = BASE_SITE_MANIFESTS.map((s) => s.domainCategory);
    assert.deepEqual(categories, [
      "flights",
      "calendar",
      "code-review",
      "expenses",
      "maps",
      "bookmarks",
      "inventory",
      "healthcare",
    ]);
  });

  it("matches webmcp-relay default BM25 field weights (8, 6, 4, 1, 1, 3)", () => {
    assert.deepEqual(DEFAULT_BM25_WEIGHTS, {
      toolName: 8,
      siteTitle: 6,
      description: 4,
      origin: 1,
      inputSchemaKeys: 1,
      synonyms: 3,
    });
  });

  it("ranks toolName matches higher than description-only matches and exposes per-field breakdown", () => {
    const res = index.search("search_flights", { includeSynonyms: false });
    assert.ok(res.results.length > 0);
    assert.equal(res.results[0].tool.id, "flights::search_flights");
    assert.ok(res.results[0].fieldBreakdown.toolName > res.results[0].fieldBreakdown.description);
    assert.equal(res.results[0].fieldBreakdown.synonyms, 0);

    // Verify extractSchemaSearchText captures property keys and enum values
    const schemaText = extractSchemaSearchText(res.results[0].tool.inputSchema);
    assert.match(schemaText, /outboundDate/);
    assert.match(schemaText, /round-trip/);
  });

  it("respects custom weight overrides", () => {
    const defaultRes = index.search("skyroute", { includeSynonyms: false });
    const zeroSiteRes = index.search("skyroute", {
      includeSynonyms: false,
      weights: { siteTitle: 0, origin: 0 },
    });
    assert.ok(defaultRes.results.length > 0);
    assert.equal(zeroSiteRes.results.length, 0);
  });

  it("honestly surfaces lexical mismatch for 'book an overnight sleeper' when synonyms are OFF, and recovers Rank #1 when ON", () => {
    const off = index.search("book an overnight sleeper", { includeSynonyms: false });
    const offCabin = off.results.find((r) => r.tool.id === "flights::reserve_cabin");
    assert.equal(offCabin, undefined, "reserve_cabin should have zero lexical overlap when synonyms are OFF");

    const on = index.search("book an overnight sleeper", { includeSynonyms: true });
    assert.ok(on.results.length > 0);
    assert.equal(on.results[0].tool.id, "flights::reserve_cabin");
    assert.ok(on.results[0].fieldBreakdown.synonyms > 0);
  });
});

describe("11 executable evaluation queries", () => {
  const index = new BM25RegistryIndex(flattenTools(BASE_SITE_MANIFESTS));

  it("contains exactly 11 eval queries", () => {
    assert.equal(EVAL_QUERIES.length, 11);
  });

  it("records exact Recall@1, Recall@3, MRR, and lexical miss count with Synonyms OFF", () => {
    const report = runEvalSuite(index, { includeSynonyms: false });
    assert.equal(report.totalQueries, 11);
    assert.equal(report.top1Hits, 10);
    assert.equal(report.top3Hits, 10);
    assert.equal(report.lexicalMisses, 1);
    const sleeperCase = report.cases.find((c) => c.id === "eval-02-overnight-sleeper");
    assert.ok(sleeperCase);
    assert.equal(sleeperCase.rank, null);
    assert.equal(sleeperCase.hitTop1, false);
    assert.equal(sleeperCase.hitTop3, false);
  });

  it("recovers 11/11 Top-1 Recall@1 (MRR 1.0) when curated synonyms are enabled", () => {
    const report = runEvalSuite(index, { includeSynonyms: true });
    assert.equal(report.totalQueries, 11);
    assert.equal(report.top1Hits, 11);
    assert.equal(report.top3Hits, 11);
    assert.equal(report.top1Recall, 1);
    assert.equal(report.top3Recall, 1);
    assert.equal(report.mrr, 1);
    assert.equal(report.lexicalMisses, 0);
  });

  it("reproduces parseChromeWebmcpListing() text-delimiter fragility on embedded ', inputSchema='", () => {
    const parsed = parseChromeWebmcpListingNaive(PARSER_FRAGILITY_FIXTURE.rawTextListing);
    assert.equal(parsed.length, 2);
    assert.equal(parsed[0].name, "save_bookmark");
    assert.ok(parsed[0].parseError !== null, "Expected naive text slicing to fail JSON parsing on embedded delimiter");
    assert.equal(parsed[1].name, "search_flights");
    assert.equal(parsed[1].parseError, null);
  });
});
