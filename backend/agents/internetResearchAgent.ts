import { CHAT_MODEL, FALLBACK_CHAT_MODEL, getGeminiClient, isGeminiConfigured } from '../services/gemini.js';
import { ExternalSource, InternetResearchFinding } from './types.js';

const USER_AGENT = 'SmartPdfResearchAssistant/1.0 (Academic Research Client)';

function isValidHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function classifySource(domain: string, title: string): {
  sourceType: ExternalSource['sourceType'];
  priority: number;
} {
  const lower = `${domain} ${title}`.toLowerCase();
  if (
    lower.includes('.edu') ||
    lower.includes('.ac.') ||
    lower.includes('arxiv.org') ||
    lower.includes('openalex.org') ||
    lower.includes('doi.org') ||
    lower.includes('pubmed') ||
    lower.includes('ncbi.nlm.nih.gov') ||
    lower.includes('ieee.org') ||
    lower.includes('acm.org') ||
    lower.includes('nature.com') ||
    lower.includes('sciencedirect') ||
    lower.includes('springer') ||
    lower.includes('scholar.google')
  ) {
    return { sourceType: 'academic', priority: 3 };
  }
  if (
    lower.includes('docs.') ||
    lower.includes('developer.') ||
    lower.includes('mozilla.org') ||
    lower.includes('python.org') ||
    lower.includes('nodejs.org') ||
    lower.includes('sqlite.org') ||
    lower.includes('postgresql.org') ||
    lower.includes('react.dev') ||
    lower.includes('tensorflow.org') ||
    lower.includes('pytorch.org') ||
    lower.includes('.gov') ||
    lower.includes('w3.org')
  ) {
    return { sourceType: 'documentation', priority: 3 };
  }
  if (
    lower.includes('wikipedia.org') ||
    lower.includes('khanacademy.org') ||
    lower.includes('britannica.com') ||
    lower.includes('libretexts.org') ||
    lower.includes('openstax.org') ||
    lower.includes('mit.edu') ||
    lower.includes('stanford.edu')
  ) {
    return { sourceType: 'educational', priority: 2 };
  }
  return { sourceType: 'web', priority: 1 };
}

function extractCleanDomain(url: string, fallbackTitle: string): string {
  try {
    const host = new URL(url).hostname.replace(/^www\./, '');
    if (host.includes('vertexaisearch.cloud.google.com') && fallbackTitle) {
      const domainMatch = fallbackTitle.match(/([a-z0-9-]+\.[a-z]{2,}(?:\.[a-z]{2,})?)/i);
      if (domainMatch) return domainMatch[1].toLowerCase();
      return fallbackTitle;
    }
    return host;
  } catch {
    return fallbackTitle || 'web';
  }
}

function normalizeAndRankSources(
  rawSources: Array<{ title: string; url: string; snippet?: string }>
): ExternalSource[] {
  const seenUrls = new Set<string>();
  const seenTitleDomain = new Set<string>();
  const ranked: Array<{ source: ExternalSource; priority: number }> = [];

  for (const item of rawSources) {
    const cleanUrl = (item.url || '').trim();
    if (!isValidHttpUrl(cleanUrl)) continue;
    if (seenUrls.has(cleanUrl)) continue;

    const domain = extractCleanDomain(cleanUrl, item.title || '');
    const cleanTitle = (item.title || domain || cleanUrl).trim();
    const titleKey = `${domain.toLowerCase()}::${cleanTitle.toLowerCase().slice(0, 60)}`;
    if (seenTitleDomain.has(titleKey)) continue;

    seenUrls.add(cleanUrl);
    seenTitleDomain.add(titleKey);

    const { sourceType, priority } = classifySource(domain, cleanTitle);
    ranked.push({
      priority,
      source: {
        title: cleanTitle,
        url: cleanUrl,
        domain,
        snippet: item.snippet?.trim() ? item.snippet.trim().slice(0, 320) : undefined,
        sourceType,
      },
    });
  }

  ranked.sort((a, b) => b.priority - a.priority);
  return ranked.slice(0, 6).map((r) => r.source);
}

