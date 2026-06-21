// soraraw-scraper/lib/utils.js
// Logging, progress, file helpers

const fs = require('fs');
const path = require('path');

const LOG_LEVELS = { debug: 0, info: 1, warn: 2, error: 3 };

class Logger {
  constructor(level = 'info') {
    this.level = LOG_LEVELS[level] || 1;
  }

  _fmt(lvl, msg) {
    const ts = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    return `[${ts}] [${lvl.toUpperCase()}] ${msg}`;
  }

  debug(msg) { if (this.level <= 0) console.log(this._fmt('debug', msg)); }
  info(msg)  { if (this.level <= 1) console.log(this._fmt('info', msg)); }
  warn(msg)  { if (this.level <= 2) console.warn(this._fmt('warn', msg)); }
  error(msg) { if (this.level <= 3) console.error(this._fmt('error', msg)); }
  plain(msg) { console.log(msg); }
}

class ProgressBar {
  constructor(total, label = '') {
    this.total = total;
    this.current = 0;
    this.label = label;
    this.start = Date.now();
  }

  tick(item = '') {
    this.current++;
    const pct = ((this.current / this.total) * 100).toFixed(0);
    const elapsed = ((Date.now() - this.start) / 1000).toFixed(0);
    const pad = String(this.current).padStart(String(this.total).length, ' ');
    process.stdout.write(`\r  ${this.label}[${pad}/${this.total}] ${pct}% ${elapsed}s ${item.substring(0, 40).padEnd(40)}`);
    if (this.current >= this.total) process.stdout.write('\n');
  }

  done() {
    const elapsed = ((Date.now() - this.start) / 1000).toFixed(1);
    process.stdout.write(`\n  ${this.label}Done: ${this.total} items in ${elapsed}s\n`);
  }
}

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

function padNum(n, width = 3) {
  if (n == null || n === '') return '???';
  const s = String(n);
  // Handle decimal chapter numbers like 58.5
  if (s.includes('.')) {
    const [intPart, decPart] = s.split('.');
    return intPart.padStart(width, '0') + '.' + decPart;
  }
  return s.padStart(width, '0');
}

function safeChapterName(chapter) {
  if (chapter.name != null) return chapter.name;
  // Fallback: use order or id
  if (chapter.order != null) return chapter.order;
  return chapter.id;
}

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const [key, val] = arg.slice(2).split('=');
      args[key] = val === undefined ? true : val;
    } else {
      args._.push(arg);
    }
  }
  return args;
}

function formatBytes(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / 1024 / 1024).toFixed(1) + ' MB';
}

module.exports = { Logger, ProgressBar, ensureDir, sleep, padNum, safeChapterName, parseArgs, formatBytes };
