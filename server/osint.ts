import net from 'node:net';
import { PROMPT_INJECTION_BOUNDARY } from '../src/shared/prompts.ts';
import type { OsintSource } from '../src/shared/types.ts';

const ALLOWED_CRAWL_HOSTS = new Set([
  'cs.wikipedia.org',
  'en.wikipedia.org',
  'arxiv.org',
  'export.arxiv.org',
  'github.com',
  'api.github.com',
  'news.ycombinator.com',
  'hn.algolia.com',
  'developer.mozilla.org',
  'docs.python.org',
]);

const USER_AGENT = 'NEXUS-X-OS/1.0 (+https://nexus-x.local/research-bot)';
const hostLastFetchMs = new Map<string, number>();
const robotsCache = new Map<string, { fetchedAt: number; disallow: string[] }>();

export function isPrivateOrBlockedHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === 'localhost' ||
    lower === 'ip6-localhost' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  const ipType = net.isIP(lower);
  if (ipType === 4) {
    const parts = lower.split('.').map(Number);
    if (parts[0] === 127 || parts[0] === 10 || parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
  }
  if (ipType === 6) {
    if (lower === '::1' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80')) {
      return true;
    }
  }
  return false;
}

export function validateCrawlUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Neplatná URL adresa.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Povoleny jsou pouze protokoly http a https.');
  }
  if (isPrivateOrBlockedHost(parsed.hostname)) {
    throw new Error('Přístup na interní nebo loopback adresu je blokován (SSRF ochrana).');
  }
  if (!ALLOWED_CRAWL_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error(
      `Doména "${parsed.hostname}" není na allowlistu crawleru (${Array.from(ALLOWED_CRAWL_HOSTS).join(', ')}).`
    );
  }
  return parsed;
}

export function parseRobotsDisallow(robotsTxt: string): string[] {
  const lines = robotsTxt.split(/\r?\n/);
  let inStar = false;
  const disallows: string[] = [];
  for (const rawLine of lines) {
    const line = rawLine.split('#')[0]?.trim() ?? '';
    if (!line) continue;
    const [rawKey, ...rest] = line.split(':');
    const key = rawKey?.trim().toLowerCase();
    const val = rest.join(':').trim();
    if (key === 'user-agent') {
      inStar = val === '*' || val.toLowerCase().includes('nexus');
    } else if (key === 'disallow' && inStar && val) {
      disallows.push(val);
    }
  }
  return disallows;
}

async function checkRobotsAllowed(url: URL): Promise<boolean> {
  const origin = url.origin;
  const cached = robotsCache.get(origin);
  let disallows: string[];
  if (cached && Date.now() - cached.fetchedAt < 10 * 60 * 1000) {
    disallows = cached.disallow;
  } else {
    try {
      const resp = await fetch(`${origin}/robots.txt`, {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(3000),
      });
      const text = resp.ok ? await resp.text() : '';
      disallows = parseRobotsDisallow(text);
    } catch {
      disallows = [];
    }
    robotsCache.set(origin, { fetchedAt: Date.now(), disallow: disallows });
  }
  return !disallows.some((prefix) => url.pathname.startsWith(prefix));
}

async function enforceHostRateLimit(hostname: string): Promise<void> {
  const last = hostLastFetchMs.get(hostname) ?? 0;
  const delta = Date.now() - last;
  if (delta < 350) {
    await new Promise((r) => setTimeout(r, 350 - delta));
  }
  hostLastFetchMs.set(hostname, Date.now());
}

export async function crawlAllowlistedUrl(rawUrl: string): Promise<OsintSource> {
  const url = validateCrawlUrl(rawUrl);
  const allowed = await checkRobotsAllowed(url);
  if (!allowed) {
    throw new Error(`Cesta "${url.pathname}" je zakázána v robots.txt pro ${url.hostname}.`);
  }
  await enforceHostRateLimit(url.hostname);
  const resp = await fetch(url.toString(), {
    headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/json,text/plain' },
    signal: AbortSignal.timeout(7000),
  });
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status} při stahování ${url.toString()}`);
  }
  const html = await resp.text();
  const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
  const stripped = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return {
    title: titleMatch?.[1]?.trim() || url.hostname + url.pathname,
    url: url.toString(),
    snippet: stripped.slice(0, 500),
    provider: 'crawl',
    fetchedAt: new Date().toISOString(),
  };
}

function stripHtmlTags(input: string): string {
  return input.replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&amp;/g, '&').trim();
}

async function fetchWikipedia(lang: 'cs' | 'en', query: string): Promise<OsintSource[]> {
  const endpoint = `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&format=json&utf8=1&srlimit=3&srsearch=${encodeURIComponent(query)}`;
  const resp = await fetch(endpoint, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(6000),
  });
  if (!resp.ok) return [];
  const data = (await resp.json()) as {
    query?: { search?: Array<{ title: string; snippet: string; pageid: number }> };
  };
  const now = new Date().toISOString();
  return (data.query?.search ?? []).map((item) => ({
    title: `${item.title} (Wikipedia ${lang.toUpperCase()})`,
    url: `https://${lang}.wikipedia.org/?curid=${item.pageid}`,
    snippet: stripHtmlTags(item.snippet),
    provider: lang === 'cs' ? 'wikipedia-cs' : 'wikipedia-en',
    fetchedAt: now,
  }));
}

