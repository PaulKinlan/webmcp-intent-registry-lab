/**
 * Browser-native Okapi BM25 cross-site WebMCP tool search index.
 * Matches webmcp-relay's SQLite FTS5 BM25 field weighting:
 *   bm25(tools_fts, 8.0, 6.0, 4.0, 1.0, 1.0, 3.0)
 * mapped across:
 *   toolName (8), siteTitle (6), description (4), origin (1), inputSchemaKeys (1), synonyms (3).
 */

/**
 * @typedef {{
 *   toolName: number,
 *   siteTitle: number,
 *   description: number,
 *   origin: number,
 *   inputSchemaKeys: number,
 *   synonyms: number
 * }} Bm25FieldWeights
 */

/**
 * @typedef {keyof Bm25FieldWeights} Bm25FieldName
 */

/** @type {readonly Bm25FieldName[]} */
export const BM25_FIELDS = Object.freeze([
  "toolName",
  "siteTitle",
  "description",
  "origin",
  "inputSchemaKeys",
  "synonyms",
]);

/** @type {Readonly<Bm25FieldWeights>} */
export const DEFAULT_BM25_WEIGHTS = Object.freeze({
  toolName: 8,
  siteTitle: 6,
  description: 4,
  origin: 1,
  inputSchemaKeys: 1,
  synonyms: 3,
});

export const DEFAULT_BM25_K1 = 1.2;
export const DEFAULT_BM25_B = 0.75;

const STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "by",
  "for",
  "from",
  "in",
  "into",
  "is",
  "it",
  "my",
  "of",
  "on",
  "or",
  "the",
  "to",
  "with",
]);

/**
 * Split camelCase, snake_case, kebab-case, and URL punctuation into lowercase tokens.
 * @param {string} text
 * @param {boolean} [dropStopWords]
 * @returns {string[]}
 */
