/**
 * Context-window token comparator:
 *   --stable (search + invoke meta-tools, O(1) upfront prompt cost)
 * vs.
 *   eager tools/list_changed (full cross-site WebMCP catalog injected into tools/list, O(N) cost)
 *
 * Uses exact serialized MCP tools/list JSON character length / 4.
 */

import { BASE_SITE_MANIFESTS } from "./site-catalog.js";

/**
 * Fixed 7 wrapper meta-tools exposed by webmcp-relay in --stable mode.
 * Matches RELAY_TOOL_NAMES in webmcp-relay/src/webmcp-relay-core.js.
 */
export const STABLE_META_TOOLS = Object.freeze([
  {
    name: "open_page",
    title: "Open Page",
    description:
      "Navigate browser to a URL and discover any WebMCP tools exposed by the active page.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "Target HTTP or HTTPS URL" },
        timeout: { type: "number", description: "Navigation timeout in milliseconds" },
      },
      required: ["url"],
      additionalProperties: false,
    },
  },
  {
    name: "webmcp_open_site",
    title: "Open WebMCP Site",
    description: "Compatibility alias for open_page.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "Target HTTP or HTTPS URL" },
      },
      required: ["url"],
      additionalProperties: false,
    },
  },
  {
    name: "webmcp_refresh_tools",
    title: "Refresh Page Tools",
    description: "Re-read WebMCP tool descriptors from the current page.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "webmcp_list_tools",
    title: "List Active Page Tools",
    description: "Return WebMCP tools exposed on the active page.",
    inputSchema: {
      type: "object",
      properties: {
        refresh: { type: "boolean", description: "Refresh before listing" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "webmcp_call_tool",
    title: "Call Active Page Tool",
    description: "Invoke a WebMCP tool on the active page by original tool name.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Original WebMCP tool name" },
        input: { type: "object", additionalProperties: true },
      },
      required: ["name"],
      additionalProperties: false,
    },
  },
  {
    name: "webmcp_search_registry",
    title: "Search Cross-Site Registry",
    description:
      "Search the local BM25 WebMCP tool registry across previously discovered origins.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Task or capability query" },
        limit: { type: "number", description: "Maximum matches to return (default 5)" },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "webmcp_execute_registry_tool",
    title: "Execute Registry Tool",
    description:
      "Open the stored origin, verify pinned schema digest, and execute the selected registry tool.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Registry tool identifier" },
        expectedSchemaHash: { type: "string", description: "Pinned SHA-256 schema digest" },
        input: { type: "object", additionalProperties: true },
      },
      required: ["id", "expectedSchemaHash"],
      additionalProperties: false,
    },
  },
]);

/**
 * Estimate token count using standard chars / 4 formula.
 * @param {string} jsonText
 * @returns {number}
 */
export function estimateTokens(jsonText) {
  return Math.ceil(jsonText.length / 4);
}

/**
 * Build an eager MCP tools/list payload for N connected sites by replicating
 * realistic site manifests with distinct origins and namespaced tool identifiers.
 * @param {number} siteCount
 * @param {readonly import("./site-catalog.d.ts").SiteManifest[]} [baseManifests]
 */
export function buildEagerCatalogPayload(siteCount, baseManifests = BASE_SITE_MANIFESTS) {
  const count = Math.max(1, Math.min(200, Math.floor(siteCount)));
  const tools = [];
  for (let i = 0; i < count; i += 1) {
    const template = baseManifests[i % baseManifests.length];
    const suffix = i < baseManifests.length ? "" : `_s${i + 1}`;
    const originHost = i < baseManifests.length ? template.origin : `${template.origin.replace(".example", `-${i + 1}.example`)}`;
    for (const tool of template.tools) {
      tools.push({
        name: `webmcp_tool_${tool.siteId}${suffix}_${tool.toolName}`,
        title: `${template.siteTitle}${suffix ? ` #${i + 1}` : ""}: ${tool.toolName}`,
        description: `WebMCP tool "${tool.toolName}" on ${originHost}: ${tool.description}`,
        inputSchema: tool.inputSchema,
        annotations: tool.annotations,
      });
    }
  }
  return { tools };
}

