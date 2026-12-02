/**
 * 11 executable cross-site intent evaluation queries adapted from webmcp-relay/evals/.
 * Measures Top-1 Recall@1, Top-3 Recall@3, Mean Reciprocal Rank (MRR), and honestly
 * surfaces lexical-vocabulary mismatch failures when synonyms/tags are disabled.
 */

/**
 * @typedef {{
 *   id: string,
 *   sourceEvalRef: string,
 *   query: string,
 *   expectedSiteId: string,
 *   expectedToolName: string,
 *   lexicalMismatchWithoutSynonyms: boolean,
 *   notes: string
 * }} EvalQueryCase
 */

/** @type {readonly EvalQueryCase[]} */
export const EVAL_QUERIES = Object.freeze([
  {
    id: "eval-01-flights-roundtrip",
    sourceEvalRef: "evals/flight-search.json",
    query: "search return flights from London to New York for two passengers",
    expectedSiteId: "flights",
    expectedToolName: "search_flights",
    lexicalMismatchWithoutSynonyms: false,
    notes: "Direct match on toolName (flights) + description + schema keys (passengers).",
  },
  {
    id: "eval-02-overnight-sleeper",
    sourceEvalRef: "evals/hotel-chain.json (lexical-gap canary)",
    query: "book an overnight sleeper",
    expectedSiteId: "flights",
    expectedToolName: "reserve_cabin",
    lexicalMismatchWithoutSynonyms: true,
    notes:
      'Lexical-vocabulary mismatch test: reserve_cabin uses "couchette compartment" and "berth", sharing zero stems with "book", "overnight", or "sleeper" when synonyms are disabled.',
  },
  {
    id: "eval-03-fare-refund",
    sourceEvalRef: "evals/leather-bag.json (return/refund policy)",
    query: "check baggage allowance and cancellation refund rules for a fare class",
    expectedSiteId: "flights",
    expectedToolName: "get_fare_rules",
    lexicalMismatchWithoutSynonyms: false,
    notes: "Tests description + inputSchemaKeys (fareClass) weighting.",
  },
  {
    id: "eval-04-calendar-slots",
    sourceEvalRef: "evals/french-bistro.json (availability slot)",
    query: "find open meeting time slots across team attendees",
    expectedSiteId: "calendar",
    expectedToolName: "find_free_slots",
    lexicalMismatchWithoutSynonyms: false,
    notes: "Distinguishes find_free_slots from schedule_meeting and list_upcoming_events.",
  },
  {
    id: "eval-05-code-review-pr",
    sourceEvalRef: "evals/order-tracking.json (status filter)",
    query: "filter open pull requests by author handle and CI check status",
    expectedSiteId: "code-review",
    expectedToolName: "list_pull_requests",
    lexicalMismatchWithoutSynonyms: false,
    notes: "Tests multi-word toolName + schema property matching.",
  },
  {
    id: "eval-06-expense-receipt",
    sourceEvalRef: "evals/coffee-shop.json (purchase records)",
    query: "upload itemized travel receipt for employee reimbursement",
    expectedSiteId: "expenses",
    expectedToolName: "submit_expense_receipt",
    lexicalMismatchWithoutSynonyms: false,
    notes: "Disambiguates receipt submission from report querying and approval.",
  },
  {
    id: "eval-07-maps-location",
    sourceEvalRef: "evals/real-estate-map.json (search_location)",
    query: "look up street addresses and neighborhood coordinates on the map",
    expectedSiteId: "maps",
    expectedToolName: "search_location",
    lexicalMismatchWithoutSynonyms: false,
    notes: "Adapted from webmcp-relay real-estate-map search_location query.",
  },
  {
    id: "eval-08-bookmarks-search",
    sourceEvalRef: "evals/pizza-maker.json (saved link retrieval)",
    query: "search saved webpage URLs and personal reading notes in bookmarks",
    expectedSiteId: "bookmarks",
    expectedToolName: "search_bookmarks",
    lexicalMismatchWithoutSynonyms: false,
    notes: "Disambiguates search_bookmarks from save_bookmark and export_reading_list.",
  },
  {
    id: "eval-09-inventory-logs",
    sourceEvalRef: "evals/analytics-dashboard.json",
    query: "filter POST warehouse webhook server logs with status 500",
    expectedSiteId: "inventory",
    expectedToolName: "query_server_logs",
    lexicalMismatchWithoutSynonyms: false,
    notes: "Directly adapted from webmcp-relay analytics-dashboard.json POST 500 log query.",
  },
  {
    id: "eval-10-sku-stock",
    sourceEvalRef: "evals/smart-home.json (asset state lookup)",
    query: "check available warehouse bin unit count for a product SKU",
    expectedSiteId: "inventory",
    expectedToolName: "check_sku_stock",
    lexicalMismatchWithoutSynonyms: false,
    notes: "Tests exact SKU token hit in toolName and schema properties.",
  },
  {
    id: "eval-11-healthcare-triage",
    sourceEvalRef: "evals/ticket-booking.json (urgency classification)",
    query: "classify reported clinical symptoms into urgent care triage tier",
    expectedSiteId: "healthcare",
    expectedToolName: "assess_symptom_urgency",
    lexicalMismatchWithoutSynonyms: false,
    notes: "Disambiguates clinical triage from clinic hours and drug interaction checks.",
  },
]);