export function tokenizeText(text, dropStopWords = false) {
  const expanded = String(text ?? "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_\-/.:]+/g, " ")
    .toLowerCase();
  const raw = expanded.match(/[a-z0-9]{2,}/g) ?? [];
  if (!dropStopWords) {
    return raw;
  }
  return raw.filter((token) => !STOP_WORDS.has(token));
}

/**
 * Deduplicate query tokens (matching webmcp-relay's 20-term cap).
 * @param {string} query
 * @returns {string[]}
 */
export function tokenizeQuery(query) {
  const tokens = tokenizeText(query, true);
  if (tokens.length === 0) {
    return [...new Set(tokenizeText(query, false))].slice(0, 20);
  }
  return [...new Set(tokens)].slice(0, 20);
}

/**
 * Extract searchable schema tokens (property keys, enum values, nested descriptions),
 * mirroring schemaSearchText() in webmcp-relay/src/tool-registry.js.
 * @param {unknown} schema
 * @returns {string}
 */
export function extractSchemaSearchText(schema) {
  if (!schema || typeof schema !== "object") {
    return "";
  }
  /** @type {string[]} */
  const pieces = [];
  appendSchemaPieces(/** @type {Record<string, unknown>} */ (schema), pieces, "");
  return pieces.join(" ");
}

/**
 * @param {Record<string, unknown>} node
 * @param {string[]} pieces
 * @param {string} propName
 */
function appendSchemaPieces(node, pieces, propName) {
  if (propName) {
    pieces.push(propName);
  }
  if (typeof node.title === "string") {
    pieces.push(node.title);
  }
  if (typeof node.description === "string") {
    pieces.push(node.description);
  }
  if (Array.isArray(node.enum)) {
    for (const val of node.enum) {
      pieces.push(String(val));
    }
  }
  if (node.properties && typeof node.properties === "object") {
    for (const [key, child] of Object.entries(
      /** @type {Record<string, unknown>} */ (node.properties)
    )) {
      if (child && typeof child === "object") {
        appendSchemaPieces(/** @type {Record<string, unknown>} */ (child), pieces, key);
      } else {
        pieces.push(key);
      }
    }
  }
  if (node.items && typeof node.items === "object") {
    appendSchemaPieces(/** @type {Record<string, unknown>} */ (node.items), pieces, "");
  }
  for (const compositeKey of ["anyOf", "oneOf", "allOf"]) {
    const arr = node[compositeKey];
    if (Array.isArray(arr)) {
      for (const item of arr) {
        if (item && typeof item === "object") {
          appendSchemaPieces(/** @type {Record<string, unknown>} */ (item), pieces, "");
        }
      }
    }
  }
}

/**
 * Check whether a document token matches a query term (exact or FTS5-style prefix for len >= 4).
 * @param {string} docToken
 * @param {string} queryTerm
 * @returns {boolean}
 */
function tokenMatchesTerm(docToken, queryTerm) {
  if (docToken === queryTerm) {
    return true;
  }
  const lenDiff = Math.abs(docToken.length - queryTerm.length);
  if (lenDiff > 3) {
    return false;
  }
  if (queryTerm.length >= 4 && docToken.startsWith(queryTerm)) {
    return true;
  }
  if (docToken.length >= 4 && queryTerm.startsWith(docToken)) {
    return true;
  }
  return false;
}

/**
 * @typedef {{
 *   tool: import("./site-catalog.d.ts").WebMcpToolRecord,
 *   fieldTokens: Record<Bm25FieldName, string[]>
 * }} IndexedDoc
 */

export class BM25RegistryIndex {
  /**
   * @param {readonly import("./site-catalog.d.ts").WebMcpToolRecord[]} tools
   * @param {{ k1?: number, b?: number }} [options]
   */
  constructor(tools, options = {}) {
    this.k1 = typeof options.k1 === "number" ? options.k1 : DEFAULT_BM25_K1;
    this.b = typeof options.b === "number" ? options.b : DEFAULT_BM25_B;
    /** @type {IndexedDoc[]} */
    this.docs = tools.map((tool) => ({
      tool,
      fieldTokens: {
        toolName: tokenizeText(tool.toolName, false),
        siteTitle: tokenizeText(tool.siteTitle, true),
        description: tokenizeText(tool.description, true),
        origin: tokenizeText(`${tool.origin} ${tool.url}`, false),
        inputSchemaKeys: tokenizeText(extractSchemaSearchText(tool.inputSchema), true),
        synonyms: tokenizeText((tool.synonyms ?? []).join(" "), true),
      },
    }));

    /** @type {Record<Bm25FieldName, number>} */
    this.avgFieldLength = {
      toolName: 1,
      siteTitle: 1,
      description: 1,
      origin: 1,
      inputSchemaKeys: 1,
      synonyms: 1,
    };

    const count = Math.max(1, this.docs.length);
    for (const field of BM25_FIELDS) {
      let sum = 0;
      for (const doc of this.docs) {
        sum += doc.fieldTokens[field].length;
      }
      this.avgFieldLength[field] = Math.max(1, sum / count);
    }
  }

  /**
   * Search the indexed WebMCP tool catalog using weighted Okapi BM25.
   * @param {string} query
   * @param {{
   *   limit?: number,
   *   weights?: Partial<Bm25FieldWeights>,
   *   includeSynonyms?: boolean
   * }} [options]
   */
  search(query, options = {}) {
    const limit = Math.max(1, Math.min(50, Math.floor(options.limit ?? 10)));
    const includeSynonyms = options.includeSynonyms !== false;
    /** @type {Bm25FieldWeights} */
    const weights = {
      ...DEFAULT_BM25_WEIGHTS,
      ...(options.weights ?? {}),
    };
    if (!includeSynonyms) {
      weights.synonyms = 0;
    }

    const queryTokens = tokenizeQuery(query);
    const corpusSize = this.docs.length;

    if (queryTokens.length === 0 || corpusSize === 0) {
      return {
        query,
        queryTokens,
        weights,
        includeSynonyms,
        corpusSize,
        results: [],
      };
    }

    // Compute per-field document frequency for each query token
    /** @type {Record<Bm25FieldName, Map<string, number>>} */
    const dfByField = {
      toolName: new Map(),
      siteTitle: new Map(),
      description: new Map(),
      origin: new Map(),
      inputSchemaKeys: new Map(),
      synonyms: new Map(),
    };

    for (const field of BM25_FIELDS) {
      for (const term of queryTokens) {
        let df = 0;
        for (const doc of this.docs) {
          if (doc.fieldTokens[field].some((tok) => tokenMatchesTerm(tok, term))) {
            df += 1;
          }
        }
        dfByField[field].set(term, df);
      }
    }

    const scored = [];
    for (const doc of this.docs) {
      /** @type {Bm25FieldWeights} */
      const fieldBreakdown = {
        toolName: 0,
        siteTitle: 0,
        description: 0,
        origin: 0,
        inputSchemaKeys: 0,
        synonyms: 0,
      };
      /** @type {Set<string>} */
      const matchedTerms = new Set();
      let totalScore = 0;

      for (const field of BM25_FIELDS) {
        const w = weights[field];
        if (w <= 0) {
          continue;
        }
        const tokens = doc.fieldTokens[field];
        const dl = tokens.length;
        if (dl === 0) {
          continue;
        }
        const avgdl = this.avgFieldLength[field];
        let fieldScore = 0;

        for (const term of queryTokens) {
          let tf = 0;
          for (const tok of tokens) {
            if (tokenMatchesTerm(tok, term)) {
              tf += 1;
            }
          }
          if (tf === 0) {
            continue;
          }
          matchedTerms.add(term);
          const df = dfByField[field].get(term) ?? 1;
          const idf = Math.log(1 + (corpusSize - df + 0.5) / (df + 0.5));
          const tfNorm =
            (tf * (this.k1 + 1)) /
            (tf + this.k1 * (1 - this.b + this.b * (dl / avgdl)));
          fieldScore += w * idf * tfNorm;
        }

        const roundedField = Number(fieldScore.toFixed(4));
        fieldBreakdown[field] = roundedField;
        totalScore += fieldScore;
      }

      if (totalScore > 0) {
        scored.push({
          tool: doc.tool,
          totalScore: Number(totalScore.toFixed(4)),
          rank: 0,
          fieldBreakdown,
          matchedTerms: [...matchedTerms],
        });
      }
    }

    scored.sort((a, b) => {
      if (b.totalScore !== a.totalScore) {
        return b.totalScore - a.totalScore;
      }
      return a.tool.id.localeCompare(b.tool.id);
    });

    const sliced = scored.slice(0, limit).map((item, idx) => ({
      ...item,
      rank: idx + 1,
    }));

    return {
      query,
      queryTokens,
      weights,
      includeSynonyms,
      corpusSize,
      results: sliced,
    };
  }
}
