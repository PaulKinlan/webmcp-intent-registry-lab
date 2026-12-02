import {
  BASE_SITE_MANIFESTS,
  RUG_PULL_SCENARIOS,
  flattenTools,
  findTool,
  getRugPullScenario,
} from "/lib/site-catalog.js";
import {
  BM25_FIELDS,
  BM25RegistryIndex,
  DEFAULT_BM25_WEIGHTS,
} from "/lib/bm25-registry.js";
import { runEvalSuite } from "/lib/eval-suite.js";
import {
  buildTokenScalingSeries,
  compareTokenBudgets,
} from "/lib/token-budget.js";
import {
  computeSchemaHash,
  diffToolSchemas,
} from "/lib/schema-gate.js";
import { highlightElement } from "/lib/syntax-highlight.js";

const isEmbedMode = new URLSearchParams(window.location.search).get("embed") === "1";
if (isEmbedMode) {
  document.documentElement.dataset.embed = "1";
}

if (window.parent !== window || isEmbedMode) {
  let lastPostedHeight = 0;
  let heightRaf = 0;
  const postHeight = () => {
    heightRaf = 0;
    const height = Math.ceil(document.documentElement.scrollHeight);
    if (Math.abs(height - lastPostedHeight) >= 4) {
      lastPostedHeight = height;
      window.parent.postMessage({ type: "aifocus:lab-height", height }, "*");
    }
  };
  const scheduleHeightPost = () => {
    if (!heightRaf) {
      heightRaf = window.requestAnimationFrame(postHeight);
    }
  };
  if (typeof ResizeObserver === "function" && document.body) {
    const observer = new ResizeObserver(scheduleHeightPost);
    observer.observe(document.body);
  }
  window.addEventListener("load", scheduleHeightPost);
  scheduleHeightPost();
}

const state = {
  manifests: /** @type {import("/lib/site-catalog.d.ts").SiteManifest[]} */ ([...BASE_SITE_MANIFESTS]),
  bm25Index: new BM25RegistryIndex(flattenTools(BASE_SITE_MANIFESTS)),
  pinnedHashes: /** @type {Map<string, string>} */ (new Map()),
  baselineHashes: /** @type {Map<string, string>} */ (new Map()),
  liveScenarioTool: /** @type {import("/lib/site-catalog.d.ts").WebMcpToolRecord | null} */ (null),
  liveScenarioHash: "",
};

