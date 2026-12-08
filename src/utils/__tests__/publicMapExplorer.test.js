/**
 * (Issue #74) 公開マップ探索モードの集計・絞り込みテスト
 *
 * publicMapExplorer.js（groupActivitiesByBook / filterBookGroups /
 * exploreTypeOptions / totalExplorationItems）の単体テスト。
 * ネットワーク・DOM は使わない。
 */
import { describe, it, expect } from 'vitest'
import {
  groupActivitiesByBook, filterBookGroups, exploreTypeOptions, totalExplorationItems
} from '../publicMapExplorer'

function activity(overrides = {}) {
  return {
    osmid: 'node/1001',
    name: 'テスト珈琲店',
    latitude: 34.85,
    longitude: 135.5,
    tags: JSON.stringify({ amenity: 'cafe', name: 'テスト珈琲店' }),
    memo: '',
    rating: null,
    book: null,
    updated_by_userid: null,
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  }
}

describe('groupActivitiesByBook', () => {
  it('(updated_by_userid, book) で集計する', () => {
    const groups = groupActivitiesByBook([
      activity({ updated_by_userid: 'u1', book: '本集' }),
      activity({ osmid: 'node/2002', name: '図書館', updated_by_userid: 'u1', book: '本集' }),
      activity({ osmid: 'node/3003', name: '公園', updated_by_userid: 'u2', book: '本集' }),
      activity({ osmid: 'node/4004', name: '店舗', updated_by_userid: 'u1', book: null }),
    ])
    expect(groups).toHaveLength(3)
    // 同名の本集でも u1 / u2 で別
    const byKey = Object.fromEntries(groups.map((g) => [g.key, g]))
    expect(byKey['u1::本集'].count).toBe(2)
    expect(byKey['u2::本集'].count).toBe(1)
    // book なしは null
    expect(byKey['u1::'].book).toBeNull()
    expect(byKey['u1::'].count).toBe(1)
  })

  it('lastUpdatedAt はグループ内で最新の updated_at になる', () => {
    const groups = groupActivitiesByBook([
      activity({ updated_by_userid: 'u1', book: '本集', updated_at: '2026-03-05T00:00:00Z' }),
      activity({ osmid: 'node/2002', name: 'x', updated_by_userid: 'u1', book: '本集', updated_at: '2026-03-10T00:00:00Z' }),
    ])
    expect(groups[0].lastUpdatedAt).toBe('2026-03-10T00:00:00Z')
  })

  it('osmid が不正な Activity は集計しない', () => {
    const groups = groupActivitiesByBook([
      activity({ updated_by_userid: 'u1', book: '本集', osmid: 'building/9' }),
      activity({ osmid: 'node/2002', name: 'x', updated_by_userid: 'u1', book: '本集' }),
    ])
    expect(groups).toHaveLength(1)
    expect(groups[0].count).toBe(1)
  })

  it('null / 非配列は空グループ', () => {
    expect(groupActivitiesByBook(null)).toEqual([])
    expect(groupActivitiesByBook(undefined)).toEqual([])
    expect(groupActivitiesByBook('x')).toEqual([])
  })

  it('book_key があれば book_key 単位で集計し、表示名は投稿の book（現在の名前）にする', () => {
    const groups = groupActivitiesByBook([
      activity({ updated_by_userid: 'u1', book: '本集', book_key: 'bk_001' }),
      activity({ osmid: 'node/2002', name: '図書館', updated_by_userid: 'u1', book: '本集', book_key: 'bk_001' }),
    ])
    expect(groups).toHaveLength(1)
    expect(groups[0].key).toBe('u1::bk_001')
    expect(groups[0].book).toBe('本集')
    expect(groups[0].count).toBe(2)
  })

  it('同一 book_key でも book（名前）が異なる場合は book_key で集計（表示名は先頭ポストの book）', () => {
    const groups = groupActivitiesByBook([
      activity({ updated_by_userid: 'u1', book: '旧名', book_key: 'bk_001' }),
      activity({ osmid: 'node/2002', name: 'x', updated_by_userid: 'u1', book: '新名', book_key: 'bk_001' }),
    ])
    expect(groups).toHaveLength(1)
    expect(groups[0].key).toBe('u1::bk_001')
    expect(groups[0].book).toBe('旧名')
    expect(groups[0].count).toBe(2)
  })

  it('book_key が無い古い投稿は名前単位の集計にフォールバックする', () => {
    const groups = groupActivitiesByBook([
      activity({ updated_by_userid: 'u1', book: '本集' }),
      activity({ osmid: 'node/2002', name: 'x', updated_by_userid: 'u1', book: '本集' }),
    ])
    expect(groups).toHaveLength(1)
    expect(groups[0].key).toBe('u1::本集')
    expect(groups[0].book).toBe('本集')
    expect(groups[0].count).toBe(2)
  })

  it('book_key を持つ投稿と book_key を持たない同名投稿は別グループになる', () => {
    const groups = groupActivitiesByBook([
      activity({ updated_by_userid: 'u1', book: '本集', book_key: 'bk_001' }),
      activity({ osmid: 'node/2002', name: 'x', updated_by_userid: 'u1', book: '本集' }),
    ])
    expect(groups).toHaveLength(2)
    expect(groups.some((g) => g.key === 'u1::bk_001' && g.count === 1)).toBe(true)
    expect(groups.some((g) => g.key === 'u1::本集' && g.count === 1)).toBe(true)
  })

  it('同一 book_key でも updated_by_userid が異なれば別グループ', () => {
    const groups = groupActivitiesByBook([
      activity({ updated_by_userid: 'u1', book: '本集', book_key: 'bk_001' }),
      activity({ osmid: 'node/2002', name: 'x', updated_by_userid: 'u2', book: '本集', book_key: 'bk_001' }),
    ])
    expect(groups).toHaveLength(2)
    expect(groups.some((g) => g.key === 'u1::bk_001' && g.count === 1)).toBe(true)
    expect(groups.some((g) => g.key === 'u2::bk_001' && g.count === 1)).toBe(true)
  })
})

