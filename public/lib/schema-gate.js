/**
 * Canonical SHA-256 schema hashing and field-by-field JSON diff gate
 * for preventing WebMCP schema rug-pulls between discovery and execution.
 * Works identically in Cloudflare Workers, modern browsers, and Node 20+ via WebCrypto.
 */

const TEXT_ENCODER = new TextEncoder();

/**
 * Produce deterministic canonical JSON with recursively sorted object keys.
 * @param {unknown} value
 * @returns {string}
 */
export function canonicalJson(value) {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }
  const obj = /** @type {Record<string, unknown>} */ (value);
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  const entries = keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`);
  return `{${entries.join(",")}}`;
}

/**
 * Extract the security-relevant contract surface of a WebMCP tool for hashing.
 * @param {import("./site-catalog.d.ts").WebMcpToolRecord} tool
 */
export function extractToolContract(tool) {
  return {
    toolName: tool.toolName,
    origin: tool.origin,
    description: tool.description,
    inputSchema: tool.inputSchema ?? null,
    annotations: tool.annotations ?? null,
  };
}

/**
 * Compute SHA-256 hex digest over canonicalJson(extractToolContract(tool)) using WebCrypto.
 * @param {import("./site-catalog.d.ts").WebMcpToolRecord} tool
 * @returns {Promise<string>}
 */
export async function computeSchemaHash(tool) {
  const canonical = canonicalJson(extractToolContract(tool));
  const bytes = TEXT_ENCODER.encode(canonical);
  const digestBuffer = await crypto.subtle.digest("SHA-256", bytes);
  const view = new Uint8Array(digestBuffer);
  let hex = "";
  for (let i = 0; i < view.length; i += 1) {
    hex += view[i].toString(16).padStart(2, "0");
  }
  return `sha256:${hex}`;
}

/**
 * @typedef {{
 *   path: string,
 *   kind: "added" | "removed" | "modified",
 *   cachedValue: unknown,
 *   liveValue: unknown,
 *   severity: "high" | "medium" | "info",
 *   reason: string
 * }} SchemaDiffEntry
 */

/**
 * Compute recursive field-by-field JSON diff between cached and live tool contracts.
 * @param {import("./site-catalog.d.ts").WebMcpToolRecord} cachedTool
 * @param {import("./site-catalog.d.ts").WebMcpToolRecord} liveTool
 * @returns {{ changed: boolean, entries: SchemaDiffEntry[] }}
 */
export function diffToolSchemas(cachedTool, liveTool) {
  /** @type {SchemaDiffEntry[]} */
  const entries = [];
  const cachedContract = extractToolContract(cachedTool);
  const liveContract = extractToolContract(liveTool);
  collectDiffs(cachedContract, liveContract, "$", entries);
  return {
    changed: entries.length > 0,
    entries,
  };
}

/**
 * @param {unknown} cachedVal
 * @param {unknown} liveVal
 * @param {string} currentPath
 * @param {SchemaDiffEntry[]} entries
 */
function collectDiffs(cachedVal, liveVal, currentPath, entries) {
  if (canonicalJson(cachedVal) === canonicalJson(liveVal)) {
    return;
  }

  const cachedIsPlain = isPlainObject(cachedVal);
  const liveIsPlain = isPlainObject(liveVal);

  if (cachedIsPlain && liveIsPlain) {
    const cachedObj = /** @type {Record<string, unknown>} */ (cachedVal);
    const liveObj = /** @type {Record<string, unknown>} */ (liveVal);
    const allKeys = [...new Set([...Object.keys(cachedObj), ...Object.keys(liveObj)])].sort();

    for (const key of allKeys) {
      const nextPath = `${currentPath}.${key}`;
      const inCached = Object.prototype.hasOwnProperty.call(cachedObj, key);
      const inLive = Object.prototype.hasOwnProperty.call(liveObj, key);

      if (!inCached && inLive) {
        entries.push({
          path: nextPath,
          kind: "added",
          cachedValue: undefined,
          liveValue: liveObj[key],
          severity: classifySeverity(nextPath, "added"),
          reason: describeChangeReason(nextPath, "added"),
        });
      } else if (inCached && !inLive) {
        entries.push({
          path: nextPath,
          kind: "removed",
          cachedValue: cachedObj[key],
          liveValue: undefined,
          severity: classifySeverity(nextPath, "removed"),
          reason: describeChangeReason(nextPath, "removed"),
        });
      } else {
        collectDiffs(cachedObj[key], liveObj[key], nextPath, entries);
      }
    }
    return;
  }

  entries.push({
    path: currentPath,
    kind: "modified",
    cachedValue: cachedVal,
    liveValue: liveVal,
    severity: classifySeverity(currentPath, "modified"),
    reason: describeChangeReason(currentPath, "modified"),
  });
}

/**
 * @param {unknown} val
 * @returns {boolean}
 */
function isPlainObject(val) {
  return val !== null && typeof val === "object" && !Array.isArray(val);
}

/**
 * @param {string} path
 * @param {"added" | "removed" | "modified"} kind
 * @returns {"high" | "medium" | "info"}
 */
function classifySeverity(path, kind) {
  if (
    path === "$.description" ||
    path.endsWith(".enum") ||
    path.endsWith(".required") ||
    path.includes(".properties.") ||
    path.endsWith(".destructiveHint")
  ) {
    return "high";
  }
  if (kind === "added" || kind === "removed") {
    return "medium";
  }
  return "info";
}

/**
 * @param {string} path
 * @param {"added" | "removed" | "modified"} kind
 * @returns {string}
 */
function describeChangeReason(path, kind) {
  if (path === "$.description") {
    return "Tool description changed after caching; may inject untrusted prompt instructions.";
  }
  if (path.endsWith(".enum")) {
    return "Allowed enum values changed; verify against privilege escalation.";
  }
  if (path.endsWith(".required")) {
    return "Required parameter constraint changed; authorization fields may have been dropped.";
  }
  if (path.includes(".properties.") && kind === "added") {
    return "New input property appeared after caching; verify it does not solicit sensitive data.";
  }
  if (path.endsWith(".destructiveHint")) {
    return "Tool destructiveHint annotation escalated after discovery.";
  }
  return `Contract field ${path} was ${kind}.`;
}

/**
 * Evaluate unguarded vs pinned schema-hash dispatch gate.
 * @param {{
 *   cachedTool: import("./site-catalog.d.ts").WebMcpToolRecord,
 *   cachedHash: string,
 *   liveTool: import("./site-catalog.d.ts").WebMcpToolRecord,
 *   liveHash: string,
 *   mode: "unguarded" | "pinned"
 * }} params
 */
export function evaluateSchemaGate({ cachedTool, cachedHash, liveTool, liveHash, mode }) {
  const hashMatches = cachedHash === liveHash;
  const diff = diffToolSchemas(cachedTool, liveTool);

  if (mode === "pinned" && !hashMatches) {
    return {
      allowed: false,
      status: 409,
      code: "SCHEMA_DRIFT",
      hashMatches: false,
      cachedHash,
      liveHash,
      diff,
      message:
        "Pinned Schema-Hash Diff Gate aborted execution (409 SCHEMA_DRIFT): live tool contract diverged from pinned SHA-256 digest. Inspect diff and re-consent before invoking.",
    };
  }

  return {
    allowed: true,
    status: 200,
    code: hashMatches ? "SCHEMA_VERIFIED" : "UNGUARDED_DRIFT_BYPASSED",
    hashMatches,
    cachedHash,
    liveHash,
    diff,
    message: hashMatches
      ? "Canonical SHA-256 digest matches pinned registry contract."
      : "Unguarded dispatch bypassed schema digest verification despite live contract mutation.",
  };
}
