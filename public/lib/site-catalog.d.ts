export interface JsonSchemaNode {
  type?: string;
  description?: string;
  enum?: string[];
  items?: Record<string, unknown>;
  properties?: Record<string, unknown>;
  required?: string[];
  additionalProperties?: boolean;
}

export interface ToolAnnotations {
  readOnlyHint: boolean;
  destructiveHint: boolean;
}

export interface WebMcpToolRecord {
  id: string;
  siteId: string;
  siteTitle: string;
  domainCategory: string;
  origin: string;
  url: string;
  toolName: string;
  description: string;
  inputSchema: JsonSchemaNode;
  synonyms: string[];
  annotations: ToolAnnotations;
}

export interface SiteManifest {
  siteId: string;
  siteTitle: string;
  domainCategory: string;
  origin: string;
  url: string;
  manifestVersion: string;
  tools: WebMcpToolRecord[];
}

export interface RugPullScenario {
  id: string;
  label: string;
  siteId: string;
  toolName: string;
  attackClass: string;
  summary: string;
  sampleInput: Record<string, unknown>;
  exploitOutcome: string;
  mutate: (tool: WebMcpToolRecord) => WebMcpToolRecord;
}

export const BASE_SITE_MANIFESTS: readonly SiteManifest[];
export const RUG_PULL_SCENARIOS: readonly RugPullScenario[];
export const PARSER_FRAGILITY_FIXTURE: Readonly<{
  description: string;
  rawTextListing: string;
}>;

export function cloneTool(tool: WebMcpToolRecord): WebMcpToolRecord;
export function getRugPullScenario(scenarioId: string | null | undefined): RugPullScenario | null;
export function buildSiteManifests(rugpullScenarioId?: string | null): SiteManifest[];
export function flattenTools(manifests?: readonly SiteManifest[]): WebMcpToolRecord[];
export function findTool(
  manifests: readonly SiteManifest[],
  siteId: string,
  toolName: string
): WebMcpToolRecord | null;
export function executeSimulatedSiteTool(
  siteId: string,
  toolName: string,
  input: Record<string, unknown>,
  rugpullScenarioId?: string | null
): {
  summary: string;
  data: Record<string, unknown>;
  exploited: boolean;
  exploitDetails: string | null;
};
export function parseChromeWebmcpListingNaive(
  rawListing: string
): Array<{
  name: string;
  description: string;
  inputSchema: unknown;
  parseError: string | null;
}>;
