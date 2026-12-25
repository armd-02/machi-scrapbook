// @vitest-environment jsdom
/**
 * 実績コア（achievements.js）のテスト
 * - memoMunicipality: addr:city 優先・addr:county + addr:town/village・取得不可
 * - deriveCandidates: 遡及判定の候補リスト（初メモ・評価・削除・件数・市町村・冊子系）・
 *   根拠データの日付・根拠データに日付がなければ unlockedAt は null
 *   （記録時の現在時刻補完は achievementStore 側の責務）
 * - getAchievementDef: 静的定義・市町村テンプレート・不明 ID
 *
 * 注: 記録・保存は achievementStore.js（サーバーが正）に移ったため、
 * recordAchievement / deriveAchievements の挙動は achievementStore.test.js、
 * APIクライアントの挙動は achievementApi.test.js で検証する。
 */
import { describe, it, expect } from 'vitest'
import {
  MUNICIPALITY_PREFIX,
  ACHIEVEMENT_DEFS,
  getAchievementDef,
  memoMunicipality,
  deriveCandidates,
} from '../achievements'

function isoDate(over = {}) {
  return {
    type: 'node', id: 1, name: '店', memo: '', addedAt: null, rating: 0,
    ...over,
  }
}

/** 候補リストを { id: unlockedAt } にする */
function byId(list) {
  return Object.fromEntries(list.map((candidate) => [candidate.id, candidate.unlockedAt]))
}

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

describe('deriveCandidates', () => {
  it('データがなければ空リスト', () => {
    expect(deriveCandidates({})).toEqual([])
    expect(deriveCandidates({ memoItems: [], books: [] })).toEqual([])
  })

  it('メモがあれば first-memo。unlockedAt は最古の addedAt', () => {
    const found = byId(deriveCandidates({
      memoItems: [
        isoDate({ id: 1, addedAt: '2026-05-01T00:00:00.000Z' }),
        isoDate({ id: 2, addedAt: '2026-03-01T00:00:00.000Z' }),
      ],
    }))
    expect(found['first-memo']).toBe('2026-03-01T00:00:00.000Z')
  })

  it('addedAt がなければ unlockedAt は null（記録側で現在時刻になる）', () => {
    const found = byId(deriveCandidates({ memoItems: [isoDate()] }))
    expect('first-memo' in found).toBe(true)
    expect(found['first-memo']).toBeNull()
  })

  it('★評価（1以上）があれば first-rating', () => {
    expect(byId(deriveCandidates({ memoItems: [isoDate({ rating: 0 })] }))['first-rating']).toBeUndefined()
    const found = byId(deriveCandidates({ memoItems: [isoDate({ rating: 3, addedAt: '2026-01-02T00:00:00.000Z' })] }))
    expect(found['first-rating']).toBe('2026-01-02T00:00:00.000Z')
  })

  it('ごみ箱（deletedAt）があれば first-delete', () => {
    const found = byId(deriveCandidates({
      memoItems: [isoDate({ deletedAt: '2026-04-01T00:00:00.000Z' })],
    }))
    expect(found['first-delete']).toBe('2026-04-01T00:00:00.000Z')
    expect(byId(deriveCandidates({ memoItems: [isoDate()] }))['first-delete']).toBeUndefined()
  })

  it('件数系は 10/50/100件のしきい値。unlockedAt は n 番目まで追加されたメモの日付', () => {
    const items = Array.from({ length: 9 }, (_, i) =>
      isoDate({ id: i, addedAt: `2026-01-${String(i + 1).padStart(2, '0')}T00:00:00.000Z` }))
    expect(byId(deriveCandidates({ memoItems: items }))['memo-10']).toBeUndefined()

    const found = byId(deriveCandidates({ memoItems: [...items, isoDate({ id: 99, addedAt: '2026-01-10T00:00:00.000Z' })] }))
    expect(found['memo-10']).toBe('2026-01-10T00:00:00.000Z')
    expect(found['memo-50']).toBeUndefined()
  })

  it('市町村実績: 市町村別の first-memo-in と municipality-5', () => {
    const items = ['宇治市', '城陽市', '八幡市', '木津川市', '向日市'].map((city, i) =>
      isoDate({ id: i, tags: { 'addr:city': city }, addedAt: `2026-0${i + 1}-01T00:00:00.000Z` }))
    const found = byId(deriveCandidates({ memoItems: [...items, isoDate({ id: 90, tags: { 'addr:street': '住所のみ' } })] }))
    expect(found[`${MUNICIPALITY_PREFIX}宇治市`]).toBe('2026-01-01T00:00:00.000Z')
    expect(found[`${MUNICIPALITY_PREFIX}向日市`]).toBe('2026-05-01T00:00:00.000Z')
    // 住所タグのないメモは市町村実績の対象外（対象 5 か所目でちょうど 5）
    expect(found['municipality-5']).toBe('2026-05-01T00:00:00.000Z')
    expect(found['municipality-10']).toBeUndefined()
    expect(found[`${MUNICIPALITY_PREFIX}住所のみ`]).toBeUndefined()
  })

  it('冊子系: first-book はデフォルト以外の冊子、book-5 は全冊子数、first-public は公開設定', () => {
    // デフォルトのみの段階では何も解放されない
    expect(deriveCandidates({ books: [{ id: 'default', name: 'デフォルト', createdAt: null, public: false }] })).toEqual([])

    const books = [
      { id: 'default', name: 'デフォルト', createdAt: null, public: false },
      { id: 'b1', name: '珈琲店', createdAt: '2026-02-01T00:00:00.000Z', public: false },
      { id: 'b2', name: '公園', createdAt: '2026-03-01T00:00:00.000Z', public: false },
      { id: 'b3', name: '神社', createdAt: '2026-04-01T00:00:00.000Z', public: false },
      { id: 'b4', name: '寺', createdAt: '2026-05-01T00:00:00.000Z', public: true },
    ]
    const found = byId(deriveCandidates({ books }))
    expect(found['first-book']).toBe('2026-02-01T00:00:00.000Z')
    // 5番目の冊子はデフォルト（createdAt なし）のため根拠データに日付がなく null
    expect('book-5' in found).toBe(true)
    expect(found['book-5']).toBeNull()
    // 公開した日時の記録はないため null（記録側で現在時刻になる）
    expect(found['first-public']).toBeNull()
  })

  it('memoItems だけなら冊子系は判定しない（books 省略）', () => {
    const found = byId(deriveCandidates({ memoItems: [isoDate()] }))
    expect(Object.keys(found)).toEqual(['first-memo'])
  })
})