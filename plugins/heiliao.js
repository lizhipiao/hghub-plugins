export const meta = {
  id: 'heiliao',
  name: '黑料资源',
  version: '1.0.1',
  protocol: 1,
  description: '黑料资源：采集接口版（分类、搜索、详情与 HLS 播放）。',
  author: 'community',
  kind: 'source',
  mature: true,
  linkDomains: ['www.heiliaozyapi.com'],
  defaultHeaders: {
    Referer: 'https://www.heiliaozyapi.com/',
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  },
  timeouts: { read: 20, playback: 30 },
  allowInsecureHttp: true,
};

const SITE = 'https://www.heiliaozyapi.com';
const API = '/api.php/provide/vod/';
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

  function pageOf(cursor) {
    const n = parseInt(cursor || '1', 10);
    return Number.isFinite(n) && n > 0 ? n : 1;
  }

  function buildUrl(params) {
    const parts = [];
    for (const k in params) {
      if (!Object.prototype.hasOwnProperty.call(params, k)) continue;
      const v = params[k];
      if (v === undefined || v === null || v === '') continue;
      parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(String(v)));
    }
    return origin() + API + (parts.length ? '?' + parts.join('&') : '');
  }

  async function apiGet(params, ctx) {
    const res = await hg.http.fetch({
      url: buildUrl(params),
      headers: headers(),
      responseType: 'json',
      timeoutMs: 15000,
      retry: 1,
      maxBytes: 8 * 1024 * 1024,
      signal: ctx && ctx.signal,
    });
    if (!res.ok) fail('UPSTREAM_ERROR', '接口暂时不可用（HTTP ' + res.status + '）');
    const data = res.data;
    if (!data || typeof data !== 'object') fail('UPSTREAM_CHANGED', '接口返回格式异常');
    if (data.code && data.code !== 1 && data.code !== '1') fail('UPSTREAM_ERROR', '接口返回错误：' + (data.msg || data.code));
    return data;
  }

  function toItems(data) {
    const list = Array.isArray(data.list) ? data.list : [];
    const items = [];
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      if (!v || v.vod_id === undefined || v.vod_id === null) continue;
      const item = {
        id: String(v.vod_id),
        title: String(v.vod_name || '').trim(),
        type: 'movie',
      };
      if (v.vod_pic) item.cover = String(v.vod_pic);
      const badge = String(v.vod_remarks || v.vod_class || v.type_name || '').trim();
      if (badge) item.badge = badge.slice(0, 10);
      if (item.title) items.push(item);
    }
    return items;
  }

  function fmtDurationMin(sec) {
    const n = parseInt(sec, 10);
    if (!Number.isFinite(n) || n <= 0) return '';
    const m = Math.floor(n / 60);
    const s = n % 60;
    return m + ':' + (s < 10 ? '0' + s : String(s));
  }

  function parseEpisodes(raw) {
    const out = [];
    const groups = String(raw || '').split('$$$');
    const first = groups[0] || '';
    const chunks = first.split('#');
    for (let i = 0; i < chunks.length; i++) {
      const one = chunks[i];
      if (!one) continue;
      const pos = one.indexOf('$');
      let label = pos >= 0 ? one.slice(0, pos) : '';
      let url = pos >= 0 ? one.slice(pos + 1) : one;
      url = url.trim();
      if (!/^https?:\/\//i.test(url)) continue;
      if (!label) label = '播放 ' + (i + 1);
      out.push({
        id: url,
        index: i + 1,
        episodeNumber: i + 1,
        label: label.trim().slice(0, 20),
      });
    }
    return out;
  }

  function guessFormat(url) {
    if (/\.m3u8(\?|$)/i.test(url)) return 'hls';
    return 'progressive';
  }

  return {
    endpoints: { list() { return [{ id: 'main', label: '主站', url: SITE }]; } },

    home: {
      async getSections(params, ctx) {
        const data = await apiGet({ ac: 'list', pg: 1 }, ctx);
        return {
          items: [{ id: 'latest', title: '最新', layout: 'grid', items: toItems(data) }],
          next: null,
        };
      },
    },

    catalog: {
      async getCategories(params, ctx) {
        const data = await apiGet({ ac: 'list', pg: 1 }, ctx);
        const list = Array.isArray(data.class) ? data.class : [];
        const cats = [];
        for (let i = 0; i < list.length; i++) {
          const c = list[i];
          if (!c || c.type_id === undefined || c.type_id === null) continue;
          cats.push({ id: String(c.type_id), label: String(c.type_name || c.type_id) });
        }
        return cats.length ? cats : [{ id: '1', label: '全部' }];
      },
      async list(params, ctx) {
        const t = (params && params.categoryId) || '1';
        const page = pageOf(params && params.cursor);
        const data = await apiGet({ ac: 'videolist', t: t, pg: page }, ctx);
        const items = toItems(data);
        const next = page < (data.pagecount || 0) ? String(page + 1) : null;
        return { items, next };
      },
    },

    search: {
      async search(params, ctx) {
        const q = params && params.query ? String(params.query).trim() : '';
        if (!q) return { items: [], next: null };
        const page = pageOf(params && params.cursor);
        let data;
        try {
          data = await apiGet({ ac: 'videolist', wd: q, pg: page }, ctx);
        } catch (e) {
          // 有些采集站不支持搜索（接口直接返回 "err not serarch"），当作无结果处理
          return { items: [], next: null };
        }
        const items = toItems(data);
        const next = page < (data.pagecount || 0) ? String(page + 1) : null;
        return { items, next };
      },
    },

    media: {
      async getDetail(params, ctx) {
        const id = params && params.id;
        if (!id) fail('INVALID_ARGUMENT', '缺少作品 ID');
        const data = await apiGet({ ac: 'detail', ids: id }, ctx);
        const list = Array.isArray(data.list) ? data.list : [];
        const v = list[0];
        if (!v) fail('UPSTREAM_CHANGED', '未取到作品信息');
        const episodes = parseEpisodes(v.vod_play_url || v.vod_play_url1 || '');
        if (!episodes.length) fail('UPSTREAM_CHANGED', '未解析到播放地址');
        const detail = {
          id: String(v.vod_id || id),
          title: String(v.vod_name || id).trim(),
          type: 'movie',
          playlists: [{ id: 'main', label: '默认', episodes: episodes }],
        };
        if (v.vod_pic) detail.cover = String(v.vod_pic);
        if (v.vod_content) detail.description = String(v.vod_content).replace(/<[^>]+>/g, '').slice(0, 200);
        return detail;
      },

      async resolvePlayback(params, ctx) {
        const episodeId = params && params.episodeId;
        if (!episodeId) fail('INVALID_ARGUMENT', '缺少分集 ID');
        const url = String(episodeId).trim();
        if (!/^https?:\/\//i.test(url)) fail('INVALID_ARGUMENT', '播放地址无效');
        return {
          streams: [{
            url: url,
            kind: 'media',
            format: guessFormat(url),
            headers: headers(),
          }],
        };
      },
    },
  };
}
