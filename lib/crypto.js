// soraraw-scraper/lib/crypto.js
// XOR + AES-256-CTR decryption pipeline
//
// Verified across multiple manga (カグラバチ, ワンピース, 薫る花は凛と咲く,
// ふしだらアタック, リモートラブホール) — all use identical keys.
//
// Pipeline:
//   API {d: "base64url"}
//     → XOR with "/fuCkYou!!!" → JSON [{id, order, b, d?, t?, p?}]
//     → AES-256-CTR(key=UUID, iv=xored[0:16], fixedKey="20250805...")
//       → image path like "c262131/001_2629861.webp"
//
// UUID sources:
//   - "image" mode: chapter.uuid from SSG __NEXT_DATA__
//   - "canva" mode: SHA-256("{chapterId}/fuCkYou!!!")
//
// Available image fields per manga vary:
//   - b: serverB (lh{1-4}.rawcontent.top) — always present
//   - d: serverD (lh3.googleusercontent.com) — usually present
//   - t: serverT (p21-ad-sg.ibyteimg.com) — sometimes
//   - p: serverP (lh3.googleusercontent.com/pw) — rare

const crypto = require('crypto');
const config = require('../config');

const XOR_KEY = Buffer.from(config.crypto.xorKey);
const FIXED_KEY = Buffer.from(config.crypto.fixedKey);

/**
 * Layer 1: XOR decrypt the API response `d` field.
 * Returns parsed JSON array of image objects.
 */
function decryptImageIndex(encryptedD) {
  const raw = base64UrlDecode(encryptedD);
  const decrypted = Buffer.alloc(raw.length);
  for (let i = 0; i < raw.length; i++) decrypted[i] = raw[i] ^ XOR_KEY[i % XOR_KEY.length];
  const text = decrypted.toString('utf-8').replace(/^﻿/, '').replace(/\0/g, '').trim();
  return JSON.parse(text);
}

/**
 * Layer 2: AES-256-CTR decrypt an image field (b/d/t/p) to get the file path.
 * @param {string} field - Encrypted base64url string
 * @param {string} uuidHex - Chapter UUID (64-char hex)
 * @returns {string} Decrypted image path (e.g., "c262131/001_2629861.webp")
 */
function decryptImageField(field, uuidHex) {
  const aesKey = Buffer.from(uuidHex, 'hex');
  const encrypted = base64UrlDecode(field);
  const xored = Buffer.alloc(encrypted.length);
  for (let i = 0; i < encrypted.length; i++) xored[i] = encrypted[i] ^ FIXED_KEY[i % FIXED_KEY.length];
  const iv = xored.subarray(0, 16);
  const ciphertext = xored.subarray(16);
  const decipher = crypto.createDecipheriv('aes-256-ctr', aesKey, iv);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf-8');
}

/**
 * Compute UUID for "canva" mode: SHA-256("{chapterId}/fuCkYou!!!").
 * For "image" mode, use chapter.uuid from SSG data instead.
 */
function computeCanvaUuid(chapterId) {
  return crypto.createHash('sha256').update(`${chapterId}/${config.crypto.xorKey}`).digest('hex');
}

/**
 * Decode base64url to Buffer.
 */
function base64UrlDecode(s) {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
  const padded = b64 + '='.repeat((4 - b64.length % 4) % 4);
  return Buffer.from(padded, 'base64');
}

/**
 * Resolve the full image URL for a given server type.
 * @param {object} chapter - Chapter object with _b, _d, _t, _p, uuid, id
 * @param {object} image - Image object with b, d, t, p
 * @param {string} serverType - 'B' | 'D' | 'T' | 'P'
 * @returns {string|null} Full image URL, or null if field missing/decrypt fails
 */
function resolveImageUrl(chapter, image, serverType = 'B') {
  const uuid = chapter.uuid;
  const serverFn = config.servers[serverType];

  let baseUrl;
  if (typeof serverFn === 'function') {
    baseUrl = serverFn(chapter.id);
  } else {
    baseUrl = serverFn;
  }

  // Use the chapter's own server prefix if available (from SSG data)
  const prefixKey = `_${serverType.toLowerCase()}`;
  if (chapter[prefixKey]) baseUrl = chapter[prefixKey];

  const fieldKey = serverType.toLowerCase();
  const field = image[fieldKey];
  if (!field) return null;

  try {
    const path = decryptImageField(field, uuid);
    return `${baseUrl}/${path}`;
  } catch {
    return null;
  }
}

module.exports = {
  decryptImageIndex,
  decryptImageField,
  computeCanvaUuid,
  base64UrlDecode,
  resolveImageUrl,
};
