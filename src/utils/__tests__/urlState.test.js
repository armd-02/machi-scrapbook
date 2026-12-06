// @vitest-environment jsdom
/**
 * URL状態エンコード/デコードの回帰テスト
 *
 * 共有機能の撤去により、検索条件のURLエンコード（encodeStateToURL）と
 * 検索状態の復元は削除された。残っているのは「画面（view パラメータ）」のみ:
 * - 画面切替（ブックマーク・戻る／進む）は pushState で view を更新
 * - URL の view パラメータから画面を復元
 * - shn / appv 等の不明なパラメータは無視される
 */
import { describe, it, expect } from 'vitest'
import { decodeURLToState, normalizeScreen, SCREENS } from '../urlState'

describe('画面 view (#80) の復元', () => {
  it('view のみ（検索条件なし）でも画面が復元される', () => {
    const decoded = decodeURLToState('?view=memo')
    expect(decoded).not.toBeNull()
    expect(decoded.screen).toBe('memo')
    expect(decoded.simpleSearch).toBeUndefined()
  })

  it('view=top が明示されていても screen=top に復元される', () => {
    const decoded = decodeURLToState('?view=top')
    expect(decoded.screen).toBe('top')
  })

  it('無効な view 値は無視される（画面は復元されない）', () => {
    expect(decodeURLToState('?view=xyz')).toBeNull()
  })

  it('不明なパラメータ（shn / appv 等）は無視される', () => {
    // shn のみ → 状態データなし
    expect(decodeURLToState('?shn=2')).toBeNull()
    // appv のみ → 状態データなし
    expect(decodeURLToState('?appv=abc1234')).toBeNull()
    // shn / appv が混入しても view のみで画面が復元される
    expect(decodeURLToState('?view=list&shn=2&appv=1730000000000').screen).toBe('list')
  })

  it('空パラメータはnullを返す', () => {
    expect(decodeURLToState('')).toBeNull()
    expect(decodeURLToState('?')).toBeNull()
  })

  it('検索条件パラメータ（c / k / b 等）は復元しない（共有機能撤去）', () => {
    // 検索条件のみ → 画面も復元されず null
    expect(decodeURLToState('?c=cafe&k=coffee')).toBeNull()
    expect(decodeURLToState('?b=35.0,139.0,35.1,139.1')).toBeNull()
  })
})

describe('normalizeScreen', () => {
  it('有効な画面名を返す', () => {
    for (const s of SCREENS) {
      expect(normalizeScreen(s)).toBe(s)
    }
  })

  it('無効な値はnullを返す', () => {
    expect(normalizeScreen('xyz')).toBeNull()
    expect(normalizeScreen('')).toBeNull()
    expect(normalizeScreen(null)).toBeNull()
  })
})