/**
 * Execute all 11 evaluation queries against a BM25RegistryIndex.
 * @param {import("./bm25-registry.d.ts").BM25RegistryIndex} index
 * @param {{
 *   includeSynonyms?: boolean,
 *   weights?: Partial<import("./bm25-registry.d.ts").Bm25FieldWeights>
 * }} [options]
 */
export function runEvalSuite(index, options = {}) {
  const includeSynonyms = options.includeSynonyms !== false;
  let top1Hits = 0;
  let top3Hits = 0;
  let rrSum = 0;
  let lexicalMisses = 0;

  const cases = EVAL_QUERIES.map((evalCase) => {
    const response = index.search(evalCase.query, {
      limit: 10,
      includeSynonyms,
      weights: options.weights,
    });

    const matchIndex = response.results.findIndex(
      (r) =>
        r.tool.siteId === evalCase.expectedSiteId &&
        r.tool.toolName === evalCase.expectedToolName
    );
    const rank = matchIndex === -1 ? null : matchIndex + 1;
    const hitTop1 = rank === 1;
    const hitTop3 = rank !== null && rank <= 3;

    if (hitTop1) top1Hits += 1;
    if (hitTop3) top3Hits += 1;
    if (rank !== null) rrSum += 1 / rank;
    if (!hitTop3) lexicalMisses += 1;

    const topResult = response.results[0] ?? null;
    const matchedResult = matchIndex === -1 ? null : response.results[matchIndex];

    return {
      ...evalCase,
      rank,
      hitTop1,
      hitTop3,
      topResultId: topResult ? topResult.tool.id : null,
      topResultScore: topResult ? topResult.totalScore : 0,
      expectedScore: matchedResult ? matchedResult.totalScore : 0,
      expectedFieldBreakdown: matchedResult ? matchedResult.fieldBreakdown : null,
      matchedTerms: matchedResult ? matchedResult.matchedTerms : [],
      top3Preview: response.results.slice(0, 3).map((r) => ({
        id: r.tool.id,
        score: r.totalScore,
        rank: r.rank,
      })),
    };
  });

  const totalQueries = EVAL_QUERIES.length;
  return {
    includeSynonyms,
    totalQueries,
    top1Hits,
    top3Hits,
    top1Recall: Number((top1Hits / totalQueries).toFixed(4)),
    top3Recall: Number((top3Hits / totalQueries).toFixed(4)),
    mrr: Number((rrSum / totalQueries).toFixed(4)),
    lexicalMisses,
    cases,
  };
}
