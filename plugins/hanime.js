export const meta = {
  id: 'hanime',
  name: 'Hanime1',
  version: '1.0.2',
  protocol: 1,
  description: 'Hanime1：分类、搜索、详情与直链播放。',
  author: 'community',
  kind: 'source',
  mature: true,
  linkDomains: ['hanime1.me', 'hanimeone.me'],
  defaultHeaders: {
    Referer: 'https://hanimeone.me/',
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  },
  timeouts: { read: 20, playback: 30 },
};

const SITE = 'https://hanimeone.me';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

export default function (hg) {
  function origin() {
    const cur = hg.endpoint && hg.endpoint.current;
    if (cur && typeof cur.url === 'string' && cur.url) return cur.url.replace(/\/$/, '');
    return SITE;
  }

  function headers() {
    return { 'User-Agent': UA, Referer: origin() + '/' };
  }

  function fail(code, message, extra) {
    throw new hg.PluginError(code, message, extra);
  }

  async function fetchHtml(url, ctx) {
    const res = await hg.http.fetch({
      url,
      headers: headers(),
      responseType: 'text',
      timeoutMs: 15000,
      retry: 1,
      maxBytes: 8 * 1024 * 1024,
      signal: ctx && ctx.signal,
    });
    if (!res.ok) fail('UPSTREAM_ERROR', '页面暂时不可用（HTTP ' + res.status + '）');
    return res.data;
  }

  function absUrl(href) {
    if (!href) return '';
    if (/^https?:\/\//i.test(href)) return href;
    if (href.startsWith('//')) return 'https:' + href;
    const o = origin();
    return href.startsWith('/') ? o + href : o + '/' + href;
  }

  function pageOf(cursor) {
    const n = parseInt(cursor || '1', 10);
    return Number.isFinite(n) && n > 0 ? n : 1;
  }

  function isWatchLink(href) {
    return /\/watch\?v=\d+/i.test(String(href || ''));
  }

  function cardOf(el) {
    const a = el.first('a.video-link') || el.first('a');
    const href = (a && a.attr('href')) || el.attr('href');
    if (!isWatchLink(href)) return null;
    const titleEl = el.first('.title') || el.first('.home-rows-videos-title') || el.first('.card-mobile-title');
    let title = titleEl ? titleEl.text().replace(/\s+/g, ' ').trim() : '';
    if (!title) title = String(el.attr('title') || (a && a.attr('title')) || '').replace(/\s+/g, ' ').trim();
    if (!title) return null;
    const img = el.first('img.main-thumb') || el.first('img');
    const cover = img && (img.attr('data-src') || img.attr('src'));
    const item = { id: absUrl(href), title, type: 'anime' };
    if (cover && /^https?:\/\//i.test(cover)) item.cover = cover;
    return item;
  }

  function parseCards(html) {
    const doc = hg.html.parse(html);
    const items = [];
    const seen = {};
    let nodes = doc.select('.video-item-container');
    if (!nodes.length) nodes = doc.select('.home-rows-videos-wrapper > a');
    if (!nodes.length) nodes = doc.select('.home-rows-videos-wrapper a.video-link');
    if (!nodes.length) nodes = doc.select('a.video-link');
    for (let i = 0; i < nodes.length; i++) {
      const item = cardOf(nodes[i]);
      if (!item || seen[item.id]) continue;
      seen[item.id] = true;
      items.push(item);
    }
    return items;
  }

  async function loadTabs(ctx) {
    const html = await fetchHtml(origin() + '/', ctx);
    const doc = hg.html.parse(html);
    const links = doc.select('#main-nav-home > a.nav-item');
    const items = [];
    for (let i = 0; i < links.length; i++) {
      const name = links[i].text().trim();
      const href = links[i].attr('href');
      if (!name || !href) continue;
      if (name.indexOf('新番預告') >= 0 || name.indexOf('H漫畫') >= 0) continue;
      const url = absUrl(href);
      if (!/^https?:\/\/([a-z0-9-]+\.)?(hanime1\.me|hanimeone\.me)\//i.test(url)) continue;
      items.push({ id: url, label: name });
    }
    return items.length ? items : [{ id: origin() + '/', label: '首页' }];
  }

  function guessFormat(url) {
    if (/\.m3u8(\?|$)/i.test(url)) return 'hls';
    return 'progressive';
  }

  function collectSources(html) {
    const found = [];
    const re = /<source\b[^>]*>/gi;
    let m;
    while ((m = re.exec(html))) {
      const tag = m[0];
      const src = (tag.match(/\bsrc\s*=\s*"([^"]+)"/i) || [])[1];
      if (!src) continue;
      const size = parseInt((tag.match(/\bsize\s*=\s*"(\d+)"/i) || [])[1] || '0', 10) || 0;
      found.push({ url: src.replace(/&amp;/g, '&'), size });
    }
    if (!found.length) {
      const pre = html.match(/<link\b[^>]*\bas\s*=\s*"video"[^>]*\bhref\s*=\s*"([^"]+)"/i);
      if (pre) found.push({ url: pre[1].replace(/&amp;/g, '&'), size: 720 });
    }
    if (!found.length) {
      const legacy = html.match(/contentUrl"\s*:\s*"(.*?)"/);
      if (legacy) found.push({ url: legacy[1].replace(/&amp;/g, '&'), size: 0 });
    }
    return found;
  }

  return {
    endpoints: {
      list() {
        return [
          { id: 'mirror', label: '镜像 hanimeone.me', url: 'https://hanimeone.me' },
          { id: 'main', label: '主站 hanime1.me', url: 'https://hanime1.me' },
        ];
      },
    },

    home: {
      async getSections(params, ctx) {
        const html = await fetchHtml(origin() + '/', ctx);
        return { items: [{ id: 'latest', title: '最新', layout: 'grid', items: parseCards(html).slice(0, 40) }], next: null };
      },
    },

    catalog: {
      async getCategories(params, ctx) {
        return loadTabs(ctx);
      },
      async list(params, ctx) {
        const cat = (params && params.categoryId) || origin() + '/';
        const page = pageOf(params && params.cursor);
        let url = absUrl(cat);
        if (page > 1) url += (url.indexOf('?') >= 0 ? '&' : '?') + 'page=' + page;
        const html = await fetchHtml(url, ctx);
        const items = parseCards(html);
        return { items, next: items.length ? String(page + 1) : null };
      },
    },

    search: {
      async search(params, ctx) {
        const q = params && params.query ? String(params.query).trim() : '';
        if (!q) return { items: [], next: null };
        const page = pageOf(params && params.cursor);
        const html = await fetchHtml(origin() + '/search?query=' + encodeURIComponent(q) + '&page=' + page, ctx);
        const items = parseCards(html);
        return { items, next: items.length ? String(page + 1) : null };
      },
    },

    media: {
      async getDetail(params, ctx) {
        const id = params && params.id;
        if (!id) fail('INVALID_ARGUMENT', '缺少作品 ID');
        const html = await fetchHtml(absUrl(id), ctx);
        const doc = hg.html.parse(html);
        const titleEl = doc.first('h3') || doc.first('h1') || doc.first('.video-description-panel h3');
        const title = titleEl ? titleEl.text().replace(/\s+/g, ' ').trim() : String(id);
        const img = doc.first('video') || doc.first('.video-player img');
        const cover = img && (img.attr('poster') || img.attr('src'));
        const detail = {
          id: absUrl(id),
          title,
          type: 'anime',
          playlists: [{
            id: 'main',
            label: '默认',
            episodes: [{ id: absUrl(id), index: 1, episodeNumber: 1, label: '播放' }],
          }],
        };
        if (cover && /^https?:\/\//i.test(cover)) detail.cover = cover;
        return detail;
      },

      async resolvePlayback(params, ctx) {
        const episodeId = params && params.episodeId;
        if (!episodeId) fail('INVALID_ARGUMENT', '缺少分集 ID');
        const pageUrl = absUrl(episodeId);
        const html = await fetchHtml(pageUrl, ctx);
        const found = collectSources(html);
        if (!found.length) fail('UPSTREAM_CHANGED', '未解析到播放地址');
        found.sort(function (x, y) { return y.size - x.size; });
        const seen = {};
        const streams = [];
        for (let i = 0; i < found.length && streams.length < 8; i++) {
          const s = found[i];
          if (!s.url || seen[s.url]) continue;
          seen[s.url] = true;
          streams.push({
            url: s.url,
            kind: 'media',
            format: guessFormat(s.url),
            label: s.size ? s.size + 'p' : '默认',
            headers: headers(),
          });
        }
        if (!streams.length) fail('UPSTREAM_CHANGED', '未解析到播放地址');
        return { streams };
      },
    },
  };
}