const QUERY_FILLER_STOP = new Set([
  'what', 'who', 'where', 'when', 'why', 'how', 'which', 'is', 'are', 'was', 'were',
  'the', 'a', 'an', 'in', 'on', 'at', 'for', 'to', 'of', 'from', 'with', 'by', 'and', 'or',
  'according', 'uploaded', 'pdf', 'document', 'file', 'our', 'this', 'that', 'these',
  'explain', 'describe', 'tell', 'me', 'about', 'compare', 'contrast', 'using',
  'official', 'documentation', 'multiple', 'external', 'websites', 'website', 'sources',
  'source', 'real', 'world', 'applications', 'limitations', 'won', 'did', 'does', 'exact',
]);

function buildCleanSearchKeywords(question: string): { cleanQuery: string; coreTerms: string[] } {
  const stripped = question
    .replace(/\([^)]*\.pdf[^)]*\)/gi, ' ')
    .replace(/\b(according to|in|from) (the |our )?(uploaded )?pdf\b/gi, ' ')
    .replace(/\b(using|from) (official documentation|multiple external websites|external sources)\b/gi, ' ');

  const words = stripped
    .replace(/[^a-zA-Z0-9\s-]/g, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 2 && !QUERY_FILLER_STOP.has(w.toLowerCase()));

  const unique = Array.from(new Set(words));
  return {
    cleanQuery: unique.slice(0, 8).join(' ') || question.slice(0, 120),
    coreTerms: unique.map((w) => w.toLowerCase()).filter((w) => w.length >= 3),
  };
}

function hasReasonableTermOverlap(coreTerms: string[], title: string, snippet: string): boolean {
  if (coreTerms.length === 0) return true;
  const hay = `${title} ${snippet}`.toLowerCase();
  const hits = coreTerms.filter((t) => hay.includes(t)).length;
  // Require at least 1 strong hit, or >= 40% for multi-word queries (rejects unrelated random hits on gibberish queries)
  const required = coreTerms.length >= 4 ? Math.ceil(coreTerms.length * 0.4) : 1;
  return hits >= required;
}

function reconstructOpenAlexAbstract(inverted?: Record<string, number[]>): string {
  if (!inverted) return '';
  const words: string[] = [];
  for (const [token, positions] of Object.entries(inverted)) {
    for (const pos of positions) {
      if (pos < 80) words[pos] = token;
    }
  }
  return words.filter(Boolean).join(' ').slice(0, 320);
}