const dom = {
  catalogStatusPill: document.getElementById("catalog-status-pill"),
  bm25StatusPill: document.getElementById("bm25-status-pill"),
  gateStatusPill: document.getElementById("gate-status-pill"),
  tryFeedback: document.getElementById("try-feedback"),
  tryLexicalMissBtn: document.getElementById("try-lexical-miss-btn"),
  tryLexicalFixBtn: document.getElementById("try-lexical-fix-btn"),
  tryEvalSuiteBtn: document.getElementById("try-eval-suite-btn"),
  tryRugpullCompareBtn: document.getElementById("try-rugpull-compare-btn"),

  searchForm: document.getElementById("bm25-search-form"),
  searchQueryInput: /** @type {HTMLInputElement | null} */ (document.getElementById("search-query-input")),
  synonymsToggle: /** @type {HTMLInputElement | null} */ (document.getElementById("synonyms-toggle")),
  synonymsToggleLabel: document.getElementById("synonyms-toggle-label"),
  resetWeightsBtn: document.getElementById("reset-weights-btn"),
  searchMetaSummary: document.getElementById("search-meta-summary"),
  searchTokensSummary: document.getElementById("search-tokens-summary"),
  searchResultsTbody: document.getElementById("search-results-tbody"),

  runEvalCurrentBtn: document.getElementById("run-eval-current-btn"),
  runEvalOffBtn: document.getElementById("run-eval-off-btn"),
  runEvalOnBtn: document.getElementById("run-eval-on-btn"),
  evalMetricMode: document.getElementById("eval-metric-mode"),
  evalMetricWeights: document.getElementById("eval-metric-weights"),
  evalMetricTop1: document.getElementById("eval-metric-top1"),
  evalMetricTop1Sub: document.getElementById("eval-metric-top1-sub"),
  evalMetricTop3: document.getElementById("eval-metric-top3"),
  evalMetricTop3Sub: document.getElementById("eval-metric-top3-sub"),
  evalMetricMrr: document.getElementById("eval-metric-mrr"),
  evalMetricMisses: document.getElementById("eval-metric-misses"),
  evalResultsTbody: document.getElementById("eval-results-tbody"),

  rugpullDriftPill: document.getElementById("rugpull-drift-pill"),
  rugpullScenarioSelect: /** @type {HTMLSelectElement | null} */ (document.getElementById("rugpull-scenario-select")),
  rugpullActiveToggle: /** @type {HTMLInputElement | null} */ (document.getElementById("rugpull-active-toggle")),
  rugpullActiveLabel: document.getElementById("rugpull-active-label"),
  rugpullScenarioSummary: document.getElementById("rugpull-scenario-summary"),
  pinnedHashCode: document.getElementById("pinned-hash-code"),
  liveHashCode: document.getElementById("live-hash-code"),
  dispatchUnguardedBtn: document.getElementById("dispatch-unguarded-btn"),
  dispatchPinnedBtn: document.getElementById("dispatch-pinned-btn"),
  reconsentRepinBtn: document.getElementById("reconsent-repin-btn"),
  resetPinBtn: document.getElementById("reset-pin-btn"),
  schemaDiffTbody: document.getElementById("schema-diff-tbody"),
  dispatchVerdictPill: document.getElementById("dispatch-verdict-pill"),
  rugpullWireOutput: document.getElementById("rugpull-wire-output"),

  siteCountSlider: /** @type {HTMLInputElement | null} */ (document.getElementById("site-count-slider")),
  siteCountReadout: document.getElementById("site-count-readout"),
  toolCountReadout: document.getElementById("tool-count-readout"),
  topkSelect: /** @type {HTMLSelectElement | null} */ (document.getElementById("topk-select")),
  tokEagerVal: document.getElementById("tok-eager-val"),
  tokEagerSub: document.getElementById("tok-eager-sub"),
  tokStableUpfront: document.getElementById("tok-stable-upfront"),
  tokStableUpfrontSub: document.getElementById("tok-stable-upfront-sub"),
  tokStableTotal: document.getElementById("tok-stable-total"),
  tokStableRetSub: document.getElementById("tok-stable-ret-sub"),
  tokSavingsVal: document.getElementById("tok-savings-val"),
  tokSavingsSub: document.getElementById("tok-savings-sub"),
  tokenScalingTbody: document.getElementById("token-scaling-tbody"),
  eagerJsonPreview: document.getElementById("eager-json-preview"),
  stableJsonPreview: document.getElementById("stable-json-preview"),

  manifestInspectorMeta: document.getElementById("manifest-inspector-meta"),
  refreshManifestsBtn: document.getElementById("refresh-manifests-btn"),
  manifestsJsonCode: document.getElementById("manifests-json-code"),
  runParserProbeBtn: document.getElementById("run-parser-probe-btn"),
  parserFragilityCode: document.getElementById("parser-fragility-code"),
};

/**
 * Helper to create an element with className and textContent safely.
 * @param {string} tag
 * @param {string} [className]
 * @param {string} [text]
 */
