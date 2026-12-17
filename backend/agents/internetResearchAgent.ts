import { FALLBACK_CHAT_MODEL, getGeminiClient, isGeminiConfigured } from '../services/gemini.js';
import { ExternalSource, InternetResearchFinding } from './types.js';

const USER_AGENT = 'SmartPdfResearchAssistant/1.0 (Academic Research Client)';

const BLOCKED_REDIRECT_HOSTS = [
  'news.google.com',
  'vertexaisearch.cloud.google.com',
  'feedproxy.google.com',
  'ampproject.org',
  't.co',
  'bit.ly',
  'tinyurl.com',
  'ow.ly',
  'lnkd.in',
];

const AGGREGATOR_REHOST_DOMAINS = ['msn.com', 'yahoo.com', 'aol.com', 'newsbreak.com', 'flipboard.com'];

const KNOWN_PUBLISHERS: Record<string, string> = {
  'apnews.com': 'Associated Press',
  'reuters.com': 'Reuters',
  'bbc.com': 'BBC News',
  'bbc.co.uk': 'BBC News',
  'economist.com': 'The Economist',
  'nytimes.com': 'The New York Times',
  'washingtonpost.com': 'The Washington Post',
  'theguardian.com': 'The Guardian',
  'bloomberg.com': 'Bloomberg',
  'ft.com': 'Financial Times',
  'wsj.com': 'The Wall Street Journal',
  'cnbc.com': 'CNBC',
  'npr.org': 'NPR',
  'pbs.org': 'PBS News',
  'theatlantic.com': 'The Atlantic',
  'technologyreview.com': 'MIT Technology Review',
  'techcrunch.com': 'TechCrunch',
  'arstechnica.com': 'Ars Technica',
  'theverge.com': 'The Verge',
  'wired.com': 'WIRED',
  'scientificamerican.com': 'Scientific American',
  'newscientist.com': 'New Scientist',
  'spectrum.ieee.org': 'IEEE Spectrum',
  'time.com': 'TIME',
  'forbes.com': 'Forbes',
  'axios.com': 'Axios',
  'semafor.com': 'Semafor',
  'nbcnews.com': 'NBC News',
  'cbsnews.com': 'CBS News',
  'abcnews.go.com': 'ABC News',
  'cnn.com': 'CNN',
  'usatoday.com': 'USA TODAY',
  'nature.com': 'Nature',
  'science.org': 'Science (AAAS)',
  'thelancet.com': 'The Lancet',
  'nejm.org': 'New England Journal of Medicine',
  'cell.com': 'Cell',
  'pnas.org': 'PNAS',
  'arxiv.org': 'arXiv (Preprint)',
  'ieee.org': 'IEEE',
  'acm.org': 'ACM',
  'springer.com': 'Springer',
  'link.springer.com': 'Springer',
  'sciencedirect.com': 'ScienceDirect',
  'pubmed.ncbi.nlm.nih.gov': 'PubMed (NIH)',
  'ncbi.nlm.nih.gov': 'NIH / NCBI',
  'nasa.gov': 'NASA',
  'science.nasa.gov': 'NASA Science',
  'whitehouse.gov': 'The White House',
  'congress.gov': 'U.S. Congress',
  'who.int': 'World Health Organization',
  'cdc.gov': 'CDC',
  'fda.gov': 'U.S. FDA',
  'noaa.gov': 'NOAA',
  'nist.gov': 'NIST',
  'openai.com': 'OpenAI',
  'anthropic.com': 'Anthropic',
  'deepmind.google': 'Google DeepMind',
  'blog.google': 'Google',
  'ai.meta.com': 'Meta AI',
  'microsoft.com': 'Microsoft',
  'blogs.microsoft.com': 'Microsoft',
  'en.wikipedia.org': 'Wikipedia',
  'wikipedia.org': 'Wikipedia',
  'britannica.com': 'Encyclopaedia Britannica',
};

const TRUSTED_NEWS_DOMAINS = [
  'apnews.com',
  'reuters.com',
  'bbc.com',
  'bbc.co.uk',
  'economist.com',
  'nytimes.com',
  'washingtonpost.com',
  'theguardian.com',
  'bloomberg.com',
  'ft.com',
  'wsj.com',
  'cnbc.com',
  'npr.org',
  'pbs.org',
  'csmonitor.com',
  'theatlantic.com',
  'technologyreview.com',
  'techcrunch.com',
  'arstechnica.com',
  'theverge.com',
  'wired.com',
  'scientificamerican.com',
  'newscientist.com',
  'spectrum.ieee.org',
  'time.com',
  'forbes.com',
  'axios.com',
  'semafor.com',
  'themarkup.org',
  'nbcnews.com',
  'cbsnews.com',
  'abcnews.go.com',
  'cnn.com',
  'usatoday.com',
  'space.com',
  'spacenews.com',
  'phys.org',
  'sciencedaily.com',
  'statnews.com',
  'orlandosentinel.com',
  'latimes.com',
  'chicagotribune.com',
  'bostonglobe.com',
  'politico.com',
  'thehill.com',
  'france24.com',
  'dw.com',
  'aljazeera.com',
  'abc.net.au',
  'cbc.ca',
];

const LOW_TRUST_SPAM_PATTERNS =
  /\b(prnewswire|globenewswire|businesswire|einpresswire|accesswire|newswire|kyodonewsprwire|techbehemoths|openpr|issuewire|24-7pressrelease|sponsored|press\s+release|motley\s+fool|fool\.com|zacks\.com|benzinga\.com|insidermonkey|tipranks|247wallst|investorplace|seekingalpha|stock\s+to\s+buy|buy\s+and\s+hold\s+only\s+1|investor\s+conferences)\b/i;

