/**
 * (#81) OSM タグの wikipedia / wikidata を解釈し、
 * Wikipedia 記事の概要・画像を取得するユーティリティ
 *
 * - `wikipedia` タグ: 形式は `言語コード:記事名`（例 `ja:清水寺`）。
 *   最初の `:` で分割し、前半が言語コード（2〜3文字の英字）ならその言語版、
 *   そうでなければ日本語版として扱い、タグ全体を記事名とする。
 * - `wikidata` タグ: 値から Q+数字 の ID を取り出す。`;` 区切りで複数ある
 *   場合は先頭の有効なものを使う。`brand:wikidata` は対象外。
 */

// 言語コード: 2〜3文字の英字
const LANG_CODE_RE = /^[a-z]{2,3}$/i

/**
 * wikipedia タグを解釈する。
 * @param {string|undefined|null} tag 例: 'ja:清水寺' / 'en:Kiyomizu-dera' / '清水寺'
 * @returns {{ lang: string, title: string }|null} 記事名が得られない場合は null
 */
export function parseWikipediaTag(tag) {
  if (typeof tag !== 'string' || !tag.trim()) return null
  const value = tag.trim()
  const idx = value.indexOf(':')
  let lang = 'ja'
  let title = value
  if (idx > 0) {
    const prefix = value.slice(0, idx)
    if (LANG_CODE_RE.test(prefix)) {
      lang = prefix.toLowerCase()
      title = value.slice(idx + 1).trim()
    }
  }
  if (!title) return null
  return { lang, title }
}

/**
 * Wikipedia 記事ページの URL を組み立てる。
 * 記事名の空白は `_` に変換し、URL エンコードする。
 * @param {{ lang: string, title: string }} ref parseWikipediaTag の戻り値
 * @returns {string} 例: https://ja.wikipedia.org/wiki/%E6%B8%85%E6%B0%B4%E5%AF%BA
 */
export function wikipediaArticleUrl({ lang, title }) {
  const encoded = encodeURIComponent(title.replace(/ /g, '_'))
  return `https://${lang}.wikipedia.org/wiki/${encoded}`
}

/**
 * wikidata タグから QID を取り出す。
 * `;` 区切りで複数ある場合は、先頭から見て最初に有効（Q+数字）なものを使う。
 * @param {string|undefined|null} tag 例: 'Q42' / 'Q42;Q123' / 'invalid;Q123'
 * @returns {string|null} 例: 'Q42'。有効な ID が無い場合は null
 */
export function parseWikidataTag(tag) {
  if (typeof tag !== 'string') return null
  for (const part of tag.split(';')) {
    const trimmed = part.trim()
    if (/^Q\d+$/.test(trimmed)) return trimmed
  }
  return null
}

/** Wikidata 項目ページの URL */
export function wikidataUrl(qid) {
  return `https://www.wikidata.org/wiki/${qid}`
}

// ============================================================
// Wikipedia 概要の取得（MediaWiki Action API）
// ============================================================

// 同一記事の取得結果をメモリキャッシュ（詳細シートを開いたときだけ取得する）
const summaryCache = new Map()

export function clearWikipediaCache() {
  summaryCache.clear()
}

/**
 * MediaWiki Action API で記事の冒頭文（extracts）とサムネイル（pageimages）を取得する。
 *
 * @param {string} lang 言語コード（例: 'ja'）
 * @param {string} title 記事名（例: '清水寺'）
 * @returns {Promise<{ extract: string|null, thumbnail: string|null, pageUrl: string }|null>}
 *   概要が得られない場合（記事なし・取得失敗・エラー）は null。
 */
export async function fetchWikipediaSummary(lang, title) {
  const key = `${lang}:${title}`
  if (summaryCache.has(key)) return summaryCache.get(key)

  const apiUrl =
    `https://${lang}.wikipedia.org/w/api.php?action=query` +
    `&prop=extracts|pageimages&exintro=1&explaintext=1` +
    `&piprop=thumbnail&pithumbsize=400&format=json&origin=*` +
    `&titles=${encodeURIComponent(title)}`

  let result = null
  try {
    const res = await fetch(apiUrl)
    if (res.ok) {
      const body = await res.json()
      const pages = body?.query?.pages
      const page = pages ? Object.values(pages)[0] : null
      if (page && !Object.hasOwn(page, 'missing')) {
        const extract = typeof page.extract === 'string' && page.extract.trim() ? page.extract : null
        const thumbnail = page.thumbnail?.source || null
        if (extract) {
          result = { extract, thumbnail, pageUrl: wikipediaArticleUrl({ lang, title }) }
        }
      }
    }
  } catch {
    // 取得失敗はエラー表示しない（リンクのみになる）
    result = null
  }

  summaryCache.set(key, result)
  return result
}
