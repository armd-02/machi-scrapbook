import { describe, it, expect } from 'vitest'
import {
  API_BASE,
  absoluteImageUrl,
  buildInfoUrl,
  buildOgpMeta,
  extractOgpParams,
  isRewriteTarget,
} from '../ogp.js'

function makeUrl(href) {
  return new URL(href)
}

describe('isRewriteTarget', () => {
  const get = (href) => ({ method: 'GET', pathname: new URL(href).pathname })

  it('GET の /map/* は対象', () => {
    expect(isRewriteTarget(get('https://example.com/map/'))).toBe(true)
    expect(isRewriteTarget(get('https://example.com/map/?userid=tanaka'))).toBe(true)
    expect(isRewriteTarget(get('https://example.com/map/a/b'))).toBe(true)
  })

  it('GET の /scrapbooks/* は対象', () => {
    expect(isRewriteTarget(get('https://example.com/scrapbooks/'))).toBe(true)
    expect(isRewriteTarget(get('https://example.com/scrapbooks/?userid=tanaka&book_key=abc'))).toBe(true)
  })

  it('GET 以外のメソッドは対象外', () => {
    expect(isRewriteTarget({ method: 'POST', pathname: '/map/' })).toBe(false)
    expect(isRewriteTarget({ method: 'HEAD', pathname: '/scrapbooks/' })).toBe(false)
  })

  it('対象以外のパスは対象外', () => {
    expect(isRewriteTarget(get('https://example.com/'))).toBe(false)
    expect(isRewriteTarget(get('https://example.com/admin/'))).toBe(false)
    expect(isRewriteTarget(get('https://example.com/mapfoo/'))).toBe(false)
    expect(isRewriteTarget(get('https://example.com/scrapbookx/'))).toBe(false)
  })
})

describe('extractOgpParams', () => {
  it('userid と book_key を取り出す', () => {
    const url = makeUrl('https://example.com/map/?userid=tanaka&book_key=abc123')
    expect(extractOgpParams(url)).toEqual({ userid: 'tanaka', bookKey: 'abc123' })
  })

  it('無いパラメータは空文字', () => {
    expect(extractOgpParams(makeUrl('https://example.com/map/')))
      .toEqual({ userid: '', bookKey: '' })
    expect(extractOgpParams(makeUrl('https://example.com/scrapbooks/?userid=tanaka')))
      .toEqual({ userid: 'tanaka', bookKey: '' })
  })

  it('前後の空白を除去する', () => {
    const url = makeUrl('https://example.com/map/?userid=%20tanaka%20')
    expect(extractOgpParams(url).userid).toBe('tanaka')
  })
})

describe('buildInfoUrl', () => {
  it('action=info と userid/book_key を付ける', () => {
    const u = new URL(buildInfoUrl('tanaka', 'abc123'))
    expect(u.origin + u.pathname).toBe(`${API_BASE}/api/ogp.php`)
    expect(u.searchParams.get('action')).toBe('info')
    expect(u.searchParams.get('userid')).toBe('tanaka')
    expect(u.searchParams.get('book_key')).toBe('abc123')
  })

  it('空の引数は付けない', () => {
    const u = new URL(buildInfoUrl('', ''))
    expect(u.searchParams.get('action')).toBe('info')
    expect(u.searchParams.has('userid')).toBe(false)
    expect(u.searchParams.has('book_key')).toBe(false)
  })

  it('userid のみでも book_key は付けない', () => {
    const u = new URL(buildInfoUrl('tanaka', ''))
    expect(u.searchParams.get('userid')).toBe('tanaka')
    expect(u.searchParams.has('book_key')).toBe(false)
  })

  it('URLエンコードされる', () => {
    const u = new URL(buildInfoUrl('tan aka', 'a b/c'))
    expect(u.searchParams.get('userid')).toBe('tan aka')
    expect(u.searchParams.get('book_key')).toBe('a b/c')
  })
})

describe('absoluteImageUrl', () => {
  it('相対パスは API_BASE を付ける', () => {
    expect(absoluteImageUrl('/api/ogp.php?action=image&userid=1'))
      .toBe(`${API_BASE}/api/ogp.php?action=image&userid=1`)
  })

  it('絶対 URL はそのまま', () => {
    expect(absoluteImageUrl('https://example.com/a.png')).toBe('https://example.com/a.png')
  })

  it('不正な値は null', () => {
    expect(absoluteImageUrl(null)).toBeNull()
    expect(absoluteImageUrl('')).toBeNull()
    expect(absoluteImageUrl('api/ogp.php')).toBeNull()
    expect(absoluteImageUrl(123)).toBeNull()
  })
})

describe('buildOgpMeta', () => {
  const pageUrl = 'https://machi-scrapbook.openacrossbase.net/map/?userid=tanaka&book_key=abc'

  it('冊子のとき: 「<冊子名>｜<作者名>さんの公開スクラップマップ」', () => {
    const meta = buildOgpMeta({
      book_name: '商店街ごはん',
      owner_display_name: 'たなか',
      description: '商店街の店まとめ',
      image_url: '/api/ogp.php?action=image&userid=1&book_key=abc',
    }, pageUrl)
    expect(meta.title).toBe('商店街ごはん｜たなかさんの公開スクラップマップ')
    expect(meta.description).toBe('商店街の店まとめ')
    expect(meta.image).toBe(`${API_BASE}/api/ogp.php?action=image&userid=1&book_key=abc`)
    expect(meta.url).toBe(pageUrl)
  })

  it('userid のみのとき: 「<作者名>さんの公開スクラップマップ」', () => {
    const meta = buildOgpMeta({
      owner_display_name: 'たなか',
      book_count: 3,
      image_url: '/api/ogp.php?action=image&userid=1',
    }, pageUrl)
    expect(meta.title).toBe('たなかさんの公開スクラップマップ')
    expect(meta.image).toBe(`${API_BASE}/api/ogp.php?action=image&userid=1`)
  })

  it('引数なしのとき: 「公開スクラップマップ」', () => {
    const meta = buildOgpMeta({ book_count: 10, image_url: '/api/ogp.php?action=image' }, pageUrl)
    expect(meta.title).toBe('公開スクラップマップ')
  })

  it('description が空のときはスコープに応じた既定文にフォールバックする', () => {
    const book = buildOgpMeta({
      book_name: 'ごはん', owner_display_name: 'たなか', description: '  ', image_url: null,
    }, pageUrl)
    expect(book.description).toContain('たなかさん')
    expect(book.description).toContain('「ごはん」')
    expect(book.image).toBeNull()

    const user = buildOgpMeta({ owner_display_name: 'たなか' }, pageUrl)
    expect(user.description).toContain('たなかさん')

    const site = buildOgpMeta({}, pageUrl)
    expect(site.description).toBe('公開スクラップブックに掲載された施設を地図から探せます。')
  })

  it('作者名が空のときは冊子名だけでタイトルを作らない（ userid のみ規則に落ちない）', () => {
    // book_name はあっても owner_display_name が取れない場合は作者名なしの形にする
    const meta = buildOgpMeta({ book_name: 'ごはん' }, pageUrl)
    expect(meta.title).toBe('公開スクラップマップ')
  })

  it('null・不正な応答でも例外を投げず既定値を返す', () => {
    const meta = buildOgpMeta(null, pageUrl)
    expect(meta.title).toBe('公開スクラップマップ')
    expect(meta.image).toBeNull()
    expect(meta.url).toBe(pageUrl)
  })
})