const PRESS_RELEASE_URL_REGEX = /\/(press-release|press-releases|pressrelease|pr-news|sponsored)\b/i;

export function isValidHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function isBlockedRedirectUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (BLOCKED_REDIRECT_HOSTS.some((blocked) => host === blocked || host.endsWith(`.${blocked}`))) {
      return true;
    }
    if (host.endsWith('google.com') && (parsed.pathname === '/url' || parsed.pathname.startsWith('/amp/'))) {
      return true;
    }
    if (host.endsWith('bing.com') && parsed.pathname.toLowerCase().includes('/news/apiclick')) {
      return true;
    }
    return false;
  } catch {
    return true;
  }
}

function unwrapBingRedirectUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    if (host.endsWith('bing.com') && parsed.pathname.toLowerCase().includes('/news/apiclick')) {
      const target = parsed.searchParams.get('url');
      if (target && isValidHttpUrl(target) && !isBlockedRedirectUrl(target)) {
        return target.trim();
      }
      return null;
    }
    return isValidHttpUrl(rawUrl) && !isBlockedRedirectUrl(rawUrl) ? rawUrl.trim() : null;
  } catch {
    return null;
  }
}

async function resolveDirectUrl(rawUrl: string): Promise<string | null> {
  const trimmed = (rawUrl || '').trim();
  if (!isValidHttpUrl(trimmed)) return null;

  const unwrapped = unwrapBingRedirectUrl(trimmed);
  if (unwrapped && !isBlockedRedirectUrl(unwrapped)) {
    return unwrapped;
  }

  try {
    const host = new URL(trimmed).hostname.toLowerCase();
    // Never use Google News redirect URLs as final citations
    if (host === 'news.google.com' || host.endsWith('.news.google.com')) {
      return null;
    }
    // Resolve Gemini Grounding redirect wrappers to the actual direct publisher URL
    if (host.includes('vertexaisearch.cloud.google.com')) {
      for (const method of ['HEAD', 'GET'] as const) {
        try {
          const res = await fetch(trimmed, {
            method,
            redirect: 'follow',
            headers: { 'User-Agent': USER_AGENT },
            signal: AbortSignal.timeout(2500),
          });
          if (res.url && isValidHttpUrl(res.url) && !isBlockedRedirectUrl(res.url)) {
            return res.url;
          }
        } catch {
          // Try next method or drop
        }
      }
      return null;
    }
  } catch {
    return null;
  }

  return null;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec)))
    .replace(/\s+/g, ' ')
    .trim();
}

function formatPublishedDate(raw?: string | number | number[]): { label?: string; timestampMs?: number } {
  if (raw === undefined || raw === null || raw === '') return {};
  const maxValidMs = Date.now() + 31 * 24 * 60 * 60 * 1000;
  const maxValidYear = new Date().getUTCFullYear();

  if (Array.isArray(raw)) {
    const [year, month = 1, day = 1] = raw;
    if (typeof year === 'number' && year >= 1900 && year <= maxValidYear) {
      if (raw.length === 1) return { label: String(year), timestampMs: Date.UTC(year, 0, 1) };
      const d = new Date(Date.UTC(year, Math.max(0, month - 1), Math.max(1, day)));
      if (d.getTime() > maxValidMs) return {};
      const label = d.toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'short',
        day: raw.length >= 3 ? 'numeric' : undefined,
        timeZone: 'UTC',
      });
      return { label, timestampMs: d.getTime() };
    }
    return {};
  }
  if (typeof raw === 'number' && raw >= 1900 && raw <= maxValidYear) {
    return { label: String(raw), timestampMs: Date.UTC(raw, 0, 1) };
  }
  const str = String(raw).trim();
  if (!str) return {};
  if (/^\d{4}$/.test(str)) {
    const yr = Number(str);
    if (yr > maxValidYear) return {};
    return { label: str, timestampMs: Date.UTC(yr, 0, 1) };
  }
  const parsed = new Date(str);
  if (Number.isNaN(parsed.getTime()) || parsed.getTime() > maxValidMs) return {};
  const label = parsed.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
  return { label, timestampMs: parsed.getTime() };
}

function isWikipediaDomain(domain: string): boolean {
  const lower = domain.toLowerCase();
  return lower === 'wikipedia.org' || lower.endsWith('.wikipedia.org');
}

function isAggregatorDomain(domain: string): boolean {
  const lower = domain.toLowerCase();
  return AGGREGATOR_REHOST_DOMAINS.some((d) => lower === d || lower.endsWith(`.${d}`));
}

function inferPublisherName(domain: string, publisherHint?: string): string {
  const cleanDomain = domain.toLowerCase().replace(/^www\./, '');
  if (KNOWN_PUBLISHERS[cleanDomain]) return KNOWN_PUBLISHERS[cleanDomain];

  // Check parent domain match (e.g. news.mit.edu or science.nasa.gov)
  for (const [knownDom, name] of Object.entries(KNOWN_PUBLISHERS)) {
    if (cleanDomain.endsWith(`.${knownDom}`)) return name;
  }

  const cleanedHint = (publisherHint || '')
    .replace(/\s+on\s+MSN$/i, '')
    .replace(/\s+via\s+Yahoo.*$/i, '')
    .trim();

  if (
    cleanedHint &&
    cleanedHint.length >= 2 &&
    cleanedHint.length <= 70 &&
    !/^https?:\/\//i.test(cleanedHint) &&
    !/^(web|web reference|web source)$/i.test(cleanedHint)
  ) {
    return cleanedHint;
  }

  // Humanize domain stem cleanly (e.g., "orlandosentinel.com" -> "orlandosentinel.com")
  return cleanDomain || 'Web Publisher';
}