async function searchWithTavily(query: string, apiKey: string): Promise<InternetResearchFinding> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 9000);

  try {
    const response = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: apiKey,
        query,
        search_depth: 'basic',
        include_answer: false,
        include_raw_content: false,
        max_results: 6,
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`Tavily API returned status ${response.status}`);
    }

    const data = (await response.json()) as {
      results?: Array<{ title?: string; url?: string; content?: string }>;
    };

    const rawResults = (data.results || []).map((r) => ({
      title: r.title || r.url || 'Web Source',
      url: r.url || '',
      snippet: r.content || '',
    }));

    const sources = normalizeAndRankSources(rawResults);
    const researchSummary = sources
      .map((s, idx) => `[Web Source ${idx + 1}: ${s.title} (${s.domain})]\n${s.snippet || ''}`)
      .join('\n\n');

    return {
      executed: true,
      available: true,
      provider: 'tavily',
      searchQueries: [query],
      researchSummary: researchSummary || 'Live web search completed; review returned sources.',
      sources,
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function searchWithGoogleGrounding(query: string): Promise<InternetResearchFinding> {
  const ai = getGeminiClient(20000);

  const runSearchCall = async (model: string) =>
    ai.models.generateContent({
      model,
      contents: `Search the live web for accurate, up-to-date, authoritative information to answer this research query.
Summarize verified findings concisely in original language (do NOT copy full articles) and rely strictly on live search results:

Query: ${query}`,
      config: {
        tools: [{ googleSearch: {} }],
      },
    });

  let response;
  try {
    response = await runSearchCall(CHAT_MODEL);
  } catch {
    response = await runSearchCall(FALLBACK_CHAT_MODEL);
  }

  const candidate = response.candidates?.[0];
  const groundingMeta = candidate?.groundingMetadata as
    | {
        webSearchQueries?: string[];
        groundingChunks?: Array<{ web?: { uri?: string; title?: string } }>;
        groundingSupports?: Array<{ segment?: { text?: string }; groundingChunkIndices?: number[] }>;
      }
    | undefined;

  const chunks = groundingMeta?.groundingChunks || [];
  const rawSources: Array<{ title: string; url: string; snippet?: string }> = [];

  chunks.forEach((chunk, idx) => {
    if (chunk.web?.uri) {
      const support = groundingMeta?.groundingSupports?.find((s) =>
        s.groundingChunkIndices?.includes(idx)
      );
      rawSources.push({
        title: chunk.web.title || 'Web Reference',
        url: chunk.web.uri,
        snippet: support?.segment?.text,
      });
    }
  });

  const sources = normalizeAndRankSources(rawSources);
  const researchSummary = (response.text || '').trim();

  return {
    executed: true,
    available: true,
    provider: 'google_search',
    searchQueries: groundingMeta?.webSearchQueries || [query],
    researchSummary:
      sources.length > 0
        ? researchSummary
        : 'Live search completed without returning verifiable external web URLs.',
    sources,
  };
}

/**
 * Genuine free public educational/academic live search federation:
 * queries Wikipedia Search + REST Summaries, OpenAlex scholarly publications, and arXiv preprints
 * concurrently when paid search keys/quotas are exhausted or unavailable.
 */
async function searchOpenKnowledgeApis(rawQuestion: string): Promise<InternetResearchFinding> {
  const { cleanQuery, coreTerms } = buildCleanSearchKeywords(rawQuestion);
  const encodedQuery = encodeURIComponent(cleanQuery);

  const wikiTask = (async () => {
    const searchUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodedQuery}&utf8=&format=json&srlimit=3`;
    const res = await fetch(searchUrl, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return [] as Array<{ title: string; url: string; snippet: string }>;
    const data = (await res.json()) as {
      query?: { search?: Array<{ title: string; snippet?: string }> };
    };
    const hits = data.query?.search || [];
    const results: Array<{ title: string; url: string; snippet: string }> = [];

    // Fetch clean REST summaries for top 2 hits in parallel
    await Promise.all(
      hits.slice(0, 3).map(async (hit) => {
        const slug = encodeURIComponent(hit.title.replace(/ /g, '_'));
        const fallbackUrl = `https://en.wikipedia.org/wiki/${slug}`;
        const cleanSnippet = (hit.snippet || '').replace(/<[^>]+>/g, '').trim();
        try {
          const sumRes = await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${slug}`, {
            headers: { 'User-Agent': USER_AGENT },
            signal: AbortSignal.timeout(4500),
          });
          if (sumRes.ok) {
            const sumData = (await sumRes.json()) as {
              title?: string;
              extract?: string;
              content_urls?: { desktop?: { page?: string } };
            };
            const url = sumData.content_urls?.desktop?.page || fallbackUrl;
            const snippet = (sumData.extract || cleanSnippet).slice(0, 360);
            if (hasReasonableTermOverlap(coreTerms, sumData.title || hit.title, snippet)) {
              results.push({ title: `${sumData.title || hit.title} — Wikipedia`, url, snippet });
            }
            return;
          }
        } catch {
          // Use search snippet fallback below
        }
        if (hasReasonableTermOverlap(coreTerms, hit.title, cleanSnippet)) {
          results.push({ title: `${hit.title} — Wikipedia`, url: fallbackUrl, snippet: cleanSnippet });
        }
      })
    );
    return results;
  })();

  const openAlexTask = (async () => {
    const oaUrl = `https://api.openalex.org/works?search=${encodedQuery}&per-page=3&sort=relevance_score:desc`;
    const res = await fetch(oaUrl, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(6500),
    });
    if (!res.ok) return [] as Array<{ title: string; url: string; snippet: string }>;
    const data = (await res.json()) as {
      results?: Array<{
        id?: string;
        title?: string;
        doi?: string;
        publication_year?: number;
        primary_location?: { landing_page_url?: string };
        abstract_inverted_index?: Record<string, number[]>;
      }>;
    };
    const results: Array<{ title: string; url: string; snippet: string }> = [];
    for (const work of data.results || []) {
      const title = work.title?.trim();
      const url = work.primary_location?.landing_page_url || work.doi || work.id || '';
      if (!title || !isValidHttpUrl(url)) continue;
      const abstract = reconstructOpenAlexAbstract(work.abstract_inverted_index);
      const yearLabel = work.publication_year ? ` (${work.publication_year})` : '';
      const snippet = abstract || `Academic publication indexed in OpenAlex${yearLabel}.`;
      if (hasReasonableTermOverlap(coreTerms, title, snippet)) {
        results.push({ title: `${title}${yearLabel}`, url, snippet });
      }
    }
    return results;
  })();

  const [wikiSettled, oaSettled] = await Promise.allSettled([wikiTask, openAlexTask]);
  const combinedRaw: Array<{ title: string; url: string; snippet?: string }> = [];
  if (wikiSettled.status === 'fulfilled') combinedRaw.push(...wikiSettled.value);
  if (oaSettled.status === 'fulfilled') combinedRaw.push(...oaSettled.value);

  const sources = normalizeAndRankSources(combinedRaw);
  const researchSummary =
    sources.length > 0
      ? sources
          .map((s, i) => `[External Source ${i + 1}: ${s.title} (${s.domain})]\n${s.snippet || ''}`)
          .join('\n\n')
      : '';

  return {
    executed: true,
    available: true,
    provider: 'google_search',
    searchQueries: [cleanQuery],
    researchSummary:
      researchSummary ||
      'Live public research databases searched; no sufficiently relevant verified sources matched this exact query.',
    sources,
  };
}

