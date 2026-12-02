import type {
  BM25RegistryIndex,
  Bm25FieldWeights,
} from "./bm25-registry.d.ts";

export interface EvalQueryCase {
  id: string;
  sourceEvalRef: string;
  query: string;
  expectedSiteId: string;
  expectedToolName: string;
  lexicalMismatchWithoutSynonyms: boolean;
  notes: string;
}

export interface EvalCaseOutcome extends EvalQueryCase {
  rank: number | null;
  hitTop1: boolean;
  hitTop3: boolean;
  topResultId: string | null;
  topResultScore: number;
  expectedScore: number;
  expectedFieldBreakdown: Bm25FieldWeights | null;
  matchedTerms: string[];
  top3Preview: Array<{ id: string; score: number; rank: number }>;
}

export interface EvalSuiteReport {
  includeSynonyms: boolean;
  totalQueries: number;
  top1Hits: number;
  top3Hits: number;
  top1Recall: number;
  top3Recall: number;
  mrr: number;
  lexicalMisses: number;
  cases: EvalCaseOutcome[];
}

export const EVAL_QUERIES: readonly EvalQueryCase[];

export function runEvalSuite(
  index: BM25RegistryIndex,
  options?: {
    includeSynonyms?: boolean;
    weights?: Partial<Bm25FieldWeights>;
  }
): EvalSuiteReport;
