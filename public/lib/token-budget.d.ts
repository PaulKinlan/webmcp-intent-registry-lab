import type { SiteManifest } from "./site-catalog.d.ts";

export interface TokenBudgetComparison {
  siteCount: number;
  eagerToolCount: number;
  stableToolCount: number;
  topK: number;
  eagerChars: number;
  eagerTokens: number;
  stableUpfrontChars: number;
  stableUpfrontTokens: number;
  stableRetrievalChars: number;
  stableRetrievalTokens: number;
  stableTotalTokens: number;
  savedTokens: number;
  reductionPct: number;
  eagerSampleJson: string;
  stableSampleJson: string;
}

export const STABLE_META_TOOLS: readonly Record<string, unknown>[];

export function estimateTokens(jsonText: string): number;
export function buildEagerCatalogPayload(
  siteCount: number,
  baseManifests?: readonly SiteManifest[]
): { tools: Record<string, unknown>[] };
export function buildStableModePayloads(
  topK?: number,
  baseManifests?: readonly SiteManifest[]
): {
  upfrontPayload: { tools: readonly Record<string, unknown>[] };
  retrievalPayload: { query: string; matches: Record<string, unknown>[] };
};
export function compareTokenBudgets(
  siteCount: number,
  options?: { topK?: number; baseManifests?: readonly SiteManifest[] }
): TokenBudgetComparison;
export function buildTokenScalingSeries(
  siteCounts?: readonly number[],
  topK?: number
): TokenBudgetComparison[];