function classifySource(
  domain: string,
  title: string,
  url: string,
  publisherHint?: string
): {
  sourceType: ExternalSource['sourceType'];
  priority: number;
} {
  const lower = `${domain} ${title} ${publisherHint || ''}`.toLowerCase();
  if (LOW_TRUST_SPAM_PATTERNS.test(lower) || PRESS_RELEASE_URL_REGEX.test(url)) {
    return { sourceType: 'web', priority: 0 };
  }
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
    lower.includes('science.org') ||
    lower.includes('thelancet.com') ||
    lower.includes('nejm.org') ||
    lower.includes('pnas.org') ||
    lower.includes('cell.com') ||
    lower.includes('sciencedirect') ||
    lower.includes('springer') ||
    lower.includes('wiley.com') ||
    lower.includes('oup.com') ||
    lower.includes('cambridge.org') ||
    lower.includes('plos.org') ||
    lower.includes('frontiersin.org') ||
    lower.includes('mdpi.com') ||
    lower.includes('biorxiv.org') ||
    lower.includes('medrxiv.org')
  ) {
    return { sourceType: 'academic', priority: 5 };
  }
  if (
    lower.includes('.gov') ||
    lower.includes('who.int') ||
    lower.includes('un.org') ||
    lower.includes('esa.int') ||
    lower.includes('cern.ch') ||
    lower.includes('w3.org') ||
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
    lower.includes('openai.com') ||
    lower.includes('anthropic.com') ||
    lower.includes('deepmind.google') ||
    lower.includes('blog.google') ||
    lower.includes('ai.meta.com') ||
    lower.includes('microsoft.com')
  ) {
    return { sourceType: 'documentation', priority: 5 };
  }
  if (TRUSTED_NEWS_DOMAINS.some((d) => domain.toLowerCase() === d || domain.toLowerCase().endsWith(`.${d}`))) {
    return { sourceType: 'news', priority: 4.5 };
  }
  if (isWikipediaDomain(domain)) {
    // Strictly supplementary reference — never outranks primary articles, papers, or official sites
    return { sourceType: 'educational', priority: 1.5 };
  }
  if (
    lower.includes('britannica.com') ||
    lower.includes('khanacademy.org') ||
    lower.includes('libretexts.org') ||
    lower.includes('openstax.org')
  ) {
    return { sourceType: 'educational', priority: 3 };
  }
  if (isAggregatorDomain(domain)) {
    return { sourceType: 'news', priority: 1 };
  }
  return { sourceType: 'web', priority: 2.5 };
}

function extractCleanDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return 'web';
  }
}

interface RawWebSource {
  title: string;
  publisher?: string;
  url: string;
  snippet?: string;
  publishedDate?: string;
  timestampMs?: number;
}

function normalizeTitle(rawTitle: string, publisher: string): string {
  let clean = decodeHtmlEntities(rawTitle || publisher);
  if (publisher) {
    const escaped = publisher.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    clean = clean.replace(new RegExp(`\\s*[-–—|]\\s*${escaped}$`, 'i'), '').trim();
  }
  return clean || decodeHtmlEntities(rawTitle);
}

function computeCorroborationMetrics(sources: ExternalSource[]): {
  corroborationStatus: InternetResearchFinding['corroborationStatus'];
  nonWikipediaSourceCount: number;
  distinctPublisherCount: number;
} {
  if (sources.length === 0) {
    return { corroborationStatus: 'unavailable', nonWikipediaSourceCount: 0, distinctPublisherCount: 0 };
  }
  const nonWiki = sources.filter((s) => !isWikipediaDomain(s.domain));
  const distinctNonWikiPublishers = new Set(
    nonWiki.map((s) => (s.publisher || s.domain).toLowerCase().trim())
  );

  if (nonWiki.length === 0) {
    return {
      corroborationStatus: 'wikipedia_only',
      nonWikipediaSourceCount: 0,
      distinctPublisherCount: 0,
    };
  }
  if (nonWiki.length >= 2 && distinctNonWikiPublishers.size >= 2) {
    return {
      corroborationStatus: 'multi_source',
      nonWikipediaSourceCount: nonWiki.length,
      distinctPublisherCount: distinctNonWikiPublishers.size,
    };
  }
  return {
    corroborationStatus: 'single_source',
    nonWikipediaSourceCount: nonWiki.length,
    distinctPublisherCount: distinctNonWikiPublishers.size,
  };
}