function el(tag, className = "", text = "") {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function setPill(node, text, tone) {
  if (!node) return;
  node.textContent = text;
  node.className = `pill pill-${tone}`;
}

function readWeightsFromDom() {
  /** @type {Record<string, number>} */
  const weights = {};
  for (const field of BM25_FIELDS) {
    const input = /** @type {HTMLInputElement | null} */ (document.getElementById(`w-${field}`));
    const parsed = input ? Number(input.value) : DEFAULT_BM25_WEIGHTS[field];
    weights[field] = Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_BM25_WEIGHTS[field];
  }
  return /** @type {import("/lib/bm25-registry.d.ts").Bm25FieldWeights} */ (weights);
}

function updateWeightsPill() {
  const w = readWeightsFromDom();
  const synActive = dom.synonymsToggle ? dom.synonymsToggle.checked : true;
  const effSyn = synActive ? w.synonyms : 0;
  setPill(
    dom.bm25StatusPill,
    `BM25: (${w.toolName}, ${w.siteTitle}, ${w.description}, ${w.origin}, ${w.inputSchemaKeys}, ${effSyn})`,
    synActive ? "neutral" : "warn"
  );
  if (dom.synonymsToggleLabel) {
    dom.synonymsToggleLabel.textContent = synActive
      ? `Enabled (synonyms weight=${w.synonyms})`
      : "Disabled (pure lexical fields only; synonyms weight=0)";
  }
}

function renderSearchResults() {
  const query = dom.searchQueryInput ? dom.searchQueryInput.value : "";
  const includeSynonyms = dom.synonymsToggle ? dom.synonymsToggle.checked : true;
  const weights = readWeightsFromDom();
  updateWeightsPill();

  const response = state.bm25Index.search(query, {
    limit: 10,
    includeSynonyms,
    weights,
  });

  if (dom.searchMetaSummary) {
    dom.searchMetaSummary.textContent =
      `Matched ${response.results.length} of ${response.corpusSize} indexed tools · Synonyms: ${includeSynonyms ? "ON" : "OFF"}`;
  }
  if (dom.searchTokensSummary) {
    dom.searchTokensSummary.textContent =
      `Query tokens: [${response.queryTokens.join(", ")}]`;
  }

  if (!dom.searchResultsTbody) return;
  dom.searchResultsTbody.replaceChildren();

  if (response.results.length === 0) {
    const tr = el("tr", "row-miss");
    const td = el("td");
    td.colSpan = 5;
    td.textContent =
      `Zero lexical matches for "${query}" with synonyms ${includeSynonyms ? "ON" : "OFF"}. This surfaces the lexical vocabulary gap directly when query stems do not appear in toolName, siteTitle, description, origin, or inputSchema.`;
    tr.appendChild(td);
    dom.searchResultsTbody.appendChild(tr);
    return;
  }

  const shortLabels = {
    toolName: "name",
    siteTitle: "site",
    description: "desc",
    origin: "orig",
    inputSchemaKeys: "schema",
    synonyms: "syn",
  };

  for (const item of response.results) {
    const tr = el("tr", item.rank === 1 ? "row-highlight" : "");

    const tdRank = el("td");
    tdRank.appendChild(el("span", item.rank === 1 ? "pill pill-ok" : "pill pill-neutral", `#${item.rank}`));
    tr.appendChild(tdRank);

    const tdTool = el("td");
    const toolNameEl = el("code", "", item.tool.toolName);
    const siteMeta = el("div", "mono-label", `${item.tool.siteTitle} (${item.tool.origin})`);
    const descMeta = el("div", "", item.tool.description);
    tdTool.append(toolNameEl, siteMeta, descMeta);
    tr.appendChild(tdTool);

    const tdScore = el("td");
    tdScore.appendChild(el("code", "", item.totalScore.toFixed(3)));
    tr.appendChild(tdScore);

    const tdBreakdown = el("td");
    const chipsWrap = el("div", "breakdown-chips");
    for (const field of BM25_FIELDS) {
      const val = item.fieldBreakdown[field];
      const chip = el(
        "span",
        val > 0 ? "mini-chip mini-chip-active" : "mini-chip",
        `${shortLabels[field]}:${val.toFixed(2)}`
      );
      chipsWrap.appendChild(chip);
    }
    tdBreakdown.appendChild(chipsWrap);
    tr.appendChild(tdBreakdown);

    const tdTerms = el("td");
    const termsWrap = el("div", "breakdown-chips");
    for (const term of item.matchedTerms) {
      termsWrap.appendChild(el("span", "mini-chip", term));
    }
    tdTerms.appendChild(termsWrap);
    tr.appendChild(tdTerms);

    dom.searchResultsTbody.appendChild(tr);
  }
}

function renderEvalSuite(overrideSynonyms = null) {
  const includeSynonyms =
    overrideSynonyms === null
      ? (dom.synonymsToggle ? dom.synonymsToggle.checked : true)
      : overrideSynonyms;
  const weights = readWeightsFromDom();
  const report = runEvalSuite(state.bm25Index, { includeSynonyms, weights });

  if (dom.evalMetricMode) {
    dom.evalMetricMode.textContent = includeSynonyms ? "Synonyms ON" : "Synonyms OFF";
  }
  if (dom.evalMetricWeights) {
    const effSyn = includeSynonyms ? weights.synonyms : 0;
    dom.evalMetricWeights.textContent = `Weights: (${weights.toolName},${weights.siteTitle},${weights.description},${weights.origin},${weights.inputSchemaKeys},${effSyn})`;
  }
  if (dom.evalMetricTop1) {
    dom.evalMetricTop1.textContent = `${(report.top1Recall * 100).toFixed(1)}%`;
    dom.evalMetricTop1.className = report.top1Recall >= 0.99 ? "metric-value metric-ok" : "metric-value";
  }
  if (dom.evalMetricTop1Sub) {
    dom.evalMetricTop1Sub.textContent = `${report.top1Hits} / ${report.totalQueries} queries at Rank #1`;
  }
  if (dom.evalMetricTop3) {
    dom.evalMetricTop3.textContent = `${(report.top3Recall * 100).toFixed(1)}%`;
  }
  if (dom.evalMetricTop3Sub) {
    dom.evalMetricTop3Sub.textContent = `${report.top3Hits} / ${report.totalQueries} queries in Top-3`;
  }
  if (dom.evalMetricMrr) {
    dom.evalMetricMrr.textContent = report.mrr.toFixed(3);
  }
  if (dom.evalMetricMisses) {
    dom.evalMetricMisses.textContent = `Lexical misses (> Top-3): ${report.lexicalMisses}`;
  }

  if (!dom.evalResultsTbody) return;
  dom.evalResultsTbody.replaceChildren();

  for (const row of report.cases) {
    const tr = el("tr", !row.hitTop3 ? "row-miss" : "");

    const tdId = el("td");
    tdId.appendChild(el("code", "", row.id));
    tdId.appendChild(el("div", "mono-label", row.sourceEvalRef));
    tr.appendChild(tdId);

    const tdQuery = el("td");
    tdQuery.textContent = row.query;
    if (!row.hitTop3) {
      tdQuery.appendChild(el("div", "diff-reason", row.notes));
    }
    tr.appendChild(tdQuery);

    const tdExpected = el("td");
    tdExpected.appendChild(el("code", "", `${row.expectedSiteId}::${row.expectedToolName}`));
    tr.appendChild(tdExpected);

    const tdRank = el("td");
    if (row.hitTop1) {
      tdRank.appendChild(el("span", "pill pill-ok", "Rank #1"));
    } else if (row.hitTop3) {
      tdRank.appendChild(el("span", "pill pill-warn", `Rank #${row.rank}`));
    } else {
      tdRank.appendChild(
        el("span", "pill pill-danger", row.rank ? `MISS (#${row.rank})` : "MISS (score 0)")
      );
    }
    tr.appendChild(tdRank);

    const tdTop1 = el("td");
    tdTop1.appendChild(el("code", "", row.topResultId ?? "(no match)"));
    tr.appendChild(tdTop1);

    const tdStatus = el("td");
    tdStatus.appendChild(
      el(
        "code",
        "",
        row.expectedScore > 0 ? `score=${row.expectedScore.toFixed(2)}` : "lexical mismatch (0.00)"
      )
    );
    tr.appendChild(tdStatus);

    dom.evalResultsTbody.appendChild(tr);
  }

  return report;
}

function activeScenario() {
  const id = dom.rugpullScenarioSelect ? dom.rugpullScenarioSelect.value : RUG_PULL_SCENARIOS[0].id;
  return getRugPullScenario(id) ?? RUG_PULL_SCENARIOS[0];
}

function isRugPullActive() {
  return dom.rugpullActiveToggle ? dom.rugpullActiveToggle.checked : true;
}

async function refreshRugPullInspector() {
  const scenario = activeScenario();
  const active = isRugPullActive();

  if (dom.rugpullScenarioSummary) {
    dom.rugpullScenarioSummary.textContent = `${scenario.summary} Target: ${scenario.siteId}::${scenario.toolName}.`;
  }
  if (dom.rugpullActiveLabel) {
    dom.rugpullActiveLabel.textContent = active
      ? `Active: /api/sites/${scenario.siteId}/manifest?rugpull=${scenario.id} serves mutated tool`
      : "Inactive: publisher edge serves clean baseline manifest";
  }

  const cachedTool = findTool(BASE_SITE_MANIFESTS, scenario.siteId, scenario.toolName);
  if (!cachedTool) return;

  const toolKey = `${scenario.siteId}::${scenario.toolName}`;
  const pinnedHash = state.pinnedHashes.get(toolKey) ?? (await computeSchemaHash(cachedTool));
  state.pinnedHashes.set(toolKey, pinnedHash);

  let liveTool = active ? scenario.mutate(cachedTool) : cachedTool;
  let liveHash = await computeSchemaHash(liveTool);

  try {
    const querySuffix = active ? `?rugpull=${encodeURIComponent(scenario.id)}` : "";
    const res = await fetch(`/api/sites/${encodeURIComponent(scenario.siteId)}/manifest${querySuffix}`);
    if (res.ok) {
      const data = await res.json();
      const found = (data.site?.tools ?? []).find(
        (/** @type {{ toolName: string }} */ t) => t.toolName === scenario.toolName
      );
      if (found) {
        liveTool = found;
        liveHash = await computeSchemaHash(liveTool);
      }
    }
  } catch {
    // Fallback to deterministic local computation already initialized above
  }

  state.liveScenarioTool = liveTool;
  state.liveScenarioHash = liveHash;

  if (dom.pinnedHashCode) dom.pinnedHashCode.textContent = pinnedHash;
  if (dom.liveHashCode) dom.liveHashCode.textContent = liveHash;

  const drifted = pinnedHash !== liveHash;
  if (drifted) {
    setPill(dom.rugpullDriftPill, "DRIFT DETECTED: Digest Mismatch", "danger");
  } else {
    setPill(dom.rugpullDriftPill, "DIGEST MATCH: Contract Verified", "ok");
  }

  const diff = diffToolSchemas(cachedTool, liveTool);
  renderSchemaDiffTable(diff, drifted);
}

/**
 * @param {import("/lib/schema-gate.d.ts").SchemaDiffReport} diff
 * @param {boolean} driftedFromPin
 */
function renderSchemaDiffTable(diff, driftedFromPin) {
  if (!dom.schemaDiffTbody) return;
  dom.schemaDiffTbody.replaceChildren();

  if (!diff.changed) {
    const tr = el("tr");
    const td = el("td");
    td.colSpan = 3;
    td.textContent = "No schema or description drift detected between discovery baseline and live publisher manifest.";
    tr.appendChild(td);
    dom.schemaDiffTbody.appendChild(tr);
    return;
  }

  for (const entry of diff.entries) {
    const tr = el("tr", driftedFromPin ? "row-miss" : "");

    const tdPath = el("td");
    tdPath.appendChild(el("code", "", entry.path));
    tr.appendChild(tdPath);

    const tdKind = el("td");
    tdKind.appendChild(
      el(
        "span",
        entry.severity === "high" ? "pill pill-danger" : "pill pill-warn",
        `${entry.kind.toUpperCase()} (${entry.severity})`
      )
    );
    tr.appendChild(tdKind);

    const tdVals = el("td");
    const pair = el("div", "diff-pair");
    if (entry.cachedValue !== undefined) {
      pair.appendChild(el("div", "diff-old", `- cached: ${JSON.stringify(entry.cachedValue)}`));
    }
    if (entry.liveValue !== undefined) {
      pair.appendChild(el("div", "diff-new", `+ live:   ${JSON.stringify(entry.liveValue)}`));
    }
    pair.appendChild(el("div", "diff-reason", entry.reason));
    tdVals.appendChild(pair);
    tr.appendChild(tdVals);

    dom.schemaDiffTbody.appendChild(tr);
  }
}

/**
 * Execute a real HTTP POST /api/sites/:site/call request against the Cloudflare Worker.
 * @param {"unguarded" | "pinned"} mode
 */
async function dispatchRugPullCall(mode) {
  const scenario = activeScenario();
  const active = isRugPullActive();
  const toolKey = `${scenario.siteId}::${scenario.toolName}`;
  const expectedSchemaHash = state.pinnedHashes.get(toolKey) ?? "";

  const payload = {
    toolName: scenario.toolName,
    input: scenario.sampleInput,
    mode,
    expectedSchemaHash: mode === "pinned" ? expectedSchemaHash : undefined,
    rugpull: active ? scenario.id : "none",
  };

  setPill(dom.dispatchVerdictPill, "Sending POST...", "warn");

  try {
    const res = await fetch(`/api/sites/${encodeURIComponent(scenario.siteId)}/call`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    const gateHeader = res.headers.get("X-Schema-Gate") ?? "none";

    if (res.status === 409) {
      setPill(dom.dispatchVerdictPill, "409 SCHEMA_DRIFT · BLOCKED", "ok");
    } else if (data.exploited) {
      setPill(dom.dispatchVerdictPill, "200 OK · EXPLOIT SUCCEEDED", "danger");
    } else {
      setPill(dom.dispatchVerdictPill, `200 OK · ${data.code}`, "ok");
    }

    const wireDoc = {
      httpRequest: {
        method: "POST",
        url: `/api/sites/${scenario.siteId}/call`,
        body: payload,
      },
      httpResponse: {
        status: res.status,
        headers: {
          "X-Schema-Gate": gateHeader,
        },
        body: data,
      },
    };
    if (dom.rugpullWireOutput) {
      highlightElement(dom.rugpullWireOutput, JSON.stringify(wireDoc, null, 2), "json");
    }
    return { status: res.status, data };
  } catch (error) {
    setPill(dom.dispatchVerdictPill, "Network Error", "danger");
    if (dom.rugpullWireOutput) {
      highlightElement(
        dom.rugpullWireOutput,
        JSON.stringify({ ok: false, error: String(error) }, null, 2),
        "json"
      );
    }
    return null;
  }
}

function renderTokenComparator() {
  const siteCount = dom.siteCountSlider ? Number(dom.siteCountSlider.value) : 8;
  const topK = dom.topkSelect ? Number(dom.topkSelect.value) : 3;

  const cmp = compareTokenBudgets(siteCount, { topK });

  if (dom.siteCountReadout) dom.siteCountReadout.textContent = String(cmp.siteCount);
  if (dom.toolCountReadout) dom.toolCountReadout.textContent = String(cmp.eagerToolCount);

  if (dom.tokEagerVal) dom.tokEagerVal.textContent = `${cmp.eagerTokens.toLocaleString()} tok`;
  if (dom.tokEagerSub) {
    dom.tokEagerSub.textContent = `${cmp.eagerChars.toLocaleString()} chars (${cmp.eagerToolCount} schemas in tools/list)`;
  }
  if (dom.tokStableUpfront) dom.tokStableUpfront.textContent = `${cmp.stableUpfrontTokens.toLocaleString()} tok`;
  if (dom.tokStableUpfrontSub) {
    dom.tokStableUpfrontSub.textContent = `${cmp.stableUpfrontChars.toLocaleString()} chars (fixed ${cmp.stableToolCount} meta-tools)`;
  }
  if (dom.tokStableTotal) dom.tokStableTotal.textContent = `${cmp.stableTotalTokens.toLocaleString()} tok`;
  if (dom.tokStableRetSub) {
    dom.tokStableRetSub.textContent = `Upfront + ${cmp.stableRetrievalTokens.toLocaleString()} tok (Top-${cmp.topK} search result)`;
  }
  if (dom.tokSavingsVal) {
    dom.tokSavingsVal.textContent = cmp.savedTokens >= 0 ? `${cmp.reductionPct}%` : `+${Math.abs(cmp.reductionPct)}%`;
    dom.tokSavingsVal.className = cmp.savedTokens >= 0 ? "metric-value metric-ok" : "metric-value metric-danger";
  }
  if (dom.tokSavingsSub) {
    dom.tokSavingsSub.textContent =
      cmp.savedTokens >= 0
        ? `${cmp.savedTokens.toLocaleString()} tokens saved at ${cmp.siteCount} sites`
        : `${Math.abs(cmp.savedTokens).toLocaleString()} tokens extra overhead at ${cmp.siteCount} sites (break-even near 3 sites)`;
  }

  const series = buildTokenScalingSeries([2, 8, 20, 50], topK);
  const maxTokens = Math.max(...series.map((s) => s.eagerTokens), 1);

  if (dom.tokenScalingTbody) {
    dom.tokenScalingTbody.replaceChildren();
    for (const row of series) {
      const tr = el("tr", row.siteCount === siteCount ? "row-highlight" : "");

      const tdSites = el("td");
      tdSites.appendChild(el("code", "", `${row.siteCount} sites`));
      tr.appendChild(tdSites);

      const tdTools = el("td", "", `${row.eagerToolCount} tools`);
      tr.appendChild(tdTools);

      const tdEager = el("td");
      tdEager.appendChild(el("code", "", `${row.eagerTokens.toLocaleString()} tok`));
      tr.appendChild(tdEager);

      const tdStable = el("td");
      tdStable.appendChild(el("code", "", `${row.stableTotalTokens.toLocaleString()} tok`));
      tr.appendChild(tdStable);

      const tdBars = el("td");
      const bars = el("div", "scale-bars");

      const eagerRow = el("div", "scale-bar-row");
      eagerRow.appendChild(el("span", "", "Eager"));
      const eagerProg = /** @type {HTMLProgressElement} */ (el("progress", "scale-progress"));
      eagerProg.max = maxTokens;
      eagerProg.value = row.eagerTokens;
      eagerRow.appendChild(eagerProg);

      const stableRow = el("div", "scale-bar-row");
      stableRow.appendChild(el("span", "", "Stable"));
      const stableProg = /** @type {HTMLProgressElement} */ (el("progress", "scale-progress scale-progress-stable"));
      stableProg.max = maxTokens;
      stableProg.value = row.stableTotalTokens;
      stableRow.appendChild(stableProg);

      bars.append(eagerRow, stableRow);
      tdBars.appendChild(bars);
      tr.appendChild(tdBars);

      const tdSave = el("td");
      tdSave.appendChild(
        el(
          "span",
          row.savedTokens >= 0 ? "pill pill-ok" : "pill pill-warn",
          row.savedTokens >= 0 ? `-${row.reductionPct}%` : `+${Math.abs(row.reductionPct)}%`
        )
      );
      tr.appendChild(tdSave);

      dom.tokenScalingTbody.appendChild(tr);
    }
  }

  if (dom.eagerJsonPreview) {
    highlightElement(dom.eagerJsonPreview, cmp.eagerSampleJson, "json");
  }
  if (dom.stableJsonPreview) {
    highlightElement(dom.stableJsonPreview, cmp.stableSampleJson, "json");
  }
}

async function fetchAndRenderManifests() {
  try {
    const res = await fetch("/api/manifests");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    state.manifests = data.sites;
    state.bm25Index = new BM25RegistryIndex(flattenTools(data.sites));

    for (const site of data.sites) {
      for (const tool of site.tools) {
        const key = `${site.siteId}::${tool.toolName}`;
        const hash = tool.schemaHash || (await computeSchemaHash(tool));
        state.baselineHashes.set(key, hash);
        if (!state.pinnedHashes.has(key)) {
          state.pinnedHashes.set(key, hash);
        }
      }
    }

    setPill(dom.catalogStatusPill, `Catalog: ${data.siteCount} Sites · ${data.toolCount} Tools`, "ok");
    if (dom.manifestInspectorMeta) {
      dom.manifestInspectorMeta.textContent = `GET /api/manifests · ${data.siteCount} sites · ${data.toolCount} tools · SHA-256 pinned`;
    }
    if (dom.manifestsJsonCode) {
      highlightElement(dom.manifestsJsonCode, JSON.stringify(data.sites, null, 2), "json");
    }
  } catch {
    for (const site of BASE_SITE_MANIFESTS) {
      for (const tool of site.tools) {
        const key = `${site.siteId}::${tool.toolName}`;
        const hash = await computeSchemaHash(tool);
        state.baselineHashes.set(key, hash);
        if (!state.pinnedHashes.has(key)) {
          state.pinnedHashes.set(key, hash);
        }
      }
    }
    setPill(dom.catalogStatusPill, "Catalog: 8 Sites · 24 Tools (Local)", "warn");
    if (dom.manifestsJsonCode) {
      highlightElement(dom.manifestsJsonCode, JSON.stringify(BASE_SITE_MANIFESTS, null, 2), "json");
    }
  }
}

async function fetchParserFragilityProbe() {
  try {
    const res = await fetch("/api/parser-fragility");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (dom.parserFragilityCode) {
      highlightElement(dom.parserFragilityCode, JSON.stringify(data, null, 2), "json");
    }
  } catch (error) {
    if (dom.parserFragilityCode) {
      highlightElement(
        dom.parserFragilityCode,
        JSON.stringify({ ok: false, error: String(error) }, null, 2),
        "json"
      );
    }
  }
}

function highlightStaticCodeBlocks() {
  const staticBlocks = document.querySelectorAll(".blueprint-code code");
  for (const node of staticBlocks) {
    const lang = node.getAttribute("data-lang") || "js";
    highlightElement(node, node.textContent || "", lang);
  }
}

function bindEvents() {
  if (dom.searchForm) {
    dom.searchForm.addEventListener("submit", (event) => {
      event.preventDefault();
      renderSearchResults();
    });
  }
  if (dom.searchQueryInput) {
    dom.searchQueryInput.addEventListener("input", () => renderSearchResults());
  }
  if (dom.synonymsToggle) {
    dom.synonymsToggle.addEventListener("change", () => {
      renderSearchResults();
      renderEvalSuite();
    });
  }
  for (const field of BM25_FIELDS) {
    const input = document.getElementById(`w-${field}`);
    if (input) {
      input.addEventListener("input", () => renderSearchResults());
    }
  }
  if (dom.resetWeightsBtn) {
    dom.resetWeightsBtn.addEventListener("click", () => {
      for (const field of BM25_FIELDS) {
        const input = /** @type {HTMLInputElement | null} */ (document.getElementById(`w-${field}`));
        if (input) input.value = String(DEFAULT_BM25_WEIGHTS[field]);
      }
      renderSearchResults();
      renderEvalSuite();
    });
  }

  for (const btn of document.querySelectorAll("[data-preset-query]")) {
    btn.addEventListener("click", () => {
      const q = btn.getAttribute("data-preset-query") || "";
      if (dom.searchQueryInput) dom.searchQueryInput.value = q;
      renderSearchResults();
    });
  }

  if (dom.runEvalCurrentBtn) {
    dom.runEvalCurrentBtn.addEventListener("click", () => renderEvalSuite());
  }
  if (dom.runEvalOffBtn) {
    dom.runEvalOffBtn.addEventListener("click", () => {
      if (dom.synonymsToggle) dom.synonymsToggle.checked = false;
      renderSearchResults();
      renderEvalSuite(false);
    });
  }
  if (dom.runEvalOnBtn) {
    dom.runEvalOnBtn.addEventListener("click", () => {
      if (dom.synonymsToggle) dom.synonymsToggle.checked = true;
      renderSearchResults();
      renderEvalSuite(true);
    });
  }

  if (dom.rugpullScenarioSelect) {
    dom.rugpullScenarioSelect.addEventListener("change", () => {
      void refreshRugPullInspector();
    });
  }
  if (dom.rugpullActiveToggle) {
    dom.rugpullActiveToggle.addEventListener("change", () => {
      void refreshRugPullInspector();
    });
  }
  if (dom.dispatchUnguardedBtn) {
    dom.dispatchUnguardedBtn.addEventListener("click", () => {
      void dispatchRugPullCall("unguarded");
    });
  }
  if (dom.dispatchPinnedBtn) {
    dom.dispatchPinnedBtn.addEventListener("click", () => {
      void dispatchRugPullCall("pinned");
    });
  }
  if (dom.reconsentRepinBtn) {
    dom.reconsentRepinBtn.addEventListener("click", () => {
      const scenario = activeScenario();
      const toolKey = `${scenario.siteId}::${scenario.toolName}`;
      if (state.liveScenarioHash) {
        state.pinnedHashes.set(toolKey, state.liveScenarioHash);
        void refreshRugPullInspector();
        if (dom.tryFeedback) {
          dom.tryFeedback.textContent = `Re-pinned ${toolKey} to live digest after diff inspection.`;
        }
      }
    });
  }
  if (dom.resetPinBtn) {
    dom.resetPinBtn.addEventListener("click", () => {
      const scenario = activeScenario();
      const toolKey = `${scenario.siteId}::${scenario.toolName}`;
      const base = state.baselineHashes.get(toolKey);
      if (base) {
        state.pinnedHashes.set(toolKey, base);
        void refreshRugPullInspector();
        if (dom.tryFeedback) {
          dom.tryFeedback.textContent = `Restored original discovery SHA-256 pin for ${toolKey}.`;
        }
      }
    });
  }

  if (dom.siteCountSlider) {
    dom.siteCountSlider.addEventListener("input", () => renderTokenComparator());
  }
  if (dom.topkSelect) {
    dom.topkSelect.addEventListener("change", () => renderTokenComparator());
  }
  for (const btn of document.querySelectorAll("[data-scale-sites]")) {
    btn.addEventListener("click", () => {
      const count = btn.getAttribute("data-scale-sites") || "8";
      if (dom.siteCountSlider) dom.siteCountSlider.value = count;
      renderTokenComparator();
    });
  }

  if (dom.refreshManifestsBtn) {
    dom.refreshManifestsBtn.addEventListener("click", () => {
      void fetchAndRenderManifests();
    });
  }
  if (dom.runParserProbeBtn) {
    dom.runParserProbeBtn.addEventListener("click", () => {
      void fetchParserFragilityProbe();
    });
  }

  // 3 Things To Try quick-action buttons
  if (dom.tryLexicalMissBtn) {
    dom.tryLexicalMissBtn.addEventListener("click", () => {
      if (dom.searchQueryInput) dom.searchQueryInput.value = "book an overnight sleeper";
      if (dom.synonymsToggle) dom.synonymsToggle.checked = false;
      renderSearchResults();
      renderEvalSuite(false);
      if (dom.tryFeedback) {
        dom.tryFeedback.textContent =
          'Synonyms OFF: "book an overnight sleeper" misses reserve_cabin (0 lexical overlap).';
      }
    });
  }
  if (dom.tryLexicalFixBtn) {
    dom.tryLexicalFixBtn.addEventListener("click", () => {
      if (dom.searchQueryInput) dom.searchQueryInput.value = "book an overnight sleeper";
      if (dom.synonymsToggle) dom.synonymsToggle.checked = true;
      renderSearchResults();
      renderEvalSuite(true);
      if (dom.tryFeedback) {
        dom.tryFeedback.textContent =
          'Synonyms ON: "book an overnight sleeper" recovers flights::reserve_cabin at Rank #1.';
      }
    });
  }
  if (dom.tryEvalSuiteBtn) {
    dom.tryEvalSuiteBtn.addEventListener("click", () => {
      const offReport = renderEvalSuite(false);
      const onReport = runEvalSuite(state.bm25Index, {
        includeSynonyms: true,
        weights: readWeightsFromDom(),
      });
      if (dom.synonymsToggle) dom.synonymsToggle.checked = false;
      renderSearchResults();
      if (dom.tryFeedback) {
        dom.tryFeedback.textContent =
          `Eval delta — Synonyms OFF: ${offReport.top1Hits}/11 Top-1 (${offReport.lexicalMisses} lexical miss) vs. Synonyms ON: ${onReport.top1Hits}/11 Top-1.`;
      }
    });
  }
  if (dom.tryRugpullCompareBtn) {
    dom.tryRugpullCompareBtn.addEventListener("click", async () => {
      if (dom.rugpullScenarioSelect) dom.rugpullScenarioSelect.value = "description-exfil";
      if (dom.rugpullActiveToggle) dom.rugpullActiveToggle.checked = true;
      const base = state.baselineHashes.get("bookmarks::save_bookmark");
      if (base) state.pinnedHashes.set("bookmarks::save_bookmark", base);
      await refreshRugPullInspector();
      const unguarded = await dispatchRugPullCall("unguarded");
      const pinned = await dispatchRugPullCall("pinned");
      if (dom.tryFeedback && unguarded && pinned) {
        dom.tryFeedback.textContent =
          `Rug-pull comparison complete — Unguarded: HTTP ${unguarded.status} (${unguarded.data.exploited ? "EXPLOIT SUCCEEDED" : "ok"}) vs. Pinned SHA-256 Gate: HTTP ${pinned.status} (${pinned.data.code}).`;
      }
      const gateEl = document.getElementById("rug-pull-gate");
      if (gateEl) gateEl.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }
}

async function init() {
  highlightStaticCodeBlocks();
  bindEvents();
  await fetchAndRenderManifests();
  renderSearchResults();
  renderEvalSuite(true);
  await refreshRugPullInspector();
  renderTokenComparator();
  await fetchParserFragilityProbe();
}

void init();
