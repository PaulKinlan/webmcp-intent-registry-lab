import type { WebMcpToolRecord } from "./site-catalog.d.ts";

export interface SchemaDiffEntry {
  path: string;
  kind: "added" | "removed" | "modified";
  cachedValue: unknown;
  liveValue: unknown;
  severity: "high" | "medium" | "info";
  reason: string;
}

export interface SchemaDiffReport {
  changed: boolean;
  entries: SchemaDiffEntry[];
}

export interface SchemaGateDecision {
  allowed: boolean;
  status: number;
  code: "SCHEMA_VERIFIED" | "SCHEMA_DRIFT" | "UNGUARDED_DRIFT_BYPASSED";
  hashMatches: boolean;
  cachedHash: string;
  liveHash: string;
  diff: SchemaDiffReport;
  message: string;
}

export function canonicalJson(value: unknown): string;
export function extractToolContract(tool: WebMcpToolRecord): Record<string, unknown>;
export function computeSchemaHash(tool: WebMcpToolRecord): Promise<string>;
export function diffToolSchemas(
  cachedTool: WebMcpToolRecord,
  liveTool: WebMcpToolRecord
): SchemaDiffReport;
export function evaluateSchemaGate(params: {
  cachedTool: WebMcpToolRecord;
  cachedHash: string;
  liveTool: WebMcpToolRecord;
  liveHash: string;
  mode: "unguarded" | "pinned";
}): SchemaGateDecision;