async function fetchHackerNews(query: string): Promise<OsintSource[]> {
  const endpoint = `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(query)}&hitsPerPage=3`;
  const resp = await fetch(endpoint, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(6000),
  });
  if (!resp.ok) return [];
  const data = (await resp.json()) as {
    hits?: Array<{ objectID: string; title?: string; story_text?: string; url?: string; points?: number; num_comments?: number }>;
  };
  const now = new Date().toISOString();
  return (data.hits ?? [])
    .filter((h) => Boolean(h.title))
    .map((h) => ({
      title: `${h.title} (Hacker News)`,
      url: h.url || `https://news.ycombinator.com/item?id=${h.objectID}`,
      snippet: stripHtmlTags(h.story_text || `HN diskuse (${h.points ?? 0} bodů, ${h.num_comments ?? 0} komentářů).`).slice(0, 320),
      provider: 'hackernews' as const,
      fetchedAt: now,
    }));
}

async function fetchArxiv(query: string): Promise<OsintSource[]> {
  const endpoint = `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(query)}&start=0&max_results=3`;
  const resp = await fetch(endpoint, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(7000),
  });
  if (!resp.ok) return [];
  const xml = await resp.text();
  const entries = xml.match(/<entry>[\s\S]*?<\/entry>/g) ?? [];
  const now = new Date().toISOString();
  return entries.map((entry) => {
    const id = entry.match(/<id>([\s\S]*?)<\/id>/)?.[1]?.trim() ?? 'https://arxiv.org';
    const title = entry.match(/<title>([\s\S]*?)<\/title>/)?.[1]?.replace(/\s+/g, ' ').trim() ?? 'arXiv Paper';
    const summary = entry.match(/<summary>([\s\S]*?)<\/summary>/)?.[1]?.replace(/\s+/g, ' ').trim() ?? '';
    return {
      title: `${title} (arXiv)`,
      url: id,
      snippet: summary.slice(0, 340),
      provider: 'arxiv' as const,
      fetchedAt: now,
    };
  });
}

async function fetchGitHub(query: string): Promise<OsintSource[]> {
  const endpoint = `https://api.github.com/search/repositories?q=${encodeURIComponent(query)}&per_page=3`;
  const resp = await fetch(endpoint, {
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'application/vnd.github+json',
    },
    signal: AbortSignal.timeout(6000),
  });
  if (!resp.ok) return [];
  const data = (await resp.json()) as {
    items?: Array<{ full_name: string; html_url: string; description: string | null; stargazers_count: number; language: string | null }>;
  };
  const now = new Date().toISOString();
  return (data.items ?? []).map((repo) => ({
    title: `${repo.full_name} (GitHub)`,
    url: repo.html_url,
    snippet: `${repo.description ?? 'Bez popisu.'} (${repo.stargazers_count} stars, jazyk: ${repo.language ?? 'neuvedeno'})`,
    provider: 'github' as const,
    fetchedAt: now,
  }));
}

const STOPWORDS = new Set([
  'a', 'i', 'v', 've', 's', 'se', 'z', 'ze', 'na', 'do', 'pro', 'od', 'po', 'u', 'k', 'ke', 'o', 'nad', 'pod', 'při', 'mezi',
  'jak', 'co', 'jsou', 'je', 'být', 'aktuální', 'současné', 'nové', 'vývoj', 'vývoje', 'zadání', 'systém', 'systému', 'systémů',
  'the', 'and', 'or', 'for', 'with', 'in', 'on', 'of', 'to', 'from', 'about', 'current', 'trends',
]);

export function buildCompactKeywords(query: string): string {
  const cleaned = query
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 2 && !STOPWORDS.has(w.toLowerCase()));
  if (cleaned.length === 0) return query.trim().slice(0, 60);
  // Prefer ASCII/tech keywords when available for international APIs (arXiv, GitHub, HN)
  const asciiFirst = [
    ...cleaned.filter((w) => /^[\x20-\x7F]+$/.test(w)),
    ...cleaned.filter((w) => !/^[\x20-\x7F]+$/.test(w)),
  ];
  return Array.from(new Set(asciiFirst)).slice(0, 3).join(' ');
}

export async function gatherOsintSources(query: string): Promise<{
  sources: OsintSource[];
  providerErrors: string[];
}> {
  const fallbackQuery = buildCompactKeywords(query);
  const withFallback = (fn: (q: string) => Promise<OsintSource[]>) => async (): Promise<OsintSource[]> => {
    const primary = await fn(query);
    if (primary.length > 0 || fallbackQuery.toLowerCase() === query.trim().toLowerCase()) {
      return primary;
    }
    return fn(fallbackQuery);
  };

  const providers: Array<{ name: string; fn: () => Promise<OsintSource[]> }> = [
    { name: 'wikipedia-cs', fn: withFallback((q) => fetchWikipedia('cs', q)) },
    { name: 'wikipedia-en', fn: withFallback((q) => fetchWikipedia('en', q)) },
    { name: 'hackernews', fn: withFallback((q) => fetchHackerNews(q)) },
    { name: 'arxiv', fn: withFallback((q) => fetchArxiv(q)) },
    { name: 'github', fn: withFallback((q) => fetchGitHub(q)) },
  ];

  const settled = await Promise.allSettled(providers.map((p) => p.fn()));
  const sources: OsintSource[] = [];
  const providerErrors: string[] = [];

  settled.forEach((res, idx) => {
    const name = providers[idx].name;
    if (res.status === 'fulfilled') {
      sources.push(...res.value);
    } else {
      providerErrors.push(`${name}: ${res.reason instanceof Error ? res.reason.message : String(res.reason)}`);
    }
  });

  return { sources, providerErrors };
}

export function formatSourcesForPrompt(sources: OsintSource[]): string {
  const lines = sources.map(
    (s, i) => `[${i + 1}] (${s.provider}) ${s.title}\nURL: ${s.url}\nStažené: ${s.fetchedAt}\nÚryvek: ${s.snippet}`
  );
  return PROMPT_INJECTION_BOUNDARY(lines.join('\n\n'));
}