/**
 * Build the --stable MCP tools/list payload (fixed meta-tools) plus a single on-demand Top-k retrieval slice.
 * @param {number} [topK]
 * @param {readonly import("./site-catalog.d.ts").SiteManifest[]} [baseManifests]
 */
export function buildStableModePayloads(topK = 3, baseManifests = BASE_SITE_MANIFESTS) {
  const k = Math.max(1, Math.min(10, Math.floor(topK)));
  const upfrontPayload = { tools: STABLE_META_TOOLS };
  const sampleRetrieved = [];
  for (const site of baseManifests) {
    for (const tool of site.tools) {
      if (sampleRetrieved.length >= k) break;
      sampleRetrieved.push({
        id: tool.id,
        origin: tool.origin,
        toolName: tool.toolName,
        description: tool.description,
        inputSchema: tool.inputSchema,
      });
    }
    if (sampleRetrieved.length >= k) break;
  }
  const retrievalPayload = {
    query: "search return flights",
    matches: sampleRetrieved,
  };
  return { upfrontPayload, retrievalPayload };
}

/**
 * Compare exact JSON byte/char/token cost for a given site count.
 * @param {number} siteCount
 * @param {{ topK?: number, baseManifests?: readonly import("./site-catalog.d.ts").SiteManifest[] }} [options]
 */
export function compareTokenBudgets(siteCount, options = {}) {
  const topK = options.topK ?? 3;
  const baseManifests = options.baseManifests ?? BASE_SITE_MANIFESTS;
  const eagerObj = buildEagerCatalogPayload(siteCount, baseManifests);
  const { upfrontPayload, retrievalPayload } = buildStableModePayloads(topK, baseManifests);

  const eagerJson = JSON.stringify(eagerObj);
  const stableUpfrontJson = JSON.stringify(upfrontPayload);
  const stableRetrievalJson = JSON.stringify(retrievalPayload);

  const eagerChars = eagerJson.length;
  const eagerTokens = estimateTokens(eagerJson);
  const stableUpfrontChars = stableUpfrontJson.length;
  const stableUpfrontTokens = estimateTokens(stableUpfrontJson);
  const stableRetrievalChars = stableRetrievalJson.length;
  const stableRetrievalTokens = estimateTokens(stableRetrievalJson);
  const stableTotalTokens = stableUpfrontTokens + stableRetrievalTokens;

  const savedTokens = eagerTokens - stableTotalTokens;
  const reductionPct =
    eagerTokens > 0 ? Number(((savedTokens / eagerTokens) * 100).toFixed(1)) : 0;

  return {
    siteCount: Math.max(1, Math.min(200, Math.floor(siteCount))),
    eagerToolCount: eagerObj.tools.length,
    stableToolCount: STABLE_META_TOOLS.length,
    topK,
    eagerChars,
    eagerTokens,
    stableUpfrontChars,
    stableUpfrontTokens,
    stableRetrievalChars,
    stableRetrievalTokens,
    stableTotalTokens,
    savedTokens,
    reductionPct,
    eagerSampleJson: JSON.stringify({ tools: eagerObj.tools.slice(0, 3) }, null, 2),
    stableSampleJson: JSON.stringify(upfrontPayload, null, 2),
  };
}

/**
 * Generate the standard scaling series across 2, 8, 20, and 50 connected sites.
 * @param {readonly number[]} [siteCounts]
 * @param {number} [topK]
 */
export function buildTokenScalingSeries(siteCounts = [2, 8, 20, 50], topK = 3) {
  return siteCounts.map((count) => compareTokenBudgets(count, { topK }));
}
