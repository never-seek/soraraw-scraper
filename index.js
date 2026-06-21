#!/usr/bin/env node
// soraraw-scraper/index.js
// CLI entry point

const fs = require('fs');
const path = require('path');
const config = require('./config');
const api = require('./lib/api');
const { decryptImageIndex } = require('./lib/crypto');
const { downloadChapterImages } = require('./lib/downloader');
const { stitchImages } = require('./lib/stitcher');
const { Logger, parseArgs, ensureDir, sleep, padNum, safeChapterName, formatBytes } = require('./lib/utils');

// ─── CLI ───

const USAGE = `
soraraw-scraper — soraraw.net manga scraper

Usage:
  node index.js <command> [args] [options]

Commands:
  search <keyword>                    Search manga by name
  list [--page=N] [--sort=hot|new]    List manga
  info <slug>                         Show manga info + chapter list
  chapter <slug> <number>             Download single chapter
  download <slug> [options]           Download all chapters + stitch + zip

Download options:
  --from=N            Start from chapter N (default: 1)
  --to=N              End at chapter N (default: last)
  --output=<dir>      Output directory (default: ./out/<slug>)
  --quality=N         JPEG quality 1-100 (default: 90)
  --concurrency=N     Parallel downloads (default: 4)
  --server=B|D|T|P    Preferred image server (default: B)
  --no-stitch         Download only, skip stitching
  --no-zip            Skip ZIP packaging
  --resume            Skip already completed chapters

Examples:
  node index.js search ワンピース
  node index.js info ワンピース-raw
  node index.js chapter カグラバチ-raw 1
  node index.js download カグラバチ-raw --from=1 --to=10
  node index.js download ワンピース-raw --output=D:/manga/onepiece --resume
`.trim();

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const cmd = args._[0];

  if (!cmd || cmd === 'help' || cmd === '--help') {
    console.log(USAGE);
    return;
  }

  const log = new Logger(args.debug ? 'debug' : 'info');

  switch (cmd) {
    case 'search':  return cmdSearch(args, log);
    case 'list':    return cmdList(args, log);
    case 'info':    return cmdInfo(args, log);
    case 'chapter': return cmdChapter(args, log);
    case 'download': return cmdDownload(args, log);
    default:
      console.error(`Unknown command: ${cmd}\n`);
      console.log(USAGE);
  }
}

// ─── Commands ───

async function cmdSearch(args, log) {
  const keyword = args._[1];
  if (!keyword) { console.error('Usage: search <keyword>'); return; }

  log.info(`Searching for "${keyword}"...`);
  const results = await api.searchManga(keyword);

  if (results.length === 0) {
    console.log('No results found.');
    return;
  }

  console.log(`\nFound ${results.length} manga:\n`);
  for (const m of results) {
    console.log(`  ${m.id}  ${m.name}`);
    console.log(`        slug: ${m.slug}  views: ${m.views}  chapters: ${m.c_name || '?'}`);
    console.log();
  }
}

async function cmdList(args, log) {
  const page = parseInt(args.page) || 1;
  const sort = args.sort || 'hot';

  log.info(`Fetching page ${page}...`);
  const data = await api.fetchMangaList(page);

  const list = sort === 'new' ? data.results : [...(data.top || []), ...(data.hot || [])];
  const pag = data.pagination;

  console.log(`\nManga list (page ${pag.current_page}/${pag.total_page}, total: ${pag.total}):\n`);
  for (const m of list) {
    const ch = m.c_name ? `ch.${m.c_name}` : '';
    console.log(`  [${m.id}] ${m.name}  ${ch}  views:${m.views}  slug:${m.slug}`);
  }
  console.log();
}

async function cmdInfo(args, log) {
  const slug = args._[1];
  if (!slug) { console.error('Usage: info <slug>'); return; }

  log.info(`Fetching manga info: ${slug}`);
  const manga = await api.fetchMangaDetail(slug);

  console.log(`\n=== ${manga.name} ===`);
  console.log(`ID:       ${manga.id}`);
  console.log(`Author:   ${manga.author || 'unknown'}`);
  console.log(`Slug:     ${manga.slug}`);
  console.log(`Mode:     ${manga.mode}`);
  console.log(`Type:     ${manga.type}`);
  console.log(`Views:    ${manga.views}`);
  console.log(`Chapters: ${manga.chapters.length}`);
  console.log(`Image:    ${manga.image}`);

  const chapters = [...manga.chapters].reverse();
  console.log(`\nChapter list (oldest first):`);
  for (const ch of chapters) {
    const name = safeChapterName(ch);
    const jump = ch.jump ? ' [jump]' : '';
    console.log(`  ch.${padNum(name)}  id:${ch.id}  path:${ch.path}${jump}`);
  }
  console.log();
}

