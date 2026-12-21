/**
 * (ピースH) 公開マップのURL生成（src/utils/publicMapUrl.js）
 *
 * 公開マップ（/map/）のURLは userid と、book_key があれば book_key 形式、
 * 無い場合は名前形式（book）の URL を作る。
 *
 * - bookKey があれば &book_key=<bookKey> を付ける（book より優先）
 * - bookKey が無い場合は &book=<name> にフォールバックする
 * - book が null・undefined な場合は book パラメータを付けない
 * - userid が空・メールアドレス形式の場合は null を返す
 */
import { describe, it, expect } from 'vitest'
import { publicMapUrl } from '../publicMapUrl'

const ORIGIN = 'https://machi-scrapbook.openacrossbase.net'
const MAP = `${ORIGIN}/map/?`
const LIST = `${ORIGIN}/scrapbooks/?`

describe('publicMapUrl', () => {
  it('bookKey があれば &book_key= 形式にする', () => {
    const url = publicMapUrl('testuser', { name: '本集', bookKey: 'bk_001' })
    expect(url).toBe(`${MAP}userid=testuser&book_key=bk_001`)
  })

  it('bookKey と name の両方があっても book_key を優先する', () => {
    const url = publicMapUrl('testuser', { name: '本集', bookKey: 'bk_001' })
    expect(url).toBe(`${MAP}userid=testuser&book_key=bk_001`)
    expect(url).not.toContain('book=')
  })

  it('bookKey が無い場合は &book= 形式にフォールバックする', () => {
    const url = publicMapUrl('testuser', { name: '本集' })
    expect(url).toBe(`${MAP}userid=testuser&book=${encodeURIComponent('本集')}`)
  })

  it('book が null な場合は book パラメータを付けない', () => {
    expect(publicMapUrl('testuser', null)).toBe(`${LIST}userid=testuser`)
    expect(publicMapUrl('testuser', undefined)).toBe(`${LIST}userid=testuser`)
  })

  it('bookKey が空文字列・name も空の場合は book パラメータを付けない', () => {
    expect(publicMapUrl('testuser', { name: '', bookKey: '' })).toBe(`${LIST}userid=testuser`)
  })

  it('bookKey に特殊文字があればエンコードされる', () => {
    const url = publicMapUrl('testuser', { name: '本集', bookKey: 'bk/a b' })
    expect(url).toBe(`${MAP}userid=testuser&book_key=${encodeURIComponent('bk/a b')}`)
  })

  it('book の名前（特殊文字）にはエンコードされる', () => {
    const url = publicMapUrl('testuser', { name: '本集 & 散歩' })
    expect(url).toBe(`${MAP}userid=testuser&book=${encodeURIComponent('本集 & 散歩')}`)
  })

  it('userid の特殊文字にはエンコードされる', () => {
    expect(publicMapUrl('user 1/jp', { name: '本集' })).toBe(
      `${MAP}userid=${encodeURIComponent('user 1/jp')}&book=${encodeURIComponent('本集')}`
    )
  })

  it('userid が空・欠落の場合は null を返す', () => {
    expect(publicMapUrl('', { name: '本集' })).toBe(null)
    expect(publicMapUrl(undefined, { name: '本集' })).toBe(null)
    expect(publicMapUrl(null, { name: '本集' })).toBe(null)
  })

  it('userid に前後空白だけなら null を返す', () => {
    expect(publicMapUrl('   ', { name: '本集' })).toBe(null)
  })

  it('userid がメールアドレス形式（@ 含む）場合は null を返す', () => {
    expect(publicMapUrl('user@example.com', { name: '本集' })).toBe(null)
    expect(publicMapUrl('user@example.com', { name: '本集', bookKey: 'bk_001' })).toBe(null)
  })
})
