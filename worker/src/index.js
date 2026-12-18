/**
 * (#82) 公開マップOGP差し替え Worker（ピース2/2: Cloudflare Worker 本体）
 *
 * machi-scrapbook.openacrossbase.net の /map/* と /scrapbooks/* への GET で、
 * 元ページ（GitHub Pages）を取得し、HTMLRewriter で og:title / og:description /
 * og:image / og:url / twitter:* を差し替える。
 *
 * 冊子情報は api/ogp.php?action=info（ピース1/2, armd-01 側）から取る。
 * 情報取得の失敗・404 のときは元のHTMLをそのまま返す。
 * それ以外のパス・メソッドは素通し。
 *
 * 純粋関数（判定・URL組立・OGP値の計算）は src/ogp.js に切り出してある
 * （単体テスト worker/src/__tests__/ogp.test.js 参照）。
 */

import {
  buildInfoUrl,
  buildOgpMeta,
  extractOgpParams,
  isRewriteTarget,
} from './ogp.js'

/** 情報 API のレスポンスを Worker 側でキャッシュする秒数（短く取り、更新をすぐ反映） */
const INFO_CACHE_TTL_SECONDS = 300

/**
 * HTMLRewriter の meta ハンドラ。content 属性を差し替える。
 * 差し替える値が無い（null/空）ときは触らない。
 */
class MetaContentSetter {
  constructor(content) {
    this.content = content
  }

  element(element) {
    if (typeof this.content === 'string' && this.content !== '') {
      element.setAttribute('content', this.content)
    }
  }
}

/** meta セレクタ → content 値の対応表を作る（image が null なら含めない） */
function metaRules(meta) {
  const rules = [
    ['meta[property="og:title"]', meta.title],
    ['meta[property="og:description"]', meta.description],
    ['meta[property="og:url"]', meta.url],
    ['meta[name="twitter:title"]', meta.title],
    ['meta[name="twitter:description"]', meta.description],
  ]
  if (meta.image !== null) {
    rules.push(['meta[property="og:image"]', meta.image])
    rules.push(['meta[name="twitter:image"]', meta.image])
  }
  return rules
}

export default {
  async fetch(request) {
    const url = new URL(request.url)

    // 対象外（メソッド・パス）は素通し
    if (!isRewriteTarget({ method: request.method, pathname: url.pathname })) {
      return fetch(request)
    }

    const { userid, bookKey } = extractOgpParams(url)

    // 冊子情報を取る（失敗・404・不正な応答は元のHTMLをそのまま返す）
    let info = null
    try {
      const infoRes = await fetch(buildInfoUrl(userid, bookKey), {
        cf: { cacheTtl: INFO_CACHE_TTL_SECONDS },
      })
      if (infoRes.ok) {
        const parsed = await infoRes.json()
        if (parsed !== null && typeof parsed === 'object') {
          info = parsed
        }
      }
    } catch {
      info = null
    }
    if (info === null) {
      return fetch(request)
    }

    // 元ページを取得してOGPを差し替える
    const meta = buildOgpMeta(info, url.href)
    const upstream = await fetch(request)
    const rewriter = new HTMLRewriter()
    for (const [selector, content] of metaRules(meta)) {
      rewriter.on(selector, new MetaContentSetter(content))
    }
    return rewriter.transform(upstream)
  },
}