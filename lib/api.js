// soraraw-scraper/lib/api.js
// Site API wrapper: manga list, detail, chapter images, search

const https = require('https');
const config = require('../config');
const { decryptImageIndex } = require('./crypto');

const UA = config.ua;

/**
 * HTTPS GET with redirect support and timeout.
 */
function httpsGet(url, extraHeaders = {}, maxRedirects = 5) {
  return new Promise((resolve, reject) => {
    const doFetch = (u, redirects) => {
      if (redirects > maxRedirects) return reject(new Error('Too many redirects'));
      https.get(u, { headers: { 'User-Agent': UA, ...extraHeaders }, timeout: config.download.timeout }, (res) => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode)) {
          return doFetch(res.headers.location, redirects + 1);
        }
        const chunks = [];
        res.on('data', c => chunks.push(c));
        res.on('end', () => resolve({ buffer: Buffer.concat(chunks), status: res.statusCode, headers: res.headers }));
      }).on('error', reject);
    };
    doFetch(url, 0);
  });
}

/**
 * GET with retry.
 */
async function fetchWithRetry(url, retries = 3, extraHeaders = {}) {
  for (let i = 0; i < retries; i++) {
    try {
      return await httpsGet(url, extraHeaders);
    } catch (e) {
      if (i === retries - 1) throw e;
      await new Promise(r => setTimeout(r, 500 * (i + 1)));
    }
  }
}

/**
 * Fetch site config.json for runtime settings.
 */
async function fetchConfig() {
  const res = await fetchWithRetry(`${config.site.main}/config.json`);
  return JSON.parse(res.buffer.toString('utf-8'));
}

/**
 * Auto-fetch buildId from the homepage HTML.
 * Cached after first call.
 */
let _buildId = config.buildId;
async function getBuildId() {
  if (_buildId) return _buildId;
  const res = await fetchWithRetry(`${config.site.main}/`);
  const html = res.buffer.toString('utf-8');
  const m = html.match(/buildId['":\s]+['"]([^'"]+)['"]/);
  if (m) {
    _buildId = m[1];
    config.buildId = _buildId;
    return _buildId;
  }
  throw new Error('Could not determine buildId');
}

/**
 * Fetch manga list page (hot/top/results).
 * @param {number} page - Page number (1-based)
 * @returns {{ hot: array, top: array, results: array, pagination: object }}
 */
async function fetchMangaList(page = 1) {
  const buildId = await getBuildId();
  const route = page === 1 ? 'index' : `page/${page}`;
  const url = `${config.site.main}/_next/data/${buildId}/${route}.json`;
  const res = await fetchWithRetry(url);
  const data = JSON.parse(res.buffer.toString('utf-8'));
  return data.pageProps.data;
}

/**
 * Fetch manga detail with chapter list.
 * @param {string} slug - Manga slug (e.g., "ワンピース-raw")
 * @returns {object} Manga object with chapters[]
 */
async function fetchMangaDetail(slug) {
  const buildId = await getBuildId();
  const encoded = encodeURIComponent(slug);
  const url = `${config.site.main}/_next/data/${buildId}/manga/${encoded}.json`;
  const res = await fetchWithRetry(url);
  const data = JSON.parse(res.buffer.toString('utf-8'));
  if (!data.pageProps?.data?.manga) throw new Error(`Manga not found: ${slug}`);
  return data.pageProps.data.manga;
}

/**
 * Fetch manga list from local JSON index (faster for bulk listing).
 * @param {number} fileNum - File number (1-based, ~2000 per file)
 */
async function fetchMangaIndex(fileNum = 1) {
  const url = `${config.site.main}/mangas_${fileNum}.json`;
  const res = await fetchWithRetry(url);
  const data = JSON.parse(res.buffer.toString('utf-8'));
  return data.list || data;
}

/**
 * Fetch encrypted chapter image data from the image API.
 * Returns decrypted image array.
 * @param {number} mangaId
 * @param {number} chapterId
 * @returns {Array<{id, order, b, d?, t?, p?}>}
 */
async function fetchChapterImages(mangaId, chapterId) {
  const url = `${config.site.imageApi}/${mangaId}/${chapterId}.json`;
  const res = await fetchWithRetry(url);
  const data = JSON.parse(res.buffer.toString('utf-8'));
  return decryptImageIndex(data.d);
}

/**
 * Fetch chapter UUID from the HTML page.
 * Handles both URL formats: ch-{order} and ch-id-{chapterId}.
 * @param {object} chapter - Chapter object with id, order, path
 * @param {string} romanSlug - Romanized manga slug (e.g., "kimi-no-tame-no-eden-7164")
 * @returns {string|null} UUID hex string
 */
async function fetchChapterUuid(chapter, romanSlug) {
  // Extract the ch- part from the chapter.path
  // path format: "{romanSlug}-ch-{order}" or "{romanSlug}-ch-id-{chapterId}"
  const prefix = romanSlug + '-';
  const chPart = chapter.path.startsWith(prefix)
    ? chapter.path.slice(prefix.length)
    : chapter.path;

  const url = `${config.site.mirror}/manga/${romanSlug}/${chPart}`;
  try {
    const res = await fetchWithRetry(url);
    const html = res.buffer.toString('utf-8');
    const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
    if (m) {
      const data = JSON.parse(m[1]);
      const ch = data.props?.pageProps?.data?.chapter;
      if (ch?.uuid) return ch.uuid;
    }
  } catch (e) {
    // Fall through
  }
  return null;
}

/**
 * Search manga by keyword.
 * Returns HTML page (client-rendered), so we extract from the SSG JSON if available.
 */
async function searchManga(keyword) {
  // Try fetching search results from the sitemap index
  // The search page is client-rendered, so we scan the manga index files instead
  const results = [];
  for (let i = 1; i <= 10; i++) {
    try {
      const list = await fetchMangaIndex(i);
      const matches = list.filter(m =>
        m.name.toLowerCase().includes(keyword.toLowerCase()) ||
        (m.alt_names && m.alt_names.toLowerCase().includes(keyword.toLowerCase()))
      );
      results.push(...matches);
      if (list.length < 1500) break; // last file
    } catch {
      break;
    }
  }
  return results;
}

/**
 * Get romanized slug from manga data.
 * Extracts from chapter.path or constructs from slug + id.
 */
function getRomanSlug(manga) {
  // Try to extract from the first chapter's path
  if (manga.chapters?.length > 0) {
    const path = manga.chapters[0].path;
    // path format: "roman-slug-id-ch-N" -> roman slug is everything before "-ch-"
    const chIdx = path.lastIndexOf('-ch-');
    if (chIdx > 0) return path.substring(0, chIdx);
  }
  // Fallback: use slug with ID
  return manga.slug.replace(/-raw$/, '') + '-' + manga.id;
}

module.exports = {
  fetchConfig,
  getBuildId,
  fetchMangaList,
  fetchMangaDetail,
  fetchMangaIndex,
  fetchChapterImages,
  fetchChapterUuid,
  searchManga,
  getRomanSlug,
  fetchWithRetry,
  httpsGet,
};
