<p align="center">
  <img src="https://raw.githubusercontent.com/never-seek/soraraw-scraper/main/assets/logo.png" width="120" alt="logo" />
</p>

<h1 align="center">soraraw-scraper</h1>

<p align="center">
  <strong>soraraw.net 漫画下载工具</strong><br/>
  一键下载 · 自动解密 · 拼图 · 打包
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-1.0.0-blue?style=flat-square" alt="version" />
  <img src="https://img.shields.io/badge/platform-win--x64-lightgrey?style=flat-square" alt="platform" />
  <img src="https://img.shields.io/badge/node-%3E%3D18-green?style=flat-square" alt="node" />
  <img src="https://img.shields.io/github/license/never-seek/soraraw-scraper?style=flat-square" alt="license" />
  <img src="https://img.shields.io/github/stars/never-seek/soraraw-scraper?style=social" alt="stars" />
</p>

---

## ✨ 功能特性

| 功能 | 说明 |
|------|------|
| 🔍 **搜索** | 按关键词搜索 12000+ 部漫画 |
| 📋 **列表浏览** | 热门/最新/分页浏览 |
| 📖 **章节管理** | 查看详情、章节列表、支持小数话数（58.5, 92.5） |
| 🔓 **自动解密** | 两层加密自动解密（XOR + AES-256-CTR） |
| 🖼️ **智能拼图** | 纵向/横向自动拼接，超高自动分段 |
| 📦 **一键打包** | 下载完成自动生成 ZIP |
| 🔄 **断点续传** | `--resume` 跳过已完成章节 |
| 🚀 **多图源降级** | 4 个 CDN 服务器自动切换 |
| ⚡ **并发下载** | 可配置并发数，加速下载 |

## 📥 安装

### 方式一：下载 Release（推荐）

从 [Releases](https://github.com/never-seek/soraraw-scraper/releases) 下载最新版本，解压即用。

```
soraraw-scraper.exe          # 主程序
soraraw.bat                  # 启动器（可选）
```

### 方式二：从源码运行

```bash
git clone https://github.com/never-seek/soraraw-scraper.git
cd soraraw-scraper
npm install
node index.js help
```

## 🚀 快速开始

```bash
# 搜索漫画
soraraw-scraper.exe search "ワンピース"

# 查看漫画信息
soraraw-scraper.exe info ワンピース-raw

# 下载单话
soraraw-scraper.exe chapter カグラバチ-raw 1

# 下载全话 + 拼图 + 打包
soraraw-scraper.exe download カグラバチ-raw

# 下载指定范围 + 断点续传
soraraw-scraper.exe download カグラバチ-raw --from=1 --to=50 --resume
```

## 📖 命令详解

### `search` — 搜索

```bash
soraraw-scraper.exe search "关键词"
```

在 12000+ 部漫画中按名称搜索。

### `list` — 列表

```bash
soraraw-scraper.exe list [--page=N] [--sort=hot|new]
```

| 参数 | 说明 |
|------|------|
| `--page` | 页码（默认 1，每页 30 条） |
| `--sort` | 排序：`hot`（热门）/ `new`（最新） |

### `info` — 详情

```bash
soraraw-scraper.exe info <slug>
```

显示漫画信息和完整章节列表。

### `chapter` — 下载单话

```bash
soraraw-scraper.exe chapter <slug> <话数> [选项]
```

下载单话并拼图，适合测试。

### `download` — 批量下载

```bash
soraraw-scraper.exe download <slug> [选项]
```

| 选项 | 说明 | 默认值 |
|------|------|--------|
| `--from=N` | 起始话 | 1 |
| `--to=N` | 结束话 | 最后 |
| `--output=<dir>` | 输出目录 | `./out/<slug>` |
| `--quality=N` | JPEG 质量 (1-100) | 90 |
| `--concurrency=N` | 并发下载数 | 4 |
| `--server=B\|D\|T\|P` | 首选图源 | B |
| `--no-stitch` | 只下载不拼图 | - |
| `--no-zip` | 不打包 ZIP | - |
| `--resume` | 跳过已完成章节 | - |

## 🗂️ 图源服务器

| 图源 | CDN | 说明 |
|------|-----|------|
| **B** | `lh{1-4}.rawcontent.top` | 默认，最稳定 |
| **D** | `lh3.googleusercontent.com` | Google Drive |
| **T** | `p21-ad-sg.ibyteimg.com` | TikTok CDN |
| **P** | `lh3.googleusercontent.com` | Google Photos |

下载失败时自动按 B → D → T → P 顺序切换。

## 📁 输出结构

```
out/
├── ワンピース/              # 漫画目录
│   ├── 001.jpg             # 第1话拼图
│   ├── 002.jpg             # 第2话拼图
│   ├── 058_01.jpg          # 超高话分段 (part 1)
│   ├── 058_02.jpg          # 超高话分段 (part 2)
│   ├── .uuid_cache.json    # UUID 缓存（加速续传）
│   └── ...
└── ワンピース.zip           # 自动打包
```

## 🔧 技术细节

### 加密解密管线

```
API 响应 {d: "base64url"}
    │
    ▼ Layer 1: XOR
密钥: "/fuCkYou!!!"
    │
    ▼ JSON 解析
[{id, order, b, d?, t?, p?}]
    │
    ▼ Layer 2: AES-256-CTR
密钥: SHA-256("{chapterId}/fuCkYou!!!") 或 chapter.uuid
混淆: "202508055d0db38bae2e86cc41649f90"
    │
    ▼
图片路径: c{chapterId}/{order}_{imageId}.webp
```

### 拼图分段

JPEG 格式高度限制 65535px。当拼接后总高度超过 60000px 时自动分段：

```
001.jpg        → 单段
002_01.jpg     → 分段 1
002_02.jpg     → 分段 2
```

### UUID 获取

章节 UUID 从阅读页 HTML 的 `__NEXT_DATA__` 中提取，支持两种 URL 格式：

- `ch-{order}` — 早期章节
- `ch-id-{chapterId}` — 后期章节

自动从 `chapter.path` 字段判断。

## 🛠️ 开发

```bash
# 安装依赖
npm install

# 运行
node index.js help

# 构建 exe
npm run build
```

### 项目结构

```
soraraw-scraper/
├── index.js          # CLI 入口
├── config.js         # 站点常量 & 默认配置
├── lib/
│   ├── api.js        # 站点 API 封装
│   ├── crypto.js     # XOR + AES 解密管线
│   ├── downloader.js # 并发下载 + 重试 + 降级
│   ├── stitcher.js   # 拼图引擎
│   └── utils.js      # 日志/进度/工具
└── package.json
```

## ⚠️ 注意事项

- 仅供个人学习研究使用
- 请尊重原作者版权
- 下载内容请于 24 小时内删除
- 频繁爬取可能导致 IP 被封

## 📄 License

[MIT](LICENSE)
