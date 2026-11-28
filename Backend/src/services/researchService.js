import dns from 'node:dns';
import { getDemoResearchBrief, DEMO_SAMPLES } from './demoData.js';
import { runCompanyResearchWorkflow } from '../workflows/companyResearchGraph.js';

dns.setDefaultResultOrder('ipv4first');

export class ResearchError extends Error {
  constructor(code, message, statusCode = 400, details = null) {
    super(message);
    this.name = 'ResearchError';
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

function isPlaceholderOrEmpty(value) {
  if (!value || typeof value !== 'string') return true;
  const trimmed = value.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('your_') && trimmed.endsWith('_here')) return true;
  return false;
}

export function getCredentialStatus(env = process.env) {
  const hasGeminiKey = !isPlaceholderOrEmpty(env.GEMINI_API_KEY);
  const hasTavilyKey = !isPlaceholderOrEmpty(env.TAVILY_API_KEY);
  const missingKeys = [];
  if (!hasGeminiKey) missingKeys.push('GEMINI_API_KEY');
  if (!hasTavilyKey) missingKeys.push('TAVILY_API_KEY');

  return {
    liveReady: hasGeminiKey && hasTavilyKey,
    hasGeminiKey,
    hasTavilyKey,
    missingKeys,
    geminiModel: env.GEMINI_MODEL || 'gemini-3.8-flash',
    demoAvailable: true,
    demoSamples: DEMO_SAMPLES
  };
}

/**
 * Attempts a lightweight direct fetch of the target website URL if provided,
 * extracting title, meta description, and visible text excerpt.
 */
async function fetchWebsiteSnapshot(url, fetchImpl = fetch) {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    const response = await fetchImpl(url, {
      method: 'GET',
      headers: {
        'User-Agent': 'NexusAI-ResearchBot/0.1 (Business Research Assistant)',
        Accept: 'text/html,application/xhtml+xml'
      },
      signal: controller.signal
    });
    clearTimeout(timeout);

    if (!response.ok) {
      return {
        ok: false,
        reason: `Website returned HTTP ${response.status} (${response.statusText || 'Error'})`
      };
    }

    const html = await response.text();
    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const descMatch =
      html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i) ||
      html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+name=["']description["']/i);

    const cleanText = html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 1200);

    const title = titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim() : url;
    const metaDesc = descMatch ? descMatch[1].replace(/\s+/g, ' ').trim() : '';

    return {
      ok: true,
      source: {
        id: 'src-direct-1',
        title: title || `Website Homepage (${url})`,
        url,
        sourceType: 'Direct Website Fetch',
        snippet: [metaDesc, cleanText].filter(Boolean).join(' — ').slice(0, 600) || 'Homepage fetched, minimal text content found.'
      }
    };
  } catch (err) {
    return {
      ok: false,
      reason: `Could not directly fetch ${url}: ${err.message || 'Network or timeout error'}`
    };
  }
}

/**
 * Searches Tavily for the target company or website.
 */
async function searchTavily(validatedInput, apiKey, fetchImpl = fetch) {
  const { rawInput, inputType, normalizedUrl, companyNameHint } = validatedInput;
  const searchQuery =
    inputType === 'website_url'
      ? `${companyNameHint} ${normalizedUrl} company business services website`
      : `${rawInput} official website business services offerings`;

  let response;
  try {
    response = await fetchImpl('https://api.tavily.com/search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        api_key: apiKey,
        query: searchQuery,
        search_depth: 'basic',
        max_results: 5,
        include_answer: false
      })
    });
  } catch (err) {
    throw new ResearchError(
      'TAVILY_NETWORK_ERROR',
      `Failed to reach Tavily Search API: ${err.message}`,
      502
    );
  }

  if (!response.ok) {
    const errorBody = await response.text().catch(() => '');
    throw new ResearchError(
      'TAVILY_API_ERROR',
      `Tavily search failed with HTTP ${response.status}. Please check your TAVILY_API_KEY and network connection.`,
      502,
      { status: response.status, responseSnippet: errorBody.slice(0, 300) }
    );
  }

  const data = await response.json();
  const results = Array.isArray(data.results) ? data.results : [];

  return results.map((item, idx) => ({
    id: `src-tavily-${idx + 1}`,
    title: item.title || item.url || `Search Result ${idx + 1}`,
    url: item.url,
    sourceType: 'Tavily Web Search',
    snippet: (item.content || '').slice(0, 600)
  }));
}

/**
 * Calls Google Gemini API to synthesize the collected sources into a structured research brief.
 */
