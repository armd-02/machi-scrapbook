// @vitest-environment jsdom
/**
 * facilityPhotoPins: 地図上の丸写真ピン用ヘルパーの単体テスト。
 *
 * - hasPhotoSource: wikimedia_commons（誤字 wikimedic_commons も）/
 *   wikidata / wikipedia のいずれかを持つピンだけを対象にする判定
 * - resolvePhotoUrl: photoSources（施设定場カードと同じ出典順・フォールバック）
 *   から最初の有効なURLを取り出し、key 単位で Promise をキャッシュする
 * - circularPhotoImageData: 中央正方形の cover クロップ＋円形クリップで
 *   ImageData を作る。canvas 2D が使えない環境では null
 *   （呼び出し側は null を種別アイコンへのフォールバックとして扱う）
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  hasPhotoSource,
  resolvePhotoUrl,
  clearPhotoUrlCache,
  circularPhotoImageData,
} from '../facilityPhotoPins'

const PHOTO_URL = 'https://upload.wikimedia.org/wikipedia/commons/thumb/x/60/Cafe.jpg/330px-Cafe.jpg'

// Commons imageinfo レスポンス（mediaPhoto が成功する形）
function commonsOk(artist = 'Test Artist') {
  return {
    ok: true,
    json: async () => ({
      query: {
        pages: [{
          imageinfo: [{
            thumburl: PHOTO_URL,
            descriptionurl: 'https://commons.wikimedia.org/wiki/File:Cafe.jpg',
            extmetadata: {
              Artist: { value: artist },
              LicenseShortName: { value: 'CC BY-SA 4.0' },
              LicenseUrl: { value: 'https://creativecommons.org/licenses/by-sa/4.0' },
            },
          }],
        }],
      },
    }),
  }
}

beforeEach(() => {
  clearPhotoUrlCache()
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('hasPhotoSource', () => {
  it('image タグ（URL・File: 表記）を写真の取得元にしない', () => {
    expect(hasPhotoSource({ image: PHOTO_URL })).toBe(false)
    expect(hasPhotoSource({ image: 'File:Cafe.jpg' })).toBe(false)
  })

  it('wikimedia_commons タグを持つ（誤字 wikimedic_commons も許容）', () => {
    expect(hasPhotoSource({ wikimedia_commons: 'File:Cafe.jpg' })).toBe(true)
    expect(hasPhotoSource({ wikimedic_commons: 'File:Cafe.jpg' })).toBe(true)
  })

  it('wikidata タグ（Q番号）を持つ', () => {
    expect(hasPhotoSource({ wikidata: 'Q42' })).toBe(true)
    expect(hasPhotoSource({ wikidata: 'foo;Q42' })).toBe(true)
  })

  it('wikipedia タグを持つ', () => {
    expect(hasPhotoSource({ wikipedia: 'ja:大阪' })).toBe(true)
  })

  it('いずれも持たなければ false', () => {
    expect(hasPhotoSource({})).toBe(false)
    expect(hasPhotoSource(undefined)).toBe(false)
    expect(hasPhotoSource({ amenity: 'cafe', name: 'カフェ' })).toBe(false)
    expect(hasPhotoSource({ image: '   ', wikimedia_commons: '' })).toBe(false)
    expect(hasPhotoSource({ wikidata: 'not-a-qid' })).toBe(false)
  })
})

describe('resolvePhotoUrl', () => {
  it('image タグだけなら通信せず null を返す', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    const url = await resolvePhotoUrl('node/1', { image: PHOTO_URL })
    expect(url).toBeNull()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('image を無視して Commons の URL を採用する', async () => {
    const url = await resolvePhotoUrl('node/2', {
      image: 'https://photos.app.goo.gl/RS3g1pjQs7S1mogr9',
      wikimedia_commons: PHOTO_URL,
    })
    expect(url).toBe(PHOTO_URL)
  })

  // 注: facilityPhotos のモジュール内ファイルキャッシュは clearPhotoUrlCache
  // ではクリアされないため、テストごとに別の File タイトルを使う。
  it('wikimedia_commons の File: は Commons API 解決後にURLを返す', async () => {
    const fetchSpy = vi.fn(async () => commonsOk())
    vi.stubGlobal('fetch', fetchSpy)
    const url = await resolvePhotoUrl('node/3', { wikimedia_commons: 'File:Cafe3.jpg' })
    expect(url).toBe(PHOTO_URL)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('wikidata P18 → Commons imageinfo の順に解決する', async () => {
    const fetchSpy = vi.fn(async (input) => {
      const u = String(input)
      if (u.includes('www.wikidata.org')) {
        return {
          ok: true,
          json: async () => ({
            claims: {
              P18: [{
                rank: 'normal',
                mainsnak: { datavalue: { value: 'CafeQ42.jpg' } },
              }],
            },
          }),
        }
      }
      return commonsOk()
    })
    vi.stubGlobal('fetch', fetchSpy)
    const url = await resolvePhotoUrl('node/4', { wikidata: 'Q42' })
    expect(url).toBe(PHOTO_URL)
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })

  it('すべての source が失敗したら null を返し、再呼び出しでも通信しない（キャッシュ）', async () => {
    const fetchSpy = vi.fn(async () => ({ ok: false, status: 500 }))
    vi.stubGlobal('fetch', fetchSpy)
    const first = await resolvePhotoUrl('node/5', { wikimedia_commons: 'File:Cafe5.jpg' })
    expect(first).toBe(null)
    const second = await resolvePhotoUrl('node/5', { wikimedia_commons: 'File:Cafe5.jpg' })
    expect(second).toBe(null)
    // 失敗結果もキャッシュされ、2回目は通信しない
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('成功した解決も key 単位でキャッシュされる（2回目は通信しない）', async () => {
    const fetchSpy = vi.fn(async () => commonsOk())
    vi.stubGlobal('fetch', fetchSpy)
    const a = await resolvePhotoUrl('node/6', { wikimedia_commons: 'File:Cafe6.jpg' })
    const b = await resolvePhotoUrl('node/6', { wikimedia_commons: 'File:Cafe6.jpg' })
    expect(a).toBe(PHOTO_URL)
    expect(b).toBe(PHOTO_URL)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('clearPhotoUrlCache 後は再度通信する', async () => {
    const fetchSpy = vi.fn(async () => ({ ok: false, status: 500 }))
    vi.stubGlobal('fetch', fetchSpy)
    await resolvePhotoUrl('node/7', { wikimedia_commons: 'File:Cafe7.jpg' })
    clearPhotoUrlCache()
    await resolvePhotoUrl('node/7', { wikimedia_commons: 'File:Cafe7.jpg' })
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })

  it('photo source が無い施設は null', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    expect(await resolvePhotoUrl('node/8', { amenity: 'cafe' })).toBe(null)
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})

describe('circularPhotoImageData', () => {
  // 偽の canvas 2D コンテキスト（描画呼び出しを記録する）
  function fakeCtx() {
    const calls = []
    return {
      calls,
      save: () => calls.push(['save']),
      beginPath: () => calls.push(['beginPath']),
      arc: (...a) => calls.push(['arc', ...a]),
      clip: () => calls.push(['clip']),
      restore: () => calls.push(['restore']),
      drawImage: (...a) => calls.push(['drawImage', ...a]),
      getImageData: (x, y, w, h) => {
        calls.push(['getImageData', x, y, w, h])
        return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }
      },
    }
  }

  it('画像がなければ null', () => {
    expect(circularPhotoImageData(null)).toBe(null)
    expect(circularPhotoImageData(undefined)).toBe(null)
  })

  it('canvas 2D コンテキストが取得できない環境（jsdom 等）では null', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    const result = circularPhotoImageData({ width: 100, height: 100 }, { size: 64, pixelRatio: 2 })
    expect(result).toBe(null)
  })

  it('正方形画像: 全面を cover クロップし円形クリップして ImageData を返す', () => {
    const ctx = fakeCtx()
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx)
    const image = { width: 200, height: 200 }
    const result = circularPhotoImageData(image, { size: 64, pixelRatio: 2 })
    expect(result).not.toBe(null)
    expect(result.width).toBe(128) // size × pixelRatio
    expect(result.height).toBe(128)
    // 円クリップの半径は px/2
    expect(ctx.calls).toContainEqual(['arc', 64, 64, 64, 0, Math.PI * 2])
    // drawImage は引数9個（image, sx, sy, sw, sh, dx, dy, dw, dh）
    const draw = ctx.calls.find((c) => c[0] === 'drawImage')
    expect(draw).toHaveLength(10)
    // 正方形画像は全面クロップ（sx=sy=0, sw=sh=200）で px 四方に描画
    expect(draw.slice(2)).toEqual([0, 0, 200, 200, 0, 0, 128, 128])
  })

  it('横長画像: 高さを基準に左右を均等にクロップする（cover）', () => {
    const ctx = fakeCtx()
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx)
    const image = { width: 400, height: 100 }
    circularPhotoImageData(image, { size: 64, pixelRatio: 1 })
    const draw = ctx.calls.find((c) => c[0] === 'drawImage')
    // 中心正方形クロップ: side=min(400,100)=100, srcX=(400-100)/2=150, srcY=0
    expect(draw.slice(2)).toEqual([150, 0, 100, 100, 0, 0, 64, 64])
  })

  it('縦長画像: 高さを基準に上下を均等にクロップする（cover）', () => {
    const ctx = fakeCtx()
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx)
    const image = { width: 100, height: 400 }
    circularPhotoImageData(image, { size: 64, pixelRatio: 1 })
    const draw = ctx.calls.find((c) => c[0] === 'drawImage')
    // 中心正方形クロップ: side=min(100,400)=100, srcX=0, srcY=(400-100)/2=150
    expect(draw.slice(2)).toEqual([0, 150, 100, 100, 0, 0, 64, 64])
  })
})