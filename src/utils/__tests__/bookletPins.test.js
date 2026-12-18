// @vitest-environment jsdom
/**
 * bookletPins: 冊子ピン（テーマ色の円＋所有者名の頭文字）用ヘルパーの単体テスト。
 *
 * - bookletPinInitial: 所有者名（userid）の最初の1文字。無ければ冊子名の
 *   頭文字、どちらも無ければ ''。サロゲートペア（絵文字など）も1文字として扱う
 * - bookletPinColor: 冊子ポリゴンと同じテーマアクセント色
 * - bookletPinImageData: テーマ色の円＋白い頭文字の ImageData を canvas で作る。
 *   canvas 2D が使えない環境では null（呼び出し側は種別アイコンへフォールバック）
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import { bookletPinInitial, bookletPinColor, bookletPinImageData } from '../bookletPins'
import { BOOK_THEME_ACCENTS } from '../bookThemes'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('bookletPinInitial', () => {
  it('所有者名（userid）の最初の1文字', () => {
    expect(bookletPinInitial({ userid: '作者A', book: '冊子' })).toBe('作')
    expect(bookletPinInitial({ userid: 'saka', book: '冊子' })).toBe('s')
  })

  it('前後の空白は無視する', () => {
    expect(bookletPinInitial({ userid: '  作者A  ' })).toBe('作')
  })

  it('所有者名が無くても冊子名の頭文字にフォールバックする', () => {
    expect(bookletPinInitial({ userid: null, book: '花の冊子' })).toBe('花')
    expect(bookletPinInitial({ userid: '', book: 'book' })).toBe('b')
  })

  it('所有者名・冊子名とも無ければ空文字（単色円）', () => {
    expect(bookletPinInitial({ userid: null, book: null })).toBe('')
    expect(bookletPinInitial({})).toBe('')
    expect(bookletPinInitial(null)).toBe('')
    expect(bookletPinInitial(undefined)).toBe('')
  })

  it('サロゲートペア（絵文字・拡張漢字）も1文字として扱う', () => {
    expect(bookletPinInitial({ userid: '🌸桜名' })).toBe('🌸')
    expect(bookletPinInitial({ userid: '𠀀州' })).toBe('𠀀')
  })
})

describe('bookletPinColor', () => {
  it('テーマごとのアクセント色（ポリゴンと同じ）', () => {
    for (const [theme, accent] of Object.entries(BOOK_THEME_ACCENTS)) {
      expect(bookletPinColor({ theme })).toBe(accent)
    }
  })

  it('テーマ不明・未指定はナチュラル色に落ちる', () => {
    expect(bookletPinColor({ theme: 'unknown' })).toBe(BOOK_THEME_ACCENTS.natural)
    expect(bookletPinColor({})).toBe(BOOK_THEME_ACCENTS.natural)
    expect(bookletPinColor(null)).toBe(BOOK_THEME_ACCENTS.natural)
  })
})

// 呼び出しを記録する偽 canvas 2D コンテキスト
function stubCtx() {
  return {
    calls: [],
    beginPath() { this.calls.push(['beginPath']) },
    arc(...args) { this.calls.push(['arc', ...args]) },
    fill() { this.calls.push(['fill', this.fillStyle]) },
    fillText(text, x, y) { this.calls.push(['fillText', text, x, y, this.fillStyle, this.font, this.textAlign, this.textBaseline]) },
    getImageData(x, y, w, h) { this.calls.push(['getImageData', x, y, w, h]); return { data: new Uint8ClampedArray(w * h * 4), width: w, height: h } },
  }
}

function stubCanvas(ctx) {
  const spy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx)
  return spy
}

describe('bookletPinImageData', () => {
  it('テーマ色の円を全面に描き、頭文字を白太字で中央に描く', () => {
    const ctx = stubCtx()
    stubCanvas(ctx)
    const result = bookletPinImageData('花', { color: '#be5372', size: 64, pixelRatio: 2 })

    const px = 128 // 64 × 2
    expect(ctx.calls).toContainEqual(['beginPath'])
    expect(ctx.calls).toContainEqual(['arc', px / 2, px / 2, px / 2, 0, Math.PI * 2])
    // 円の涂りはテーマ色
    expect(ctx.calls).toContainEqual(['fill', '#be5372'])
    // 頭文字は白・太字・中央揃えで1文字だけ
    expect(ctx.calls).toContainEqual(['fillText', '花', px / 2, px / 2, '#ffffff', expect.any(String), 'center', 'middle'])
    expect(ctx.calls[ctx.calls.length - 1]).toEqual(['getImageData', 0, 0, px, px])
    expect(result).toBeTruthy()
    expect(result.width).toBe(px)
    expect(result.height).toBe(px)
  })

  it('頭文字が無い場合は円だけ（fillText を呼ばない）', () => {
    const ctx = stubCtx()
    stubCanvas(ctx)
    bookletPinImageData('', { color: '#a76821' })
    expect(ctx.calls.some((c) => c[0] === 'fillText')).toBe(false)
    expect(ctx.calls.some((c) => c[0] === 'fill' && c[1] === '#a76821')).toBe(true)
  })

  it('canvas 2D が使えない環境では null', () => {
    stubCanvas(null)
    expect(bookletPinImageData('花')).toBeNull()
  })

  it('描画中に例外が起きたら null', () => {
    const ctx = stubCtx()
    ctx.fill = () => { throw new Error('boom') }
    stubCanvas(ctx)
    expect(bookletPinImageData('花')).toBeNull()
  })

  it('既定値はナチュラル色の名目64px・2倍px', () => {
    const ctx = stubCtx()
    stubCanvas(ctx)
    bookletPinImageData('A')
    expect(ctx.calls).toContainEqual(['fill', '#a76821'])
    expect(ctx.calls[ctx.calls.length - 1]).toEqual(['getImageData', 0, 0, 128, 128])
  })
})