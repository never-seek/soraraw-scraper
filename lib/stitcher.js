// soraraw-scraper/lib/stitcher.js
// Vertical/horizontal image stitching with automatic JPEG height splitting

const sharp = require('sharp');
const fs = require('fs');
const path = require('path');
const config = require('../config');

/**
 * Stitch an array of image buffers into long vertical/horizontal strips.
 * Automatically splits if total dimension exceeds JPEG limit.
 *
 * @param {Buffer[]} buffers - Image buffers in order
 * @param {object} options
 * @param {string} options.direction - 'vertical' | 'horizontal'
 * @param {number} options.maxHeight - Max pixel height per output file (default 60000)
 * @param {number} options.quality - JPEG quality (default 90)
 * @param {string} options.outputPath - Base output path (e.g., "/out/001")
 * @param {function} options.log - Logger function
 * @returns {string[]} Array of output file paths
 */
async function stitchImages(buffers, options = {}) {
  const {
    direction = 'vertical',
    maxHeight = config.stitch.maxHeight,
    quality = config.stitch.quality,
    outputPath,
    log = () => {},
  } = options;

  if (!outputPath) throw new Error('outputPath is required');

  // Get metadata for all images
  const imageInfos = [];
  for (const buf of buffers) {
    try {
      const meta = await sharp(buf).metadata();
      imageInfos.push({
        buffer: buf,
        width: meta.width || 800,
        height: meta.height || 1200,
      });
    } catch (e) {
      log(`WARN: Failed to read image metadata: ${e.message}`);
    }
  }

  if (imageInfos.length === 0) throw new Error('No valid images to stitch');

  const isVertical = direction === 'vertical';

  // Normalize dimensions
  if (isVertical) {
    const maxWidth = Math.max(...imageInfos.map(i => i.width));
    for (const img of imageInfos) {
      if (img.width !== maxWidth) {
        img.buffer = await sharp(img.buffer).resize(maxWidth, null, { fit: 'inside' }).toBuffer();
        const meta = await sharp(img.buffer).metadata();
        img.width = meta.width;
        img.height = meta.height;
      }
    }
  } else {
    const maxHeightImg = Math.max(...imageInfos.map(i => i.height));
    for (const img of imageInfos) {
      if (img.height !== maxHeightImg) {
        img.buffer = await sharp(img.buffer).resize(null, maxHeightImg, { fit: 'inside' }).toBuffer();
        const meta = await sharp(img.buffer).metadata();
        img.width = meta.width;
        img.height = meta.height;
      }
    }
  }

  // Split into segments
  const limit = isVertical ? maxHeight : maxHeight; // same limit for both axes
  const segments = [];
  let currentSeg = [];
  let currentSize = 0;

  for (const img of imageInfos) {
    const size = isVertical ? img.height : img.width;
    if (currentSize + size > limit && currentSeg.length > 0) {
      segments.push(currentSeg);
      currentSeg = [];
      currentSize = 0;
    }
    currentSeg.push(img);
    currentSize += size;
  }
  if (currentSeg.length > 0) segments.push(currentSeg);

  // Stitch each segment
  const outputFiles = [];
  for (let si = 0; si < segments.length; si++) {
    const seg = segments[si];
    const suffix = segments.length > 1 ? `_${String(si + 1).padStart(2, '0')}` : '';
    const outPath = `${outputPath}${suffix}.jpg`;

    if (isVertical) {
      const totalHeight = seg.reduce((s, img) => s + img.height, 0);
      const width = Math.max(...seg.map(img => img.width));
      let yOffset = 0;
      const composites = [];
      for (const img of seg) {
        composites.push({ input: img.buffer, top: yOffset, left: 0 });
        yOffset += img.height;
      }
      await sharp({ create: { width, height: totalHeight, channels: 3, background: config.stitch.background } })
        .composite(composites)
        .jpeg({ quality })
        .toFile(outPath);
    } else {
      const totalWidth = seg.reduce((s, img) => s + img.width, 0);
      const height = Math.max(...seg.map(img => img.height));
      let xOffset = 0;
      const composites = [];
      for (const img of seg) {
        composites.push({ input: img.buffer, top: 0, left: xOffset });
        xOffset += img.width;
      }
      await sharp({ create: { width: totalWidth, height, channels: 3, background: config.stitch.background } })
        .composite(composites)
        .jpeg({ quality })
        .toFile(outPath);
    }

    const stats = fs.statSync(outPath);
    log(`  Stitched: ${path.basename(outPath)} (${(stats.size / 1024 / 1024).toFixed(1)} MB)`);
    outputFiles.push(outPath);
  }

  return outputFiles;
}

module.exports = { stitchImages };