async function cmdChapter(args, log) {
  const slug = args._[1];
  const chNum = parseInt(args._[2]);
  if (!slug || !chNum) { console.error('Usage: chapter <slug> <number>'); return; }

  const outputDir = args.output || path.join('.', 'out', slug);
  ensureDir(outputDir);

  await downloadAndStitch(slug, chNum, outputDir, args, log);
}

async function cmdDownload(args, log) {
  const slug = args._[1];
  if (!slug) { console.error('Usage: download <slug> [options]'); return; }

  log.info(`Fetching manga info: ${slug}`);
  const manga = await api.fetchMangaDetail(slug);
  const chapters = [...manga.chapters].reverse(); // oldest first

  const from = parseInt(args.from) || 1;
  const to = parseInt(args.to) || chapters.length;
  const outputDir = args.output || path.join('.', 'out', slug.replace(/-raw$/, ''));
  ensureDir(outputDir);

  log.info(`Manga: ${manga.name} (${manga.chapters.length} chapters)`);
  log.info(`Range: ch.${from} ~ ch.${to}`);
  log.info(`Output: ${outputDir}\n`);

  const resume = !!args.resume;
  const noStitch = !!args['no-stitch'];
  const noZip = !!args['no-zip'];

  const uuidCachePath = path.join(outputDir, '.uuid_cache.json');
  let uuidCache = {};
  try { uuidCache = JSON.parse(fs.readFileSync(uuidCachePath, 'utf-8')); } catch {}

  const results = [];
  const targetChapters = chapters.filter(ch => {
    const name = safeChapterName(ch);
    return name >= from && name <= to;
  });

  for (let i = 0; i < targetChapters.length; i++) {
    const ch = targetChapters[i];
    const chName = safeChapterName(ch);
    const padded = padNum(chName);
    const stitchBase = path.join(outputDir, padded);

    // Resume check
    if (resume) {
      const exists = fs.existsSync(`${stitchBase}.jpg`) ||
                     fs.existsSync(`${stitchBase}_01.jpg`);
      if (exists) {
        log.info(`[${i + 1}/${targetChapters.length}] ch.${chName} - exists, skip`);
        results.push({ chNum: chName, status: 'skip' });
        continue;
      }
    }

    log.info(`[${i + 1}/${targetChapters.length}] ch.${chName} (id=${ch.id})...`);

    // Get UUID
    let uuid = uuidCache[ch.id];
    if (!uuid) {
      const romanSlug = api.getRomanSlug(manga);
      uuid = await api.fetchChapterUuid(ch, romanSlug);
      if (uuid) {
        uuidCache[ch.id] = uuid;
        fs.writeFileSync(uuidCachePath, JSON.stringify(uuidCache));
      }
    }
    if (!uuid) {
      log.warn(`  FAIL: could not get UUID`);
      results.push({ chNum: chName, status: 'no_uuid' });
      continue;
    }

    // Fetch encrypted images
    let images;
    try {
      images = await api.fetchChapterImages(manga.id, ch.id);
    } catch (e) {
      log.warn(`  FAIL: API error - ${e.message}`);
      results.push({ chNum: chName, status: 'api_error' });
      continue;
    }

    log.info(`  Images: ${images.length}`);

    if (noStitch) {
      // Download raw images only
      const imgDir = path.join(outputDir, `ch_${padded}`);
      ensureDir(imgDir);
      const dl = await downloadChapterImages({ ...ch, uuid }, images, {
        server: args.server || 'B',
        log: (msg) => log.info(`  ${msg}`),
      });
      for (const d of dl.downloaded.filter(d => d?.ok)) {
        const ext = 'webp';
        fs.writeFileSync(path.join(imgDir, `${padNum(d.index + 1)}.${ext}`), d.buffer);
      }
      log.info(`  Downloaded ${dl.okCount}/${images.length}`);
      results.push({ chNum: chName, status: 'ok', images: dl.okCount, expected: images.length });
    } else {
      // Download + stitch
      const dl = await downloadChapterImages({ ...ch, uuid }, images, {
        server: args.server || 'B',
        log: (msg) => log.info(`  ${msg}`),
      });

      if (dl.okCount === 0) {
        log.warn(`  FAIL: no images downloaded`);
        results.push({ chNum: chName, status: 'no_images' });
        continue;
      }

      if (dl.failed.length > 0) {
        log.warn(`  ${dl.failed.length}/${images.length} images failed`);
      }

      log.info(`  Stitching ${dl.okCount} images...`);
      const buffers = dl.downloaded.filter(d => d?.ok).map(d => d.buffer);
      const direction = manga.mode === 'horizontal' ? 'horizontal' : 'vertical';

      try {
        const files = await stitchImages(buffers, {
          direction,
          outputPath: stitchBase,
          quality: parseInt(args.quality) || config.stitch.quality,
          log: (msg) => log.info(`  ${msg}`),
        });
        const totalSize = files.reduce((s, f) => s + fs.statSync(f).size, 0);
        log.info(`  OK: ${padded} (${files.length} parts, ${formatBytes(totalSize)}, ${dl.okCount}/${images.length} images)`);
        results.push({ chNum: chName, status: 'ok', images: dl.okCount, expected: images.length, size: totalSize, parts: files.length });
      } catch (e) {
        log.warn(`  FAIL: stitch error - ${e.message}`);
        results.push({ chNum: chName, status: 'stitch_error' });
      }
    }

    await sleep(config.download.delayBetweenChapter);
  }

  // Summary
  const ok = results.filter(r => r.status === 'ok');
  const skipped = results.filter(r => r.status === 'skip');
  const failed = results.filter(r => !['ok', 'skip'].includes(r.status));

  log.plain(`\n=== Summary ===`);
  log.plain(`Success: ${ok.length}`);
  log.plain(`Skipped: ${skipped.length}`);
  log.plain(`Failed:  ${failed.length}`);
  if (failed.length > 0) {
    for (const f of failed) log.plain(`  ch.${f.chNum}: ${f.status}`);
  }

  // ZIP
  if (!noZip && ok.length > 0) {
    const archiver = require('archiver');
    const zipPath = args.zip || path.join(path.dirname(outputDir), path.basename(outputDir) + '.zip');
    log.info(`\nPacking ZIP: ${zipPath}`);
    if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);

    const output = fs.createWriteStream(zipPath);
    const archive = archiver.create('zip', { zlib: { level: 1 } });
    const files = fs.readdirSync(outputDir).filter(f => f.endsWith('.jpg')).sort();

    await new Promise((resolve, reject) => {
      output.on('close', resolve);
      archive.on('error', reject);
      archive.pipe(output);
      for (const f of files) archive.file(path.join(outputDir, f), { name: f });
      archive.finalize();
    });

    const stats = fs.statSync(zipPath);
    log.plain(`ZIP: ${zipPath} (${formatBytes(stats.size)})`);
  }

  log.plain(`\nDone.`);
}

