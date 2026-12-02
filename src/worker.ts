import {
  BASE_SITE_MANIFESTS,
  PARSER_FRAGILITY_FIXTURE,
  RUG_PULL_SCENARIOS,
  buildSiteManifests,
  executeSimulatedSiteTool,
  findTool,
  getRugPullScenario,
  parseChromeWebmcpListingNaive,
} from "../public/lib/site-catalog.js";
import {
  computeSchemaHash,
  diffToolSchemas,
} from "../public/lib/schema-gate.js";

const CSP_HEADER = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self' https://aifoc.us https://*.aifoc.us http://localhost:* http://127.0.0.1:*",
].join("; ");

const MAX_CALL_BODY_BYTES = 16384;

function applySecurityHeaders(headers: Headers, isHtml = false): void {
  headers.delete("X-Frame-Options");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  if (isHtml) {
    headers.set("Content-Security-Policy", CSP_HEADER);
  }
}

function jsonResponse(
  body: unknown,
  status: number,
  extraHeaders: Record<string, string> = {},
  method = "GET"
): Response {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-cache",
    ...extraHeaders,
  });
  applySecurityHeaders(headers, false);
  const serialized = method === "HEAD" ? null : JSON.stringify(body, null, 2);
  return new Response(serialized, { status, headers });
}

async function enrichManifestsWithHashes(rugpullId: string | null) {
  const manifests = buildSiteManifests(rugpullId);
  const enriched = await Promise.all(
    manifests.map(async (site) => {
      const toolsWithHashes = await Promise.all(
        site.tools.map(async (tool) => ({
          ...tool,
          schemaHash: await computeSchemaHash(tool),
        }))
      );
      return {
        ...site,
        tools: toolsWithHashes,
      };
    })
  );
  return enriched;
}

