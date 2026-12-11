// @vitest-environment jsdom
/**
 * 実績コア（achievements.js）のテスト
 * - recordAchievement: 新規記録・二重記録防止（既存 unlockedAt の保持）・不正 id
 * - loadAchievements: 未保存・壊れたJSON・不正エントリの除去
 * - memoMunicipality: addr:city 優先・addr:county + addr:town/village・取得不可
 * - deriveAchievements: 遡及判定（初メモ・評価・削除・件数・市町村・冊子系）・
 *   根拠データの日付・日付なしは現在時刻・既存記録の上書き禁止
 * - getAchievementDef: 静的定義・市町村テンプレート・不明 ID
 * - 操作側の配線（useMemocho / useScrapbooks）からの自動記録
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { renderHook, act, cleanup } from '@testing-library/react'
import {
  ACHIEVEMENTS_STORAGE_KEY,
  MUNICIPALITY_PREFIX,
  ACHIEVEMENT_DEFS,
  getAchievementDef,
  loadAchievements,
  saveAchievements,
  recordAchievement,
  memoMunicipality,
  deriveAchievements,
} from '../achievements'
import { MEMOCHO_STORAGE_KEY } from '../memocho'
import { resetMemochoStore, useMemocho } from '../../hooks/useMemocho'
import { useScrapbooks } from '../../hooks/useScrapbooks'

function stored() {
  const raw = localStorage.getItem(ACHIEVEMENTS_STORAGE_KEY)
  return raw == null ? null : JSON.parse(raw)
}

function isoDate(over = {}) {
  return {
    type: 'node', id: 1, name: '店', memo: '', addedAt: null, rating: 0,
    ...over,
  }
}

beforeEach(() => {
  localStorage.clear()
  resetMemochoStore()
})
afterEach(() => {
  cleanup()
  localStorage.clear()
  resetMemochoStore()
})

describe('recordAchievement', () => {
  it('新規の実績を unlockedAt 付きで記録する', () => {
    const before = Date.now()
    expect(recordAchievement('first-memo')).toBe(true)
    const data = stored()
    expect(data['first-memo']).toBeDefined()
    const at = Date.parse(data['first-memo'].unlockedAt)
    expect(at).toBeGreaterThanOrEqual(before)
    expect(at).toBeLessThanOrEqual(Date.now())
  })

  it('既存の実績は上書きしない（二重記録防止・2回目は false）', () => {
    localStorage.setItem(ACHIEVEMENTS_STORAGE_KEY, JSON.stringify({
      'first-memo': { unlockedAt: '2020-01-01T00:00:00.000Z' },
    }))
    expect(recordAchievement('first-memo')).toBe(false)
    expect(stored()['first-memo'].unlockedAt).toBe('2020-01-01T00:00:00.000Z')
  })

  it('不正な id（空文字・非文字列）では何も記録しない', () => {
    expect(recordAchievement('')).toBe(false)
    expect(recordAchievement(null)).toBe(false)
    expect(recordAchievement(42)).toBe(false)
    expect(stored()).toBeNull()
  })

  it('妥当な unlockedAt が渡されればそれを使う', () => {
    recordAchievement('memo-10', '2026-03-01T00:00:00.000Z')
    expect(stored()['memo-10'].unlockedAt).toBe('2026-03-01T00:00:00.000Z')
  })

  it('不正な unlockedAt は現在時刻にフォールバックする', () => {
    recordAchievement('first-memo', 'not-a-date')
    expect(Number.isFinite(Date.parse(stored()['first-memo'].unlockedAt))).toBe(true)
  })
})

describe('loadAchievements / saveAchievements', () => {
  it('未保存なら空オブジェクト', () => {
    expect(loadAchievements()).toEqual({})
  })

  it('壊れたJSON・配列・オブジェクトでない値は無視して空オブジェクト', () => {
    localStorage.setItem(ACHIEVEMENTS_STORAGE_KEY, '{broken')
    expect(loadAchievements()).toEqual({})
    localStorage.setItem(ACHIEVEMENTS_STORAGE_KEY, '[1,2]')
    expect(loadAchievements()).toEqual({})
  })

  it('不正なエントリ（unlockedAt 欠落・不正）だけを除外する', () => {
    localStorage.setItem(ACHIEVEMENTS_STORAGE_KEY, JSON.stringify({
      'first-memo': { unlockedAt: '2026-01-01T00:00:00.000Z' },
      'first-book': { unlockedAt: 'bogus' },
      'first-delete': {},
      'first-rating': null,
      '': { unlockedAt: '2026-01-01T00:00:00.000Z' },
    }))
    expect(loadAchievements()).toEqual({
      'first-memo': { unlockedAt: '2026-01-01T00:00:00.000Z' },
    })
  })

  it('saveAchievements → loadAchievements の往復', () => {
    saveAchievements({ 'memo-50': { unlockedAt: '2026-02-01T00:00:00.000Z' } })
    expect(loadAchievements()).toEqual({ 'memo-50': { unlockedAt: '2026-02-01T00:00:00.000Z' } })
  })
})

describe('memoMunicipality', () => {
  it('addr:city があればそれを使う', () => {
    expect(memoMunicipality(isoDate({ tags: { 'addr:city': '宇治市', 'addr:county': '相楽郡' } }))).toBe('宇治市')
  })

  it('addr:city がなければ addr:county + addr:town', () => {
    expect(memoMunicipality(isoDate({ tags: { 'addr:county': '相楽郡', 'addr:town': '木津川市' } }))).toBe('相楽郡木津川市')
    expect(memoMunicipality(isoDate({ tags: { 'addr:county': '某郡', 'addr:village': '某村' } }))).toBe('某郡某村')
  })

  it('county がなければ town/village だけ、town/village がなければ county だけ', () => {
    expect(memoMunicipality(isoDate({ tags: { 'addr:town': '山科' } }))).toBe('山科')
    expect(memoMunicipality(isoDate({ tags: { 'addr:county': '相楽郡' } }))).toBe('相楽郡')
  })

  it('住所タグが取れないメモは null（住所文字列のパースはしない）', () => {
    expect(memoMunicipality(isoDate({ tags: { 'addr:street': '宮川町1', 'amenity': 'cafe' } }))).toBeNull()
    expect(memoMunicipality(isoDate({ tags: {} }))).toBeNull()
    expect(memoMunicipality(isoDate({ tags: null }))).toBeNull()
    expect(memoMunicipality(isoDate({}))).toBeNull()
    expect(memoMunicipality(null)).toBeNull()
    expect(memoMunicipality(isoDate({ tags: { 'addr:city': '   ' } }))).toBeNull()
  })
})

describe('getAchievementDef', () => {
  it('静的な定義を返す', () => {
    expect(getAchievementDef('first-memo').name).toBe('はじめてのメモ')
    for (const def of ACHIEVEMENT_DEFS) {
      expect(getAchievementDef(def.id)).toEqual(def)
    }
  })

  it('市町村実績はテンプレートから組み立てる', () => {
    const def = getAchievementDef(`${MUNICIPALITY_PREFIX}宇治市`)
    expect(def).not.toBeNull()
    expect(def.name).toContain('宇治市')
    expect(def.description).toContain('宇治市')
  })

  it('不明な ID・空の市町村名は null', () => {
    expect(getAchievementDef('no-such')).toBeNull()
    expect(getAchievementDef(MUNICIPALITY_PREFIX)).toBeNull()
  })
})

describe('deriveAchievements', () => {
  it('データがなければ何もしない', () => {
    expect(deriveAchievements()).toEqual({})
    expect(deriveAchievements({})).toEqual({})
    expect(stored()).toBeNull()
  })

  it('メモがあれば first-memo。unlockedAt は最古の addedAt', () => {
    const newly = deriveAchievements({
      memoItems: [
        isoDate({ id: 1, addedAt: '2026-05-01T00:00:00.000Z' }),
        isoDate({ id: 2, addedAt: '2026-03-01T00:00:00.000Z' }),
      ],
    })
    expect(newly['first-memo']).toBe('2026-03-01T00:00:00.000Z')
  })

  it('addedAt が無ければ現在時刻', () => {
    const before = Date.now()
    const newly = deriveAchievements({ memoItems: [isoDate()] })
    const at = Date.parse(newly['first-memo'])
    expect(Number.isFinite(at)).toBe(true)
    expect(at).toBeGreaterThanOrEqual(before)
  })

  it('★評価（1以上）があれば first-rating', () => {
    expect(deriveAchievements({ memoItems: [isoDate({ rating: 0 })] })['first-rating']).toBeUndefined()
    const newly = deriveAchievements({ memoItems: [isoDate({ rating: 3, addedAt: '2026-01-02T00:00:00.000Z' })] })
    expect(newly['first-rating']).toBe('2026-01-02T00:00:00.000Z')
  })

  it('ごみ箱（deletedAt）があれば first-delete', () => {
    const newly = deriveAchievements({
      memoItems: [isoDate({ deletedAt: '2026-04-01T00:00:00.000Z' })],
    })
    expect(newly['first-delete']).toBe('2026-04-01T00:00:00.000Z')
    expect(deriveAchievements({ memoItems: [isoDate()] })['first-delete']).toBeUndefined()
  })

  it('件数系は 10/50/100件のしきい値。unlockedAt は n 番目まで追加されたメモの日付', () => {
    const items = Array.from({ length: 9 }, (_, i) =>
      isoDate({ id: i, addedAt: `2026-01-${String(i + 1).padStart(2, '0')}T00:00:00.000Z` }))
    expect(deriveAchievements({ memoItems: items })['memo-10']).toBeUndefined()

    const newly = deriveAchievements({ memoItems: [...items, isoDate({ id: 99, addedAt: '2026-01-10T00:00:00.000Z' })] })
    expect(newly['memo-10']).toBe('2026-01-10T00:00:00.000Z')
    expect(newly['memo-50']).toBeUndefined()
  })

  it('市町村実績: 市町村別の first-memo-in と municipality-5', () => {
    const items = ['宇治市', '城陽市', '八幡市', '木津川市', '向日市'].map((city, i) =>
      isoDate({ id: i, tags: { 'addr:city': city }, addedAt: `2026-0${i + 1}-01T00:00:00.000Z` }))
    const newly = deriveAchievements({ memoItems: [...items, isoDate({ id: 90, tags: { 'addr:street': '住所のみ' } })] })
    expect(newly[`${MUNICIPALITY_PREFIX}宇治市`]).toBe('2026-01-01T00:00:00.000Z')
    expect(newly[`${MUNICIPALITY_PREFIX}向日市`]).toBe('2026-05-01T00:00:00.000Z')
    // 住所タグのないメモは市町村実績の対象外（対象 5 か所目でちょうど 5）
    expect(newly['municipality-5']).toBe('2026-05-01T00:00:00.000Z')
    expect(newly['municipality-10']).toBeUndefined()
    expect(newly[`${MUNICIPALITY_PREFIX}住所のみ`]).toBeUndefined()
  })

  it('冊子系: first-book はデフォルト以外の冊子、book-5 は全冊子数、first-public は公開設定', () => {
    // デフォルトのみの段階では何も解放されない
    expect(deriveAchievements({ books: [{ id: 'default', name: 'デフォルト', createdAt: null, public: false }] })).toEqual({})

    const books = [
      { id: 'default', name: 'デフォルト', createdAt: null, public: false },
      { id: 'b1', name: '珈琲店', createdAt: '2026-02-01T00:00:00.000Z', public: false },
      { id: 'b2', name: '公園', createdAt: '2026-03-01T00:00:00.000Z', public: false },
      { id: 'b3', name: '神社', createdAt: '2026-04-01T00:00:00.000Z', public: false },
      { id: 'b4', name: '寺', createdAt: '2026-05-01T00:00:00.000Z', public: true },
    ]
    const newly = deriveAchievements({ books })
    expect(newly['first-book']).toBe('2026-02-01T00:00:00.000Z')
    // 5番目の冊子はデフォルト（createdAt なし）のため、根拠データに日付がなければ現在時刻
    expect(Number.isFinite(Date.parse(newly['book-5']))).toBe(true)
    // 公開した日時の記録はないため、現在時刻になる
    expect(Number.isFinite(Date.parse(newly['first-public']))).toBe(true)
  })

  it('memoItems だけなら冊子系は判定しない（books 省略）', () => {
    const newly = deriveAchievements({ memoItems: [isoDate()] })
    expect(Object.keys(newly)).toEqual(['first-memo'])
  })

  it('既に記録済みの実績は遡及でも上書きしない', () => {
    localStorage.setItem(ACHIEVEMENTS_STORAGE_KEY, JSON.stringify({
      'first-memo': { unlockedAt: '2020-06-01T00:00:00.000Z' },
      [`${MUNICIPALITY_PREFIX}宇治市`]: { unlockedAt: '2020-07-01T00:00:00.000Z' },
    }))
    const newly = deriveAchievements({
      memoItems: [isoDate({ tags: { 'addr:city': '宇治市' }, addedAt: '2026-01-01T00:00:00.000Z' })],
    })
    expect(newly).toEqual({})
    const data = stored()
    expect(data['first-memo'].unlockedAt).toBe('2020-06-01T00:00:00.000Z')
    expect(data[`${MUNICIPALITY_PREFIX}宇治市`].unlockedAt).toBe('2020-07-01T00:00:00.000Z')
  })

  it('localStorage の既存記録を保持したまま新規分だけ追加保存する', () => {
    localStorage.setItem(ACHIEVEMENTS_STORAGE_KEY, JSON.stringify({
      'first-memo': { unlockedAt: '2020-06-01T00:00:00.000Z' },
    }))
    deriveAchievements({ memoItems: [isoDate({ rating: 5 })] })
    const data = stored()
    expect(data['first-memo'].unlockedAt).toBe('2020-06-01T00:00:00.000Z')
    expect(data['first-rating']).toBeDefined()
  })
})

describe('操作側からの自動記録（フックの配線）', () => {
  it('メモ追加 → first-memo と市町村実績が記録される', () => {
    const { result } = renderHook(() => useMemocho())
    act(() => {
      result.current.add({
        type: 'node', id: 1001, lat: 34.85, lon: 135.5,
        tags: { name: 'テスト珈琲店', amenity: 'cafe', 'addr:city': '宇治市' },
      })
    })
    const data = stored()
    // addedAt は addMemocho が現在時刻で生成するため、記録も現在時刻になる
    expect(Number.isFinite(Date.parse(data['first-memo']?.unlockedAt))).toBe(true)
    expect(data[`${MUNICIPALITY_PREFIX}宇治市`]).toBeDefined()
    expect(Number.isFinite(Date.parse(data[`${MUNICIPALITY_PREFIX}宇治市`].unlockedAt))).toBe(true)
  })

  it('メモの論理削除（ごみ箱へ）→ first-delete が記録される', () => {
    const { result } = renderHook(() => useMemocho())
    act(() => {
      result.current.add({ type: 'node', id: 1001, lat: 34.85, lon: 135.5, tags: { name: '店' } })
    })
    act(() => {
      result.current.trash('node/1001')
    })
    expect(stored()['first-delete']).toBeDefined()
  })

  it('メモの完全削除 → first-delete が記録される', () => {
    const { result } = renderHook(() => useMemocho())
    act(() => {
      result.current.add({ type: 'node', id: 1001, lat: 34.85, lon: 135.5, tags: { name: '店' } })
    })
    act(() => {
      result.current.remove('node/1001')
    })
    expect(stored()['first-delete']).toBeDefined()
  })

  it('★評価の付与 → first-rating が記録される', () => {
    const { result } = renderHook(() => useMemocho())
    act(() => {
      result.current.add({ type: 'node', id: 1001, lat: 34.85, lon: 135.5, tags: { name: '店' } })
    })
    act(() => {
      result.current.setRating('node/1001', 4)
    })
    expect(stored()['first-rating']).toBeDefined()
    // 未評価（0）の付与では記録されない
    localStorage.removeItem(ACHIEVEMENTS_STORAGE_KEY)
    act(() => {
      result.current.setRating('node/1001', 0)
    })
    expect(stored()['first-rating']).toBeUndefined()
  })

  it('新規冊子の作成 → first-book が記録される', () => {
    const { result } = renderHook(() => useScrapbooks())
    act(() => {
      result.current.create('テスト冊子')
    })
    expect(stored()['first-book']).toBeDefined()
  })

  it('冊子の公開設定 → first-public が記録される', () => {
    const { result } = renderHook(() => useScrapbooks())
    let newBookId
    act(() => {
      const book = result.current.create('テスト冊子')
      newBookId = book.id
    })
    expect(stored()['first-public']).toBeUndefined()
    act(() => {
      result.current.setPublic(newBookId, true)
    })
    expect(stored()['first-public']).toBeDefined()
  })
})