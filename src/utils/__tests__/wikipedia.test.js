/**
 * (#81) wikipedia / wikidata タグの解釈と、Wikipedia 概要の取得テスト
 *  - parseWikipediaTag: 言語コードあり／なし、空白、不正なプレフィックス
 *  - wikipediaArticleUrl: 空白 → `_`、URL エンコード
 *  - parseWikidataTag: 単独／`;` 区切りの複数／不正値
 *  - fetchWikipediaSummary: fetch をモックし、正常系（概要＋画像）、
 *    記事なし、取得失敗、メモリキャッシュ を検証
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  parseWikipediaTag,
  wikipediaArticleUrl,
  parseWikidataTag,
  wikidataUrl,
  fetchWikipediaSummary,
  clearWikipediaCache
} from '../wikipedia'

// ---------- fetch モック ----------
function mockResponse({ status = 200, ok = status < 400, body = {} }) {
  return {
    status,
    ok,
    headers: { get: () => null },
    json: async () => body
  }
}

function apiBody({ missing = false, extract = null, thumbnail = null }) {
  const page = { pageid: 1, titles: 'test' }
  if (missing) {
    page.missing = ''
  } else {
    if (extract) page.extract = extract
    if (thumbnail) page.thumbnail = { source: thumbnail }
  }
  return { query: { pages: { 1: page } } }
}

// ---------- テスト ----------

describe('parseWikipediaTag', () => {
  it('言語コード付きタグを言語と記事名に分割する', () => {
    expect(parseWikipediaTag('ja:清水寺')).toEqual({ lang: 'ja', title: '清水寺' })
    expect(parseWikipediaTag('en:Kiyomizu-dera')).toEqual({ lang: 'en', title: 'Kiyomizu-dera' })
    expect(parseWikipediaTag('zh:清水寺')).toEqual({ lang: 'zh', title: '清水寺' })
  })

  it('言語コードが英字でない（例: 記事名に:を含む）場合は日本語版・タグ全体を記事名とする', () => {
    // '清水寺:本堂' → 前半が言語コードではないので全体が記事名
    expect(parseWikipediaTag('清水寺:本堂')).toEqual({ lang: 'ja', title: '清水寺:本堂' })
    // 2〜3文字以外の英字プレフィックスも言語コードとみなさない
    expect(parseWikipediaTag('abcdef:foo')).toEqual({ lang: 'ja', title: 'abcdef:foo' })
  })

  it('言語コードのみ（記事名が空）の場合は null', () => {
    expect(parseWikipediaTag('ja:')).toBeNull()
  })

  it('未登録・空文字・非文字列は null', () => {
    expect(parseWikipediaTag(undefined)).toBeNull()
    expect(parseWikipediaTag(null)).toBeNull()
    expect(parseWikipediaTag('')).toBeNull()
    expect(parseWikipediaTag('   ')).toBeNull()
    expect(parseWikipediaTag(42)).toBeNull()
  })

  it('前後の空白を除去する', () => {
    expect(parseWikipediaTag('  ja:清水寺  ')).toEqual({ lang: 'ja', title: '清水寺' })
  })
})

describe('wikipediaArticleUrl', () => {
  it('記事名を URL エンコードして記事ページ URL を返す', () => {
    expect(wikipediaArticleUrl({ lang: 'ja', title: '清水寺' }))
      .toBe('https://ja.wikipedia.org/wiki/%E6%B8%85%E6%B0%B4%E5%AF%BA')
    expect(wikipediaArticleUrl({ lang: 'en', title: 'Kiyomizu-dera' }))
      .toBe('https://en.wikipedia.org/wiki/Kiyomizu-dera')
  })

  it('記事名の空白は _ に変換する', () => {
    expect(wikipediaArticleUrl({ lang: 'ja', title: '清水 寺' }))
      .toBe('https://ja.wikipedia.org/wiki/%E6%B8%85%E6%B0%B4_%E5%AF%BA')
  })
})

describe('parseWikidataTag', () => {
  it('単独の QID を取り出す', () => {
    expect(parseWikidataTag('Q42')).toBe('Q42')
  })

  it('; 区切りの複数から先頭の有効なものを使う', () => {
    expect(parseWikidataTag('Q42;Q123')).toBe('Q42')
    expect(parseWikidataTag('invalid;Q123')).toBe('Q123')
  })

  it('前後の空白を許容する', () => {
    expect(parseWikidataTag(' Q42 ')).toBe('Q42')
  })

  it('有効な ID が無い場合は null', () => {
    expect(parseWikidataTag('abc')).toBeNull()
    expect(parseWikidataTag('Q12a;xyz')).toBeNull()
    expect(parseWikidataTag('')).toBeNull()
    expect(parseWikidataTag(undefined)).toBeNull()
    expect(parseWikidataTag(null)).toBeNull()
    expect(parseWikidataTag(42)).toBeNull()
  })
})

describe('wikidataUrl', () => {
  it('QID から Wikidata 項目ページの URL を返す', () => {
    expect(wikidataUrl('Q42')).toBe('https://www.wikidata.org/wiki/Q42')
  })
})

describe('fetchWikipediaSummary', () => {
  const fetchSpy = vi.fn()

  beforeEach(() => {
    clearWikipediaCache()
    fetchSpy.mockReset()
    vi.stubGlobal('fetch', fetchSpy)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('正常系: 冒頭文とサムネイルを返す（API URL は言語版・記事名が正しい）', async () => {
    fetchSpy.mockResolvedValue(mockResponse({
      body: apiBody({ extract: '清水寺は京都にある寺院です。', thumbnail: 'https://upload.wikimedia.org/thumb/x.jpg' })
    }))

    const result = await fetchWikipediaSummary('ja', '清水寺')
    expect(result).toEqual({
      extract: '清水寺は京都にある寺院です。',
      thumbnail: 'https://upload.wikimedia.org/thumb/x.jpg',
      pageUrl: 'https://ja.wikipedia.org/wiki/%E6%B8%85%E6%B0%B4%E5%AF%BA'
    })

    // API URL の検証
    const url = fetchSpy.mock.calls[0][0]
    expect(url).toContain('https://ja.wikipedia.org/w/api.php?action=query')
    expect(url).toContain('prop=extracts|pageimages')
    expect(url).toContain('exintro=1')
    expect(url).toContain('piprop=thumbnail')
    expect(url).toContain('origin=*')
    expect(url).toContain(`titles=${encodeURIComponent('清水寺')}`)
  })

  it('画像が無い記事では extract のみ（thumbnail は null）', async () => {
    fetchSpy.mockResolvedValue(mockResponse({
      body: apiBody({ extract: '文章のみ' })
    }))
    const result = await fetchWikipediaSummary('en', 'Foo')
    expect(result).toEqual({
      extract: '文章のみ',
      thumbnail: null,
      pageUrl: 'https://en.wikipedia.org/wiki/Foo'
    })
  })

  it('記事なし（missing）の場合は null', async () => {
    fetchSpy.mockResolvedValue(mockResponse({ body: apiBody({ missing: true }) }))
    const result = await fetchWikipediaSummary('ja', '存在しない記事')
    expect(result).toBeNull()
  })

  it('missing が空文字でも概要や画像を表示しない', async () => {
    fetchSpy.mockResolvedValue(mockResponse({ body: {
      query: { pages: { '-1': { missing: '', extract: '無効な概要', thumbnail: { source: 'https://example.org/a.jpg' } } } }
    } }))
    expect(await fetchWikipediaSummary('ja', '不存在')).toBeNull()
  })

  it('画像だけで概要がない場合は null', async () => {
    fetchSpy.mockResolvedValue(mockResponse({ body: apiBody({ thumbnail: 'https://example.org/a.jpg' }) }))
    expect(await fetchWikipediaSummary('ja', '画像のみ')).toBeNull()
  })

  it('extract も thumbnail も無い場合は null', async () => {
    fetchSpy.mockResolvedValue(mockResponse({ body: apiBody({}) }))
    const result = await fetchWikipediaSummary('ja', '空の記事')
    expect(result).toBeNull()
  })

  it('HTTP エラー（非 ok）の場合は null（エラーは出さない）', async () => {
    fetchSpy.mockResolvedValue(mockResponse({ status: 404, ok: false, body: {} }))
    const result = await fetchWikipediaSummary('ja', '清水寺')
    expect(result).toBeNull()
  })

  it('ネットワーク失敗（fetch が reject）の場合は null', async () => {
    fetchSpy.mockRejectedValue(new TypeError('network error'))
    const result = await fetchWikipediaSummary('ja', '清水寺')
    expect(result).toBeNull()
  })

  it('同一記事の2回目の取得はメモリキャッシュを使い、fetch を再実行しない', async () => {
    fetchSpy.mockResolvedValue(mockResponse({
      body: apiBody({ extract: 'キャッシュされた文章' })
    }))
    const first = await fetchWikipediaSummary('ja', '清水寺')
    expect(first.extract).toBe('キャッシュされた文章')

    // 2回目は別の内容が返るようモックを変更してもキャッシュが優先される
    fetchSpy.mockResolvedValue(mockResponse({
      body: apiBody({ extract: '新しい文章' })
    }))
    const second = await fetchWikipediaSummary('ja', '清水寺')
    expect(second).toEqual(first)
    expect(fetchSpy).toHaveBeenCalledTimes(1)

    // 別の記事（別言語）はキャッシュにヒットしない
    await fetchWikipediaSummary('en', 'Kiyomizu-dera')
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })
})