function normalizeAndRankSources(rawSources: RawWebSource[], preferRecency: boolean): ExternalSource[] {
  const seenUrls = new Set<string>();
  const seenTitleDomain = new Set<string>();
  const ranked: Array<{ source: ExternalSource; score: number; isWiki: boolean; isAgg: boolean }> = [];
  const nowYear = new Date().getUTCFullYear();

  for (const item of rawSources) {
    const cleanUrl = (item.url || '').trim();
    if (!isValidHttpUrl(cleanUrl)) continue;
    // Strictly forbid Google News, Vertex redirect, and other wrapper URLs as final citations
    if (isBlockedRedirectUrl(cleanUrl)) continue;

    const normalizedUrlKey = cleanUrl.replace(/#.*$/, '').replace(/\/$/, '').toLowerCase();
    if (seenUrls.has(normalizedUrlKey)) continue;

    const domain = extractCleanDomain(cleanUrl);
    const publisher = inferPublisherName(domain, item.publisher);
    const cleanTitle = normalizeTitle(item.title || publisher || cleanUrl, publisher);
    const titleKey = `${domain}::${cleanTitle.toLowerCase().slice(0, 55)}`;
    if (seenTitleDomain.has(titleKey)) continue;

    const { sourceType, priority } = classifySource(domain, cleanTitle, cleanUrl, item.publisher);
    if (priority === 0) continue;

    seenUrls.add(normalizedUrlKey);
    seenTitleDomain.add(titleKey);

    let recencyBoost = 0;
    if (preferRecency && item.timestampMs) {
      const yr = new Date(item.timestampMs).getUTCFullYear();
      if (yr >= nowYear) recencyBoost = 2.0;
      else if (yr === nowYear - 1) recencyBoost = 1.0;
    }

    const isWiki = isWikipediaDomain(domain);
    const isAgg = isAggregatorDomain(domain);

    ranked.push({
      score: priority + recencyBoost,
      isWiki,
      isAgg,
      source: {
        title: cleanTitle,
        publisher,
        url: cleanUrl,
        domain,
        snippet: item.snippet?.trim() ? decodeHtmlEntities(item.snippet).slice(0, 520) : undefined,
        publishedDate: item.publishedDate,
        sourceType,
      },
    });
  }

  ranked.sort((a, b) => b.score - a.score);

  // Count high-quality direct primary sources (non-Wikipedia, non-aggregator)
  const directPrimaryCount = ranked.filter((r) => !r.isWiki && !r.isAgg).length;

  // Enforce publisher diversity (max 2 per domain, max 1 Wikipedia, skip MSN/Yahoo aggregators when >= 2 direct primary sources exist)
  const selected: ExternalSource[] = [];
  const domainCounts = new Map<string, number>();
  let wikiCount = 0;

  for (const entry of ranked) {
    if (selected.length >= 6) break;
    if (entry.isAgg && directPrimaryCount >= 2) continue;
    if (entry.isWiki) {
      // Allow at most 1 Wikipedia source as supplementary context, and prefer direct primary sources first
      if (wikiCount >= 1) continue;
      if (directPrimaryCount >= 4 && selected.length >= 5) continue;
      wikiCount++;
    }
    const domCount = domainCounts.get(entry.source.domain) || 0;
    if (domCount >= 2) continue;
    domainCounts.set(entry.source.domain, domCount + 1);
    selected.push(entry.source);
  }

  return selected;
}

const META_INSTRUCTION_SENTENCE_REGEX =
  /^\s*(?:use\s+internet|search\s+(?:the\s+)?(?:web|internet)|mention\s+real|explain\s+(?:them|it|in)|provide\s+(?:sources|links)|include\s+(?:clickable|sources|links|publication)|clearly\s+distinguish|summarize\s+findings|keep\s+it\s+short|do\s+not\s+invent|never\s+invent|cite\s+(?:sources|links)|verify\s+that|cross[- ]?check)\b/i;

const QUERY_FILLER_STOP = new Set([
  'what', 'who', 'where', 'when', 'why', 'how', 'which', 'is', 'are', 'was', 'were',
  'the', 'a', 'an', 'in', 'on', 'at', 'for', 'to', 'of', 'from', 'with', 'by', 'and', 'or',
  'according', 'uploaded', 'pdf', 'document', 'file', 'our', 'this', 'that', 'these', 'those',
  'explain', 'describe', 'tell', 'me', 'about', 'compare', 'contrast', 'using', 'use',
  'official', 'documentation', 'multiple', 'external', 'websites', 'website', 'sources',
  'source', 'real', 'world', 'applications', 'limitations', 'won', 'did', 'does', 'exact',
  'latest', 'recent', 'current', 'today', 'now', 'new', 'news', 'developments', 'updates',
  'advances', 'breakthroughs', 'information', 'internet', 'research', 'find', 'search',
  'online', 'web', 'live', 'mention', 'examples', 'example', 'simply', 'simple', 'language',
  'terms', 'provide', 'links', 'link', 'clickable', 'clearly', 'distinguish', 'verified',
  'facts', 'speculation', 'give', 'show', 'list', 'summarize', 'summary', 'please', 'can', 'you',
  'direct', 'reliable', 'claims', 'proven', 'officially',
]);

function isRecencyFocusedQuery(question: string): boolean {
  return /\b(latest|recent|current|today|now|news|2025|2026|2027|developments|updates|breaking|what'?s\s+new|this\s+year|this\s+month)\b/i.test(
    question
  );
}

export function buildCleanSearchKeywords(question: string): {
  cleanQuery: string;
  coreTerms: string[];
  explicitYear?: string;
} {
  const sentences = question
    .split(/(?:\r?\n|(?<=[.?!])\s+)/)
    .map((s) => s.trim())
    .filter(Boolean);

  const topicSentences = sentences.filter((s) => !META_INSTRUCTION_SENTENCE_REGEX.test(s));
  const primaryTopic = (topicSentences.length > 0 ? topicSentences.slice(0, 2).join(' ') : question)
    .replace(/\([^)]*\.pdf[^)]*\)/gi, ' ')
    .replace(/\b(according to|in|from) (the |our )?(uploaded )?pdf\b/gi, ' ')
    .replace(/\b(using|from|with) (official documentation|multiple external websites|external sources|internet research|web search)\b/gi, ' ');

  const yearMatch = primaryTopic.match(/\b(202[4-9]|203\d)\b/);
  const explicitYear = yearMatch ? yearMatch[1] : undefined;

  const words = primaryTopic
    .replace(/[^a-zA-Z0-9\s'-]/g, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/^['-]+|['-]+$/g, '').trim())
    .filter((w) => w.length >= 2 && !QUERY_FILLER_STOP.has(w.toLowerCase()));

  const unique: string[] = [];
  const seen = new Set<string>();
  for (const w of words) {
    const key = w.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(w);
    }
  }

  const queryTokens = unique.slice(0, 6);
  if (explicitYear && !queryTokens.includes(explicitYear)) {
    queryTokens.push(explicitYear);
  }

  const cleanQuery = queryTokens.join(' ') || primaryTopic.slice(0, 100).trim();
  const coreTerms = queryTokens
    .map((w) => w.toLowerCase())
    .filter((w) => w.length >= 2 && !/^\d{4}$/.test(w));

  return { cleanQuery, coreTerms, explicitYear };
}