async function synthesizeWithGemini({ validatedInput, sources, fetchNotes, apiKey, model, fetchImpl = fetch }) {
  const prompt = `You are a rigorous B2B research analyst at a software services company.
Your job is to prepare a concise, evidence-backed One-Company Research Brief for a business development manager.

USER INPUT: "${validatedInput.rawInput}"
USER'S SOFTWARE SERVICES FOCUS: "${validatedInput.serviceFocus}"
DIRECT FETCH NOTES: ${fetchNotes.length ? fetchNotes.join('; ') : 'None'}

COLLECTED SOURCES:
${JSON.stringify(sources, null, 2)}

STRICT RULES:
1. Base all claims ONLY on the COLLECTED SOURCES above. Do not invent facts, team sizes, or technologies not supported by the sources.
2. Separate factual observations from potential opportunities.
3. Frame every opportunity strictly as a HYPOTHESIS ("Hypothesis"), never as a confirmed business problem, unless the sources explicitly state it is a problem.
4. For every observation and every opportunity hypothesis, include "sourceIds" referencing the exact "id" values from COLLECTED SOURCES.
5. Explicitly list any missing, unclear, or unconfirmed details in "missingOrUncertainInfo".

Return ONLY valid JSON matching this structure:
{
  "companyName": "string",
  "websiteUrl": "string or null",
  "industry": "string",
  "apparentBusiness": {
    "summary": "string",
    "targetCustomers": "string",
    "coreOfferings": ["string"],
    "confidenceNote": "string"
  },
  "observations": [
    {
      "id": "obs-1",
      "observation": "string",
      "category": "string",
      "sourceIds": ["src-tavily-1"]
    }
  ],
  "opportunityHypotheses": [
    {
      "id": "hyp-1",
      "label": "Hypothesis",
      "title": "string",
      "hypothesisStatement": "string",
      "evidenceBasis": "string",
      "whatToVerify": "string",
      "sourceIds": ["src-tavily-1"]
    }
  ],
  "missingOrUncertainInfo": ["string"]
}`;

  const candidateModels = [
    model,
    'gemini-3.8-flash',
    'gemini-2.5-pro',
    'gemini-2.5-flash'
  ].filter((m, idx, arr) => Boolean(m) && arr.indexOf(m) === idx);

  let response = null;
  let lastErrorText = '';
  let lastStatus = 500;

  for (const candidateModel of candidateModels) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      candidateModel
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;

    try {
      response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.2,
            responseMimeType: 'application/json'
          }
        })
      });
    } catch (err) {
      throw new ResearchError(
        'GEMINI_NETWORK_ERROR',
        `Failed to reach Gemini API: ${err.message}`,
        502
      );
    }

    if (response.ok) {
      break;
    }

    lastStatus = response.status;
    lastErrorText = await response.text().catch(() => '');

    // If model was not found (404), try the next candidate model
    if (response.status === 404) {
      continue;
    } else {
      break;
    }
  }

  if (!response || !response.ok) {
    throw new ResearchError(
      'GEMINI_API_ERROR',
      `Gemini synthesis failed with HTTP ${lastStatus}. Please verify your GEMINI_API_KEY and GEMINI_MODEL.`,
      502,
      { status: lastStatus, responseSnippet: lastErrorText.slice(0, 300) }
    );
  }

  const payload = await response.json();
  const rawText = payload?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) {
    throw new ResearchError(
      'GEMINI_EMPTY_RESPONSE',
      'Gemini returned an empty response while synthesizing the company brief.',
      502
    );
  }

  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new ResearchError(
      'GEMINI_PARSE_ERROR',
      'Gemini returned malformed JSON that could not be parsed into a research brief.',
      502
    );
  }

  // Normalize and enforce hypothesis labels & source attachment
  const validSourceIds = new Set(sources.map((s) => s.id));
  const fallbackSourceId = sources[0]?.id ? [sources[0].id] : [];

  const observations = Array.isArray(parsed.observations)
    ? parsed.observations.map((obs, idx) => ({
        id: obs.id || `obs-${idx + 1}`,
        observation: obs.observation || '',
        category: obs.category || 'General Observation',
        sourceIds: Array.isArray(obs.sourceIds)
          ? obs.sourceIds.filter((id) => validSourceIds.has(id))
          : fallbackSourceId
      }))
    : [];

  const opportunityHypotheses = Array.isArray(parsed.opportunityHypotheses)
    ? parsed.opportunityHypotheses.map((hyp, idx) => ({
        id: hyp.id || `hyp-${idx + 1}`,
        label: 'Hypothesis',
        title: hyp.title || `Opportunity Hypothesis ${idx + 1}`,
        hypothesisStatement: hyp.hypothesisStatement || '',
        evidenceBasis: hyp.evidenceBasis || 'Derived from public observations.',
        whatToVerify: hyp.whatToVerify || 'Verify directly with the company during discovery.',
        sourceIds: Array.isArray(hyp.sourceIds)
          ? hyp.sourceIds.filter((id) => validSourceIds.has(id))
          : fallbackSourceId
      }))
    : [];

  const missingInfo = Array.isArray(parsed.missingOrUncertainInfo)
    ? [...parsed.missingOrUncertainInfo]
    : [];
  for (const note of fetchNotes) {
    missingInfo.push(note);
  }

  return {
    companyName: parsed.companyName || validatedInput.companyNameHint,
    websiteUrl: parsed.websiteUrl || validatedInput.normalizedUrl || sources[0]?.url || null,
    industry: parsed.industry || 'Not specified in public sources',
    apparentBusiness: {
      summary:
        parsed.apparentBusiness?.summary ||
        'Insufficient public information to summarize business operations with certainty.',
      targetCustomers:
        parsed.apparentBusiness?.targetCustomers || 'Not explicitly confirmed in collected sources.',
      coreOfferings: Array.isArray(parsed.apparentBusiness?.coreOfferings)
        ? parsed.apparentBusiness.coreOfferings
        : [],
      confidenceNote:
        parsed.apparentBusiness?.confidenceNote || 'Based on publicly indexed web pages.'
    },
    observations,
    opportunityHypotheses,
    missingOrUncertainInfo: missingInfo.length
      ? missingInfo
      : ['Internal tech stack, budgets, and active internal projects are not visible from public web sources.'],
    sources
  };
}