// ─── Single Chapter Helper ───

async function downloadAndStitch(slug, chNum, outputDir, args, log) {
  const manga = await api.fetchMangaDetail(slug);
  const chapters = [...manga.chapters].reverse();
  const chapter = chapters.find(ch => safeChapterName(ch) == chNum);
  if (!chapter) { log.error(`Chapter ${chNum} not found`); return; }

  const padded = padNum(chNum);
  log.info(`Chapter ${chNum}: id=${chapter.id}, path=${chapter.path}`);

  // UUID
  const romanSlug = api.getRomanSlug(manga);
  log.info(`Fetching UUID...`);
  const uuid = await api.fetchChapterUuid(chapter, romanSlug);
  if (!uuid) { log.error('Failed to get UUID'); return; }
  log.info(`UUID: ${uuid.substring(0, 16)}...`);

  // Images
  log.info(`Fetching encrypted images...`);
  const images = await api.fetchChapterImages(manga.id, chapter.id);
  log.info(`Decrypted ${images.length} images`);

  // Download
  const dl = await downloadChapterImages({ ...chapter, uuid }, images, {
    server: args.server || 'B',
    log: (msg) => log.info(msg),
  });
  log.info(`Downloaded: ${dl.okCount}/${images.length}`);

  if (dl.failed.length > 0) {
    log.warn(`Failed images:`);
    dl.failedUrls.forEach(u => log.warn(`  ${u}`));
  }

  if (args['no-stitch']) {
    const imgDir = path.join(outputDir, `ch_${padded}`);
    ensureDir(imgDir);
    for (const d of dl.downloaded.filter(d => d?.ok)) {
      fs.writeFileSync(path.join(imgDir, `${padNum(d.index + 1)}.webp`), d.buffer);
    }
    log.info(`Saved to ${imgDir}`);
    return;
  }

  // Stitch
  log.info(`Stitching...`);
  const buffers = dl.downloaded.filter(d => d?.ok).map(d => d.buffer);
  const direction = manga.mode === 'horizontal' ? 'horizontal' : 'vertical';
  const files = await stitchImages(buffers, {
    direction,
    outputPath: path.join(outputDir, padded),
    quality: parseInt(args.quality) || config.stitch.quality,
    log: (msg) => log.info(msg),
  });

  log.info(`Done: ${files.map(f => path.basename(f)).join(', ')}`);
}

// ─── Run ───

main().catch(e => {
  console.error('FATAL:', e.message || e);
  process.exit(1);
});