function hasReasonableTermOverlap(coreTerms: string[], title: string, snippet: string): boolean {
  if (coreTerms.length === 0) return true;
  const hay = `${title} ${snippet}`.toLowerCase();
  const hits = coreTerms.filter((t) => hay.includes(t)).length;
  if (coreTerms.length === 1) return hits >= 1;
  if (coreTerms.length === 2) return hits >= 2;
  return hits >= Math.max(2, Math.ceil(coreTerms.length * 0.5));
}

function reconstructOpenAlexAbstract(inverted?: Record<string, number[]>): string {
  if (!inverted) return '';
  const words: string[] = [];
  for (const [token, positions] of Object.entries(inverted)) {
    for (const pos of positions) {
      if (pos < 90) words[pos] = token;
    }
  }
  return words.filter(Boolean).join(' ').slice(0, 380);
}

function formatResearchSummary(sources: ExternalSource[]): string {
  return sources
    .map(
      (s, i) =>
        `[Direct Source ${i + 1}: "${s.title}" | Publisher: ${s.publisher || s.domain} (${s.sourceType})${
          s.publishedDate ? ` | Published: ${s.publishedDate}` : ' | Published: Date not listed'
        }]\nDirect URL: ${s.url}\n${s.snippet || ''}`
    )
    .join('\n\n');
}

