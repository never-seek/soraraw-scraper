// soraraw-scraper/config.js
// Site constants and default configuration

module.exports = {
  // Domain endpoints
  site: {
    main: 'https://soraraw.net',
    mirror: 'https://soraraw.com',
    api: 'https://api1.miraraw.top',
    imageApi: 'https://api.mangarawgo.site',
    thumbnail: 'https://i.mangarawgo.top',
  },

  // Image CDN servers
  servers: {
    B: (chId) => `https://lh${(chId % 4) + 1}.rawcontent.top`,
    D: 'https://lh3.googleusercontent.com',
    T: 'https://p21-ad-sg.ibyteimg.com',
    P: 'https://lh3.googleusercontent.com',
  },

  // Encryption keys
  crypto: {
    xorKey: '/fuCkYou!!!',
    fixedKey: '202508055d0db38bae2e86cc41649f90',
  },

  // Download defaults
  download: {
    concurrency: 4,
    retries: 3,
    retryRounds: 5,
    delayBetweenChapter: 500,
    delayBetweenImage: 100,
    delayBetweenRetryRound: 2000,
    minImageBytes: 200,
    timeout: 30000,
  },

  // Stitch defaults
  stitch: {
    maxHeight: 60000,  // JPEG limit ~65535
    quality: 90,
    background: { r: 255, g: 255, b: 255 },
  },

  // User-Agent
  ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',

  // Next.js buildId (auto-fetched if null)
  buildId: null,
};
