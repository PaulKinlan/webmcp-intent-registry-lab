import type { WebMcpToolRecord } from "./site-catalog.d.ts";

export interface Bm25FieldWeights {
  toolName: number;
  siteTitle: number;
  description: number;
  origin: number;
  inputSchemaKeys: number;
  synonyms: number;
}

export type Bm25FieldName = keyof Bm25FieldWeights;

export interface Bm25SearchResult {
  tool: WebMcpToolRecord;
  totalScore: number;
  rank: number;
  fieldBreakdown: Bm25FieldWeights;
  matchedTerms: string[];
}

export interface Bm25SearchResponse {
  query: string;
  queryTokens: string[];
  weights: Bm25FieldWeights;
  includeSynonyms: boolean;
  corpusSize: number;
  results: Bm25SearchResult[];
}

export const BM25_FIELDS: readonly Bm25FieldName[];
export const DEFAULT_BM25_WEIGHTS: Readonly<Bm25FieldWeights>;
export const DEFAULT_BM25_K1: number;
export const DEFAULT_BM25_B: number;

export function tokenizeText(text: string, dropStopWords?: boolean): string[];
export function tokenizeQuery(query: string): string[];
export function extractSchemaSearchText(schema: unknown): string;

export class BM25RegistryIndex {
  readonly k1: number;
  readonly b: number;
  constructor(
    tools: readonly WebMcpToolRecord[],
    options?: { k1?: number; b?: number }
  );
  search(
    query: string,
    options?: {
      limit?: number;
      weights?: Partial<Bm25FieldWeights>;
      includeSynonyms?: boolean;
    }
  ): Bm25SearchResponse;
}