async function searchWithTavily(
  query: string,
  apiKey: string,
  preferRecency: boolean
): Promise<InternetResearchFinding> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);

  try {
    const response = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: apiKey,
        query,
        topic: preferRecency ? 'news' : 'general',
        search_depth: 'basic',
        include_answer: false,
        include_raw_content: false,
        max_results: 8,
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`Tavily API returned status ${response.status}`);
    }

    const data = (await response.json()) as {
      results?: Array<{ title?: string; url?: string; content?: string; published_date?: string }>;
    };

    const resolvedRaw = await Promise.all(
      (data.results || []).map(async (r): Promise<RawWebSource | null> => {
        const directUrl = await resolveDirectUrl(r.url || '');
        if (!directUrl) return null;
        const dateInfo = formatPublishedDate(r.published_date);
        return {
          title: r.title || directUrl,
          url: directUrl,
          snippet: r.content || '',
          publishedDate: dateInfo.label,
          timestampMs: dateInfo.timestampMs,
        };
      })
    );

    const sources = normalizeAndRankSources(
      resolvedRaw.filter((item): item is RawWebSource => item !== null),
      preferRecency
    );
    const metrics = computeCorroborationMetrics(sources);

    if (sources.length === 0) {
      return {
        executed: true,
        available: false,
        provider: 'tavily',
        searchQueries: [query],
        researchSummary: '',
        sources: [],
        ...metrics,
        unavailableReason: 'Tavily search returned no verifiable direct external sources.',
      };
    }

    return {
      executed: true,
      available: true,
      provider: 'tavily',
      searchQueries: [query],
      researchSummary: formatResearchSummary(sources),
      sources,
      ...metrics,
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function searchWithGoogleGrounding(
  query: string,
  preferRecency: boolean
): Promise<InternetResearchFinding> {
  const ai = getGeminiClient(18000);
  const candidateSources: Array<{ title: string; url: string; snippet?: string }> = [];
  let researchSummary = '';
  let searchQueries: string[] = [query];

  const interaction = await ai.interactions.create({
    model: FALLBACK_CHAT_MODEL,
    input: `Search the live web for accurate, up-to-date, authoritative primary sources (original articles, research papers, official websites) to answer this query. Include publication dates when available and rely strictly on live search results.\n\nQuery: ${query}`,
    tools: [{ type: 'google_search' }],
    store: false,
  });

  researchSummary = (interaction.output_text || '').trim();

  for (const step of interaction.steps ?? []) {
    if (step.type === 'model_output') {
      for (const block of step.content ?? []) {
        if (block.type === 'text') {
          for (const ann of block.annotations ?? []) {
            if (ann.type === 'url_citation' && ann.url) {
              candidateSources.push({
                title: ann.title || 'Web Reference',
                url: ann.url,
              });
            }
          }
        }
      }
    } else if (step.type === 'google_search_result') {
      const results = Array.isArray((step as { result?: unknown[] }).result)
        ? ((step as { result: Array<{ url?: string; title?: string; rendered_content?: string }> }).result)
        : [];
      for (const r of results) {
        if (r.url) {
          candidateSources.push({
            title: r.title || 'Web Reference',
            url: r.url,
            snippet: r.rendered_content,
          });
        }
      }
    } else if (step.type === 'google_search_call') {
      const qList = (step as { arguments?: { queries?: string[] } }).arguments?.queries;
      if (Array.isArray(qList) && qList.length > 0) searchQueries = qList;
    }
  }

  // Resolve any grounding redirect URLs to direct publisher URLs; drop unresolvable redirects
  const resolvedRaw = await Promise.all(
    candidateSources.slice(0, 10).map(async (c): Promise<RawWebSource | null> => {
      const directUrl = await resolveDirectUrl(c.url);
      if (!directUrl) return null;
      return {
        title: c.title,
        url: directUrl,
        snippet: c.snippet,
      };
    })
  );

  const sources = normalizeAndRankSources(
    resolvedRaw.filter((item): item is RawWebSource => item !== null),
    preferRecency
  );
  const metrics = computeCorroborationMetrics(sources);

  if (sources.length === 0) {
    return {
      executed: true,
      available: false,
      provider: 'google_search',
      searchQueries,
      researchSummary: '',
      sources: [],
      ...metrics,
      unavailableReason: 'Google Search Grounding returned no verifiable direct publisher URLs.',
    };
  }

  return {
    executed: true,
    available: true,
    provider: 'google_search',
    searchQueries,
    researchSummary: researchSummary || formatResearchSummary(sources),
    sources,
    ...metrics,
  };
}

/**
 * Genuine direct-URL live federated web, news, official, and academic search:
 * 1) Bing News RSS (mkt=en-US) — unwrapped to direct original article URLs with publisher & pubDate
 * 2) Hacker News Algolia (relevance + recency) — direct original articles, official blogs, science & news
 * 3) OpenAlex Academic API — direct peer-reviewed papers, journal/publisher names & exact dates
 * 4) Crossref Academic API — direct DOI/publisher links, journal names & exact dates
 * 5) Wikipedia Live API — strictly supplementary background (never sole source for important claims)
 *
 * Strictly forbids Google News redirect URLs, Vertex redirect URLs, fabricated URLs, or invented dates.
 */
async function searchLiveWebFederation(rawQuestion: string): Promise<InternetResearchFinding> {
  const preferRecency = isRecencyFocusedQuery(rawQuestion);
  const { cleanQuery, coreTerms, explicitYear } = buildCleanSearchKeywords(rawQuestion);
  const encodedQuery = encodeURIComponent(cleanQuery);

  let succeededProviders = 0;
  const providerErrors: string[] = [];

  // 1. Live Bing News RSS (English US) — unwrapped directly to original publisher URLs
  const bingNewsTask = (async (): Promise<RawWebSource[]> => {
    const rssUrl = `https://www.bing.com/news/search?q=${encodedQuery}&format=rss&mkt=en-US&setlang=en-US&cc=US`;
    const res = await fetch(rssUrl, {
      headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'en-US,en;q=0.9' },
      signal: AbortSignal.timeout(6500),
    });
    if (!res.ok) throw new Error(`Bing News RSS HTTP ${res.status}`);
    succeededProviders++;

    const xml = await res.text();
    const itemMatches = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 16);
    const results: RawWebSource[] = [];

    for (const m of itemMatches) {
      const block = m[1];
      const getTag = (tag: string) =>
        (block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i')) || [])[1] || '';

      const rawTitle = decodeHtmlEntities(getTag('title').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1'));
      const rawLink = decodeHtmlEntities(getTag('link').trim());
      const pubDateRaw = decodeHtmlEntities(getTag('pubDate').trim());
      const rawPublisher = decodeHtmlEntities(getTag('News:Source').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1'));
      const rawDesc = decodeHtmlEntities(
        getTag('description')
          .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
          .replace(/<[^>]+>/g, ' ')
      );

      const directUrl = unwrapBingRedirectUrl(rawLink);
      if (!rawTitle || !directUrl) continue;
      if (!hasReasonableTermOverlap(coreTerms, rawTitle, `${rawDesc} ${rawPublisher}`)) continue;

      const dateInfo = formatPublishedDate(pubDateRaw);
      results.push({
        title: rawTitle,
        publisher: rawPublisher || undefined,
        url: directUrl,
        publishedDate: dateInfo.label,
        timestampMs: dateInfo.timestampMs,
        snippet: rawDesc || `${rawTitle}${rawPublisher ? ` (${rawPublisher})` : ''}.`,
      });
    }
    return results;
  })();

  // 2. Live Hacker News Algolia Search (both relevance & recent direct articles from major publishers, labs, .gov/.edu)
  const hnTask = (async (): Promise<RawWebSource[]> => {
    const endpoints = [
      `https://hn.algolia.com/api/v1/search?query=${encodedQuery}&tags=story&numericFilters=points>20&hitsPerPage=10`,
      `https://hn.algolia.com/api/v1/search_by_date?query=${encodedQuery}&tags=story&numericFilters=points>10&hitsPerPage=8`,
    ];

    const settledHn = await Promise.allSettled(
      endpoints.map(async (url) => {
        const res = await fetch(url, {
          headers: { 'User-Agent': USER_AGENT },
          signal: AbortSignal.timeout(6000),
        });
        if (!res.ok) throw new Error(`Algolia HN HTTP ${res.status}`);
        succeededProviders++;
        return (await res.json()) as {
          hits?: Array<{ title?: string; url?: string; created_at?: string; points?: number }>;
        };
      })
    );

    const results: RawWebSource[] = [];
    for (const s of settledHn) {
      if (s.status !== 'fulfilled') continue;
      for (const hit of s.value.hits || []) {
        if (!hit.title || !hit.url || !isValidHttpUrl(hit.url) || isBlockedRedirectUrl(hit.url)) continue;
        const domain = extractCleanDomain(hit.url);
        const { priority } = classifySource(domain, hit.title, hit.url);
        // Keep only trustworthy primary publishers, official sites, and academic sources
        if (priority < 4) continue;
        if (!hasReasonableTermOverlap(coreTerms, hit.title, domain)) continue;

        const dateInfo = formatPublishedDate(hit.created_at);
        const publisher = inferPublisherName(domain);
        results.push({
          title: hit.title,
          publisher,
          url: hit.url,
          publishedDate: dateInfo.label,
          timestampMs: dateInfo.timestampMs,
          snippet: `Original article from ${publisher}${dateInfo.label ? ` (published ${dateInfo.label})` : ''}: ${hit.title}.`,
        });
      }
    }
    return results;
  })();

  // 3. Live OpenAlex Academic Search (direct peer-reviewed research paper URLs, journal names & exact publication dates)
  const openAlexTask = (async (): Promise<RawWebSource[]> => {
    const sortParam = preferRecency ? 'publication_date:desc' : 'relevance_score:desc';
    const filterParam = explicitYear ? `&filter=publication_year:${explicitYear}` : '';
    const oaUrl = `https://api.openalex.org/works?search=${encodedQuery}&per-page=5&sort=${sortParam}${filterParam}`;
    const res = await fetch(oaUrl, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(6500),
    });
    if (!res.ok) throw new Error(`OpenAlex HTTP ${res.status}`);
    succeededProviders++;

    const data = (await res.json()) as {
      results?: Array<{
        id?: string;
        title?: string;
        doi?: string;
        publication_date?: string;
        publication_year?: number;
        primary_location?: {
          landing_page_url?: string;
          source?: { display_name?: string; host_organization_name?: string };
        };
        abstract_inverted_index?: Record<string, number[]>;
      }>;
    };

    const results: RawWebSource[] = [];
    for (const work of data.results || []) {
      const title = work.title?.trim();
      const url = work.primary_location?.landing_page_url || work.doi || '';
      if (!title || !isValidHttpUrl(url) || isBlockedRedirectUrl(url)) continue;
      const abstract = reconstructOpenAlexAbstract(work.abstract_inverted_index);
      const dateInfo = formatPublishedDate(work.publication_date || work.publication_year);
      const journalName =
        work.primary_location?.source?.display_name ||
        work.primary_location?.source?.host_organization_name ||
        undefined;
      const snippet =
        abstract ||
        `Research paper${journalName ? ` published in ${journalName}` : ''}${
          dateInfo.label ? ` (${dateInfo.label})` : ''
        }.`;

      if (hasReasonableTermOverlap(coreTerms, title, snippet)) {
        results.push({
          title,
          publisher: journalName,
          url,
          publishedDate: dateInfo.label,
          timestampMs: dateInfo.timestampMs,
          snippet,
        });
      }
    }
    return results;
  })();

  // 4. Live Crossref Academic Search (direct DOI/journal links & exact publication dates, excluding bogus future-dated records)
  const crossrefTask = (async (): Promise<RawWebSource[]> => {
    const todayIso = new Date().toISOString().slice(0, 10);
    const crUrl = `https://api.crossref.org/works?query=${encodedQuery}&rows=4&filter=until-pub-date:${todayIso}&sort=${
      preferRecency ? 'published' : 'relevance'
    }&order=desc`;
    const res = await fetch(crUrl, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(6500),
    });
    if (!res.ok) throw new Error(`Crossref HTTP ${res.status}`);
    succeededProviders++;

    const data = (await res.json()) as {
      message?: {
        items?: Array<{
          title?: string[];
          URL?: string;
          DOI?: string;
          publisher?: string;
          'container-title'?: string[];
          published?: { 'date-parts'?: number[][] };
          'published-online'?: { 'date-parts'?: number[][] };
          'published-print'?: { 'date-parts'?: number[][] };
        }>;
      };
    };

    const results: RawWebSource[] = [];
    for (const item of data.message?.items || []) {
      const title = item.title?.[0]?.trim();
      const url = item.URL || (item.DOI ? `https://doi.org/${item.DOI}` : '');
      if (!title || !isValidHttpUrl(url) || isBlockedRedirectUrl(url)) continue;

      const dateParts =
        item.published?.['date-parts']?.[0] ||
        item['published-online']?.['date-parts']?.[0] ||
        item['published-print']?.['date-parts']?.[0];
      const dateInfo = formatPublishedDate(dateParts);
      const journal = item['container-title']?.[0] || item.publisher || 'Academic Journal';
      const snippet = `Peer-reviewed / indexed publication in ${journal}${
        dateInfo.label ? ` (${dateInfo.label})` : ''
      }.`;

      if (hasReasonableTermOverlap(coreTerms, title, `${journal} ${snippet}`)) {
        results.push({
          title,
          publisher: journal,
          url,
          publishedDate: dateInfo.label,
          timestampMs: dateInfo.timestampMs,
          snippet,
        });
      }
    }
    return results;
  })();

  // 5. Live Wikipedia Search (strictly supplementary reference — never sole source for important claims)
  const wikiTask = (async (): Promise<RawWebSource[]> => {
    const searchUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodedQuery}&utf8=&format=json&srlimit=2`;
    const res = await fetch(searchUrl, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(5500),
    });
    if (!res.ok) throw new Error(`Wikipedia HTTP ${res.status}`);
    succeededProviders++;

    const data = (await res.json()) as {
      query?: { search?: Array<{ title: string; snippet?: string; timestamp?: string }> };
    };
    const hits = data.query?.search || [];
    const results: RawWebSource[] = [];

    for (const hit of hits.slice(0, 1)) {
      const slug = encodeURIComponent(hit.title.replace(/ /g, '_'));
      const pageUrl = `https://en.wikipedia.org/wiki/${slug}`;
      const fallbackSnippet = decodeHtmlEntities((hit.snippet || '').replace(/<[^>]+>/g, ''));
      const dateInfo = formatPublishedDate(hit.timestamp);

      let extract = fallbackSnippet;
      try {
        const extUrl = `https://en.wikipedia.org/w/api.php?action=query&titles=${slug}&prop=extracts&explaintext=true&exchars=1400&format=json`;
        const extRes = await fetch(extUrl, {
          headers: { 'User-Agent': USER_AGENT },
          signal: AbortSignal.timeout(4500),
        });
        if (extRes.ok) {
          const extJson = (await extRes.json()) as {
            query?: { pages?: Record<string, { title?: string; extract?: string }> };
          };
          const pageObj = Object.values(extJson.query?.pages || {})[0];
          extract = (pageObj?.extract || fallbackSnippet).replace(/\s+/g, ' ').trim();
        }
      } catch {
        // Use search snippet
      }

      if (extract && hasReasonableTermOverlap(coreTerms, hit.title, extract)) {
        results.push({
          title: hit.title,
          publisher: 'Wikipedia (Supplementary Reference)',
          url: pageUrl,
          publishedDate: dateInfo.label ? `Updated ${dateInfo.label}` : undefined,
          timestampMs: dateInfo.timestampMs,
          snippet: extract.slice(0, 500),
        });
      }
    }
    return results;
  })();

  const settled = await Promise.allSettled([bingNewsTask, hnTask, openAlexTask, crossrefTask, wikiTask]);
  const combinedRaw: RawWebSource[] = [];
  for (const s of settled) {
    if (s.status === 'fulfilled') {
      combinedRaw.push(...s.value);
    } else {
      providerErrors.push(s.reason instanceof Error ? s.reason.message : String(s.reason));
    }
  }

  if (succeededProviders === 0) {
    return {
      executed: true,
      available: false,
      provider: 'none',
      searchQueries: [cleanQuery],
      researchSummary: '',
      sources: [],
      corroborationStatus: 'unavailable',
      nonWikipediaSourceCount: 0,
      distinctPublisherCount: 0,
      unavailableReason: `Internet search could not connect to live web sources (${providerErrors[0] || 'network unreachable'}).`,
    };
  }

  const sources = normalizeAndRankSources(combinedRaw, preferRecency);
  const metrics = computeCorroborationMetrics(sources);

  if (sources.length === 0) {
    return {
      executed: true,
      available: false,
      provider: 'none',
      searchQueries: [cleanQuery],
      researchSummary: '',
      sources: [],
      ...metrics,
      unavailableReason: `Live web search queried "${cleanQuery}" but found no sufficiently relevant direct primary sources.`,
    };
  }

  return {
    executed: true,
    available: true,
    provider: 'live_web',
    searchQueries: [cleanQuery],
    researchSummary: formatResearchSummary(sources),
    sources,
    ...metrics,
  };
}