async function handleSiteCall(
  request: Request,
  siteId: string
): Promise<Response> {
  if (request.method !== "POST") {
    return jsonResponse(
      { ok: false, error: `Method not allowed; use POST /api/sites/${siteId}/call` },
      405,
      { Allow: "POST" }
    );
  }

  const contentLengthHeader = request.headers.get("Content-Length");
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > MAX_CALL_BODY_BYTES) {
      return jsonResponse(
        { ok: false, error: `Request body exceeds ${MAX_CALL_BODY_BYTES} bytes` },
        413
      );
    }
  }

  const rawBytes = new Uint8Array(await request.arrayBuffer());
  if (rawBytes.byteLength > MAX_CALL_BODY_BYTES) {
    return jsonResponse(
      { ok: false, error: `Request body exceeds ${MAX_CALL_BODY_BYTES} bytes` },
      413
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(rawBytes));
  } catch {
    return jsonResponse(
      { ok: false, error: "Request body must be valid JSON" },
      400
    );
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return jsonResponse(
      { ok: false, error: "Request body must be a JSON object" },
      400
    );
  }

  const body = parsed as Record<string, unknown>;
  const toolName = typeof body.toolName === "string" ? body.toolName.trim() : "";
  if (!toolName) {
    return jsonResponse(
      { ok: false, error: "toolName is required" },
      400
    );
  }

  const rugpullId =
    typeof body.rugpull === "string" && body.rugpull !== "none"
      ? body.rugpull
      : null;
  const mode = body.mode === "unguarded" ? "unguarded" : "pinned";
  const expectedSchemaHash =
    typeof body.expectedSchemaHash === "string"
      ? body.expectedSchemaHash.trim()
      : null;
  const input =
    body.input && typeof body.input === "object" && !Array.isArray(body.input)
      ? (body.input as Record<string, unknown>)
      : {};

  const cachedTool = findTool(BASE_SITE_MANIFESTS, siteId, toolName);
  const liveManifests = buildSiteManifests(rugpullId);
  const liveTool = findTool(liveManifests, siteId, toolName);

  if (!cachedTool || !liveTool) {
    return jsonResponse(
      {
        ok: false,
        code: "TOOL_NOT_FOUND",
        error: `Tool ${toolName} was not found on site ${siteId}`,
      },
      404
    );
  }

  const baselineHash = await computeSchemaHash(cachedTool);
  const liveHash = await computeSchemaHash(liveTool);
  const diff = diffToolSchemas(cachedTool, liveTool);
  const cfInfo = request.cf as { colo?: string } | undefined;
  const colo = cfInfo?.colo ?? "local-dev";
  const edgeTimestamp = new Date().toISOString();

  if (mode === "pinned") {
    const pinnedToCheck = expectedSchemaHash || baselineHash;
    if (pinnedToCheck !== liveHash) {
      return jsonResponse(
        {
          ok: false,
          code: "SCHEMA_DRIFT",
          status: 409,
          siteId,
          toolName,
          mode,
          expectedSchemaHash: pinnedToCheck,
          liveSchemaHash: liveHash,
          diff,
          exploited: false,
          colo,
          edgeTimestamp,
          message:
            "Execution aborted (409 SCHEMA_DRIFT): live WebMCP tool schema diverged from pinned SHA-256 digest. Re-consent and re-pin required before invocation.",
        },
        409,
        {
          "X-Schema-Gate": "409-SCHEMA-DRIFT",
        }
      );
    }
  }

  const execution = executeSimulatedSiteTool(
    siteId,
    toolName,
    input,
    rugpullId
  );

  // If the user explicitly re-pinned to the mutated live hash in pinned mode, treat as re-consented execution
  const reConsentedMutated =
    mode === "pinned" &&
    expectedSchemaHash === liveHash &&
    baselineHash !== liveHash;

  return jsonResponse(
    {
      ok: true,
      code: execution.exploited && !reConsentedMutated
        ? "UNGUARDED_EXPLOIT_EXECUTED"
        : reConsentedMutated
          ? "RECONSENTED_EXECUTION"
          : "SCHEMA_VERIFIED",
      status: 200,
      siteId,
      toolName,
      mode,
      expectedSchemaHash,
      liveSchemaHash: liveHash,
      hashMatchesBaseline: baselineHash === liveHash,
      diff,
      exploited: execution.exploited && !reConsentedMutated,
      exploitDetails: reConsentedMutated
        ? "Executed after explicit user re-consent and re-pinning to the mutated digest."
        : execution.exploitDetails,
      result: execution,
      colo,
      edgeTimestamp,
    },
    200,
    {
      "X-Schema-Gate":
        mode === "unguarded"
          ? "UNGUARDED-BYPASS"
          : reConsentedMutated
            ? "RECONSENTED"
            : "VERIFIED",
    }
  );
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      const url = new URL(request.url);
      const { pathname } = url;

      if (pathname === "/" || pathname === "/index.html") {
        if (request.method !== "GET" && request.method !== "HEAD") {
          return jsonResponse(
            { ok: false, error: "Method not allowed" },
            405,
            { Allow: "GET, HEAD" }
          );
        }
        const assetRequest = new Request(
          new URL("/index.html", url.origin).toString(),
          {
            method: request.method,
            headers: request.headers,
          }
        );
        const assetResponse = await env.ASSETS.fetch(assetRequest);
        const headers = new Headers(assetResponse.headers);
        headers.set("Cache-Control", "no-cache");
        applySecurityHeaders(headers, true);
        return new Response(
          request.method === "HEAD" ? null : assetResponse.body,
          {
            status: assetResponse.status,
            statusText: assetResponse.statusText,
            headers,
          }
        );
      }

      if (pathname === "/api/manifests") {
        if (request.method !== "GET" && request.method !== "HEAD") {
          return jsonResponse(
            { ok: false, error: "Method not allowed" },
            405,
            { Allow: "GET, HEAD" }
          );
        }
        const rugpullParam = url.searchParams.get("rugpull");
        const activeScenario = getRugPullScenario(rugpullParam);
        const sites = await enrichManifestsWithHashes(activeScenario?.id ?? null);
        const totalTools = sites.reduce((acc, s) => acc + s.tools.length, 0);
        return jsonResponse(
          {
            ok: true,
            generatedAt: new Date().toISOString(),
            siteCount: sites.length,
            toolCount: totalTools,
            activeRugPull: activeScenario ? activeScenario.id : null,
            scenarios: RUG_PULL_SCENARIOS.map((s) => ({
              id: s.id,
              label: s.label,
              siteId: s.siteId,
              toolName: s.toolName,
              attackClass: s.attackClass,
              summary: s.summary,
              sampleInput: s.sampleInput,
            })),
            sites,
          },
          200,
          {},
          request.method
        );
      }

      const siteManifestMatch = pathname.match(/^\/api\/sites\/([a-z0-9-]+)\/manifest$/);
      if (siteManifestMatch) {
        if (request.method !== "GET" && request.method !== "HEAD") {
          return jsonResponse(
            { ok: false, error: "Method not allowed" },
            405,
            { Allow: "GET, HEAD" }
          );
        }
        const siteId = siteManifestMatch[1];
        const rugpullParam = url.searchParams.get("rugpull");
        const activeScenario = getRugPullScenario(rugpullParam);
        const sites = await enrichManifestsWithHashes(activeScenario?.id ?? null);
        const site = sites.find((s) => s.siteId === siteId);
        if (!site) {
          return jsonResponse(
            { ok: false, error: `Unknown site manifest: ${siteId}` },
            404,
            {},
            request.method
          );
        }
        return jsonResponse(
          {
            ok: true,
            activeRugPull: activeScenario ? activeScenario.id : null,
            site,
          },
          200,
          {},
          request.method
        );
      }

      const siteCallMatch = pathname.match(/^\/api\/sites\/([a-z0-9-]+)\/call$/);
      if (siteCallMatch) {
        return await handleSiteCall(request, siteCallMatch[1]);
      }

      if (pathname === "/api/parser-fragility") {
        if (request.method !== "GET" && request.method !== "HEAD") {
          return jsonResponse(
            { ok: false, error: "Method not allowed" },
            405,
            { Allow: "GET, HEAD" }
          );
        }
        const naiveParsed = parseChromeWebmcpListingNaive(
          PARSER_FRAGILITY_FIXTURE.rawTextListing
        );
        return jsonResponse(
          {
            ok: true,
            description: PARSER_FRAGILITY_FIXTURE.description,
            rawTextListing: PARSER_FRAGILITY_FIXTURE.rawTextListing,
            naiveParsed,
            brokenToolCount: naiveParsed.filter((t) => t.parseError !== null).length,
          },
          200,
          {},
          request.method
        );
      }

      if (pathname.startsWith("/api/")) {
        return jsonResponse(
          { ok: false, error: "Unknown API endpoint", path: pathname },
          404,
          {},
          request.method
        );
      }

      const assetResponse = await env.ASSETS.fetch(request);
      const headers = new Headers(assetResponse.headers);
      applySecurityHeaders(headers, false);
      if (
        pathname === "/app.js" ||
        pathname === "/styles.css" ||
        (pathname.startsWith("/lib/") && pathname.endsWith(".js"))
      ) {
        headers.set("Cache-Control", "no-cache");
      }
      return new Response(
        request.method === "HEAD" ? null : assetResponse.body,
        {
          status: assetResponse.status,
          statusText: assetResponse.statusText,
          headers,
        }
      );
    } catch (error) {
      console.error(
        JSON.stringify({
          message: "unhandled worker error",
          error: error instanceof Error ? error.message : String(error),
        })
      );
      return jsonResponse({ ok: false, error: "Internal server error" }, 500);
    }
  },
} satisfies ExportedHandler<Env>;