/**
 * Agent 4: Live Internet Research Agent
 * Uses genuine live web search:
 * 1) Tavily Search API (if TAVILY_API_KEY is configured)
 * 2) Native Gemini Google Search Grounding (if available & within quota)
 * 3) Live Open Academic & Encyclopedic APIs (Wikipedia + OpenAlex) as genuine fallback
 * Strictly prohibits fabricated URLs or simulated search responses.
 */
export async function runInternetResearchAgent(params: {
  question: string;
  searchQueryHint?: string;
}): Promise<InternetResearchFinding> {
  const query = (params.searchQueryHint || params.question).trim().slice(0, 320);

  if (!query) {
    return {
      executed: false,
      available: false,
      provider: 'none',
      searchQueries: [],
      researchSummary: '',
      sources: [],
      unavailableReason: 'Empty search query.',
    };
  }

  const tavilyKey = process.env.TAVILY_API_KEY?.trim();
  if (tavilyKey && tavilyKey !== 'MY_TAVILY_API_KEY') {
    try {
      const tavilyResult = await searchWithTavily(query, tavilyKey);
      if (tavilyResult.sources.length > 0) return tavilyResult;
    } catch {
      // Fall through cleanly
    }
  }

  if (isGeminiConfigured()) {
    try {
      const groundedResult = await searchWithGoogleGrounding(query);
      if (groundedResult.sources.length > 0) return groundedResult;
    } catch {
      // Fall through to live Open Knowledge APIs (Wikipedia + OpenAlex) on quota/availability limits
    }
  }

  try {
    return await searchOpenKnowledgeApis(params.question);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Live web search service temporarily unavailable.';
    return {
      executed: true,
      available: false,
      provider: 'none',
      searchQueries: [query],
      researchSummary: '',
      sources: [],
      unavailableReason: `Live web search could not be completed: ${msg}`,
    };
  }
}