/**
 * Agent 6: Live Internet Research Agent
 * Uses genuine live web search returning ONLY direct original source URLs (never Google News or redirect wrappers):
 * 1) Tavily Search API (if TAVILY_API_KEY is configured)
 * 2) Native Gemini Google Search Grounding via Interactions API (resolving redirects to direct publisher URLs)
 * 3) Direct-URL Live Federated Search (Bing News direct URLs + HN Algolia + OpenAlex + Crossref + supplementary Wikipedia)
 */
export async function runInternetResearchAgent(params: {
  question: string;
  searchQueryHint?: string;
}): Promise<InternetResearchFinding> {
  const rawQuery = (params.searchQueryHint || params.question).trim().slice(0, 320);

  if (!rawQuery) {
    return {
      executed: false,
      available: false,
      provider: 'none',
      searchQueries: [],
      researchSummary: '',
      sources: [],
      corroborationStatus: 'unavailable',
      nonWikipediaSourceCount: 0,
      distinctPublisherCount: 0,
      unavailableReason: 'Empty search query.',
    };
  }

  const preferRecency = isRecencyFocusedQuery(params.question);
  const { cleanQuery } = buildCleanSearchKeywords(params.question);
  const effectiveQuery = cleanQuery || rawQuery;

  const failureReasons: string[] = [];

  // 1. Tavily Search API (when configured)
  const tavilyKey = process.env.TAVILY_API_KEY?.trim();
  if (tavilyKey && tavilyKey !== 'MY_TAVILY_API_KEY') {
    try {
      const tavilyResult = await searchWithTavily(effectiveQuery, tavilyKey, preferRecency);
      if (tavilyResult.available && tavilyResult.sources.length > 0) return tavilyResult;
      if (tavilyResult.unavailableReason) failureReasons.push(tavilyResult.unavailableReason);
    } catch (err) {
      failureReasons.push(`Tavily: ${err instanceof Error ? err.message : 'unavailable'}`);
    }
  }

  // 2. Gemini Google Search Grounding (when Gemini key has Search Grounding quota)
  if (isGeminiConfigured()) {
    try {
      const groundedResult = await searchWithGoogleGrounding(effectiveQuery, preferRecency);
      if (groundedResult.available && groundedResult.sources.length > 0) return groundedResult;
      if (groundedResult.unavailableReason) failureReasons.push(groundedResult.unavailableReason);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'unavailable';
      failureReasons.push(
        /429|quota|resource_exhausted/i.test(msg)
          ? 'Google Search Grounding quota limit (HTTP 429)'
          : `Google Search Grounding: ${msg.slice(0, 120)}`
      );
    }
  }

  // 3. Direct-URL Live Federated Search
  try {
    const liveResult = await searchLiveWebFederation(params.question);
    if (liveResult.available && liveResult.sources.length > 0) {
      return liveResult;
    }
    if (liveResult.unavailableReason) {
      failureReasons.push(liveResult.unavailableReason);
    }
    return {
      executed: true,
      available: false,
      provider: 'none',
      searchQueries: liveResult.searchQueries,
      researchSummary: '',
      sources: [],
      corroborationStatus: 'unavailable',
      nonWikipediaSourceCount: 0,
      distinctPublisherCount: 0,
      unavailableReason:
        liveResult.unavailableReason ||
        failureReasons.join('; ') ||
        'Live internet research could not retrieve reliable direct sources.',
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Live web search service temporarily unavailable.';
    return {
      executed: true,
      available: false,
      provider: 'none',
      searchQueries: [effectiveQuery],
      researchSummary: '',
      sources: [],
      corroborationStatus: 'unavailable',
      nonWikipediaSourceCount: 0,
      distinctPublisherCount: 0,
      unavailableReason: `Live internet access failed: ${msg}`,
    };
  }
}
