// soraraw-scraper/lib/downloader.js
// Parallel image download with retry and multi-server fallback

const https = require('https');
const fs = require('fs');
const path = require('path');
const config = require('../config');
const { resolveImageUrl } = require('./crypto');
const { sleep, ProgressBar, ensureDir, formatBytes } = require('./utils');

const UA = config.ua;

/**
 * Fetch a single image buffer from URL.
 */
function fetchImage(url) {
  return new Promise((resolve, reject) => {
    const doFetch = (u, redirects = 0) => {
      if (redirects > 5) return reject(new Error('Too many redirects'));
      const mod = u.startsWith('https') ? https : require('http');
      mod.get(u, {
        headers: {
          'User-Agent': UA,
          'Accept': 'image/webp,image/apng,image/*,*/*;q=0.8',
        },
        timeout: config.download.timeout,
      }, (res) => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode)) {
          return doFetch(res.headers.location, redirects + 1);
        }
        const chunks = [];
        res.on('data', c => chunks.push(c));
        res.on('end', () => resolve({ buffer: Buffer.concat(chunks), status: res.statusCode }));
      }).on('error', reject);
    };
    doFetch(url);
  });
}

/**
 * Download all images for a chapter with retry and server fallback.
 * @param {object} chapter - Chapter object with uuid, id, _b, _d, _t, _p
 * @param {Array} images - Decrypted image array [{id, order, b, d, t, p}]
 * @param {object} options - { concurrency, retries, retryRounds, server, log }
 * @returns {{ downloaded: Buffer[], failed: number[], urls: string[] }}
 */
async function downloadChapterImages(chapter, images, options = {}) {
  const {
    concurrency = config.download.concurrency,
    retryRounds = config.download.retryRounds,
    server = 'B',
    log = () => {},
  } = options;

  // Resolve all image URLs
  const imageJobs = images.map((img, i) => {
    // Try primary server, then fallbacks
    const serverOrder = [server, 'B', 'D', 'T', 'P'].filter((v, idx, arr) => arr.indexOf(v) === idx);
    const urls = [];
    for (const s of serverOrder) {
      const url = resolveImageUrl(chapter, img, s);
      if (url) urls.push({ server: s, url });
    }
    return { index: i, order: img.order, urls, currentUrlIdx: 0 };
  });

  const downloaded = new Array(imageJobs.length).fill(null);
  const minBytes = config.download.minImageBytes;

  for (let round = 0; round < retryRounds; round++) {
    const pending = imageJobs.filter((_, i) => !downloaded[i]?.ok);
    if (pending.length === 0) break;

    if (round > 0) {
      log(`Retry round ${round}: ${pending.length} images remaining...`);
      await sleep(config.download.delayBetweenRetryRound * round);
    }

    for (let batch = 0; batch < pending.length; batch += concurrency) {
      const slice = pending.slice(batch, batch + concurrency);
      const results = await Promise.all(slice.map(async (job) => {
        // Try current URL, advance to next server on failure
        const urlEntry = job.urls[job.currentUrlIdx] || job.urls[0];
        if (!urlEntry) return { index: job.index, ok: false, reason: 'No URL' };

        try {
          const res = await fetchImage(urlEntry.url);
          if (res.status === 200 && res.buffer.length > minBytes) {
            return { index: job.index, buffer: res.buffer, ok: true, server: urlEntry.server };
          }
          // Try next server
          job.currentUrlIdx++;
          if (job.currentUrlIdx < job.urls.length) {
            const altUrl = job.urls[job.currentUrlIdx].url;
            const altRes = await fetchImage(altUrl);
            if (altRes.status === 200 && altRes.buffer.length > minBytes) {
              return { index: job.index, buffer: altRes.buffer, ok: true, server: job.urls[job.currentUrlIdx].server };
            }
          }
          return { index: job.index, ok: false, reason: `HTTP ${res.status}, size=${res.buffer.length}` };
        } catch (e) {
          // Try next server
          job.currentUrlIdx++;
          if (job.currentUrlIdx < job.urls.length) {
            try {
              const altUrl = job.urls[job.currentUrlIdx].url;
              const altRes = await fetchImage(altUrl);
              if (altRes.status === 200 && altRes.buffer.length > minBytes) {
                return { index: job.index, buffer: altRes.buffer, ok: true, server: job.urls[job.currentUrlIdx].server };
              }
            } catch {}
          }
          return { index: job.index, ok: false, reason: e.message };
        }
      }));

      for (const r of results) {
        if (r.ok) downloaded[r.index] = r;
        else if (!downloaded[r.index]) downloaded[r.index] = r;
      }

      if (batch + concurrency < pending.length) await sleep(config.download.delayBetweenImage);
    }
  }

  const okCount = downloaded.filter(d => d?.ok).length;
  const failed = downloaded.map((d, i) => d && !d.ok ? i : -1).filter(i => i >= 0);
  const failedUrls = failed.map(i => {
    const job = imageJobs[i];
    const entry = job.urls[job.currentUrlIdx] || job.urls[0];
    return entry?.url || 'unknown';
  });

  return { downloaded, failed, failedUrls, okCount, expected: images.length };
}

module.exports = { downloadChapterImages, fetchImage };