/**
 * Collects the raw company research brief (Demo or Live) without running downstream
 * scoring or drafting nodes. Used by the `research` node in the Stage 7 LangGraph StateGraph.
 */
export async function collectCompanyBrief(validatedInput, options = {}) {
  const env = options.env || process.env;
  const fetchImpl = options.fetchImpl || fetch;

  if (validatedInput.mode === 'demo') {
    return getDemoResearchBrief(validatedInput);
  }

  // Mode is 'live': verify credentials first
  const credStatus = getCredentialStatus(env);
  if (!credStatus.liveReady) {
    throw new ResearchError(
      'CREDENTIALS_MISSING',
      `Live research requires ${credStatus.missingKeys.join(' and ')} to be configured in your .env file. No external research was performed. Add your API keys or switch to Demo Mode to explore the sample research flow.`,
      400,
      {
        missingKeys: credStatus.missingKeys,
        canUseDemoMode: true
      }
    );
  }

  const sources = [];
  const fetchNotes = [];

  // 1. If user entered a direct website URL, try fetching a homepage snapshot
  if (validatedInput.inputType === 'website_url' && validatedInput.normalizedUrl) {
    const directResult = await fetchWebsiteSnapshot(validatedInput.normalizedUrl, fetchImpl);
    if (directResult.ok && directResult.source) {
      sources.push(directResult.source);
    } else if (directResult.reason) {
      fetchNotes.push(directResult.reason);
    }
  }

  // 2. Search Tavily for public web sources
  const tavilySources = await searchTavily(validatedInput, env.TAVILY_API_KEY, fetchImpl);
  for (const src of tavilySources) {
    if (!sources.some((existing) => existing.url === src.url)) {
      sources.push(src);
    }
  }

  if (sources.length === 0) {
    throw new ResearchError(
      'NO_SOURCES_FOUND',
      `No public web sources or reachable pages were found for "${validatedInput.rawInput}". Check the spelling or URL and try again.`,
      404,
      { fetchNotes }
    );
  }

  // 3. Synthesize findings with Gemini
  const brief = await synthesizeWithGemini({
    validatedInput,
    sources,
    fetchNotes,
    apiKey: env.GEMINI_API_KEY,
    model: credStatus.geminiModel,
    fetchImpl
  });

  return {
    mode: 'live',
    isDemoData: false,
    demoNotice: null,
    queriedInput: validatedInput.rawInput,
    serviceFocus: validatedInput.serviceFocus,
    generatedAt: new Date().toISOString(),
    brief
  };
}

/**
 * Main entry point to research a single company via the Stage 7 LangGraph.js StateGraph
 * (`research` -> `evidence_check` -> `scoring` -> conditional `draft_generation` -> pause at `human_review`).
 */
export async function researchOneCompany(validatedInput, options = {}) {
  return await runCompanyResearchWorkflow(validatedInput, options);
}