describe('filterBookGroups', () => {
  const groups = groupActivitiesByBook([
    activity({ updated_by_userid: 'u1', book: 'カフェ集', name: 'テスト珈琲店' }),
    activity({ osmid: 'node/2002', name: 'テスト公園', updated_by_userid: 'u2', book: '公園集', memo: '広々', tags: JSON.stringify({ leisure: 'park', name: 'テスト公園' }) }),
  ])

  it('キーワードは冊子名・施設名・メモのいずれかに部分一致', () => {
    // 施設名で
    expect(filterBookGroups(groups, { keyword: '珈琲' }).length).toBe(1)
    expect(filterBookGroups(groups, { keyword: '珈琲' })[0].book).toBe('カフェ集')
    // メモで
    expect(filterBookGroups(groups, { keyword: '広々' }).length).toBe(1)
    expect(filterBookGroups(groups, { keyword: '広々' })[0].book).toBe('公園集')
    // 冊子名で
    expect(filterBookGroups(groups, { keyword: '公園集' }).length).toBe(1)
    // 不一致
    expect(filterBookGroups(groups, { keyword: '図書館' }).length).toBe(0)
  })

  it('キーワードは大小文字無視・空白を除去して扱う', () => {
    const g2 = groupActivitiesByBook([
      activity({ updated_by_userid: 'u1', book: 'CAFE', name: 'Test Cafe' }),
    ])
    expect(filterBookGroups(g2, { keyword: '  cafe  ' }).length).toBe(1)
  })

  it('種別絞り込みは該当種別を持つグループのみ残す', () => {
    // カフェを絞り込む → カフェ集のみ
    expect(filterBookGroups(groups, { type: '喫茶店' }).length).toBe(1)
    expect(filterBookGroups(groups, { type: '喫茶店' })[0].book).toBe('カフェ集')
    // 公園を絞り込む → 公園集のみ
    expect(filterBookGroups(groups, { type: '公園' }).length).toBe(1)
    expect(filterBookGroups(groups, { type: '公園' })[0].book).toBe('公園集')
    // 該当なし
    expect(filterBookGroups(groups, { type: 'レストラン全般' }).length).toBe(0)
  })

  it('キーワード＋種別は AND 結合', () => {
    // カフェ集 AND 「珈琲」→ カフェ集。公園集 AND 「珈琲」→ なし
    expect(filterBookGroups(groups, { keyword: '珈琲', type: '喫茶店' }).length).toBe(1)
    expect(filterBookGroups(groups, { keyword: '珈琲', type: '公園' }).length).toBe(0)
  })

  it('type が all / 空のときは全グループ', () => {
    expect(filterBookGroups(groups, { type: 'all' }).length).toBe(2)
    expect(filterBookGroups(groups, { type: '' }).length).toBe(2)
  })
})

describe('exploreTypeOptions', () => {
  it('取得データに存在する種別の範囲（昇順）を返す', () => {
    const items = [
      { name: 'a', tags: { amenity: 'cafe' } },
      { name: 'b', tags: { leisure: 'park' } },
      { name: 'c', tags: { amenity: 'cafe' } },
    ]
    expect(exploreTypeOptions(items)).toEqual(['公園', '喫茶店'])
  })

  it('空配列・null は空', () => {
    expect(exploreTypeOptions([])).toEqual([])
    expect(exploreTypeOptions(null)).toEqual([])
  })
})

describe('totalExplorationItems', () => {
  it('全グループの施設合計件数を返す', () => {
    const groups = groupActivitiesByBook([
      activity({ updated_by_userid: 'u1', book: '本集' }),
      activity({ osmid: 'node/2002', name: 'x', updated_by_userid: 'u1', book: '本集' }),
      activity({ osmid: 'node/3003', name: 'y', updated_by_userid: 'u2', book: '公園集' }),
    ])
    expect(totalExplorationItems(groups)).toBe(3)
    expect(totalExplorationItems([])).toBe(0)
  })
})
