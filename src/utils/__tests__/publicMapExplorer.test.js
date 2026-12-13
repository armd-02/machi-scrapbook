/**
 * 公開マップ探索モードの集計・絞り込みテスト
 *
 * 専用 SQLite サーバー（machi-scrapbook-server）の公開冊子一覧
 * （books.php → fetchPublicBooks）向けの publicMapExplorer.js
 * （booksToGroups / filterBookGroups / totalExplorationItems）の単体テスト。
 * ネットワーク・DOM は使わない。
 */
import { describe, it, expect } from 'vitest'
import {
  booksToGroups, filterBookGroups, sortBookGroups, totalExplorationItems
} from '../publicMapExplorer'

function book(overrides = {}) {
  return {
    book_key: 'bk_001',
    name: 'カフェ集',
    description: '',
    is_public: true,
    memo_count: 2,
    owner_display_name: 'testuser',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  }
}

describe('booksToGroups', () => {
  it('冊子表示（bookView）をグループ形へ変換する', () => {
    const groups = booksToGroups([
      book(),
      book({ book_key: 'bk_002', name: '公園集', memo_count: 5, owner_display_name: 'parkuser' }),
    ])
    expect(groups).toHaveLength(2)
    expect(groups[0]).toEqual({
      key: 'bk_001',
      book: 'カフェ集',
      description: '',
      userid: 'testuser',
      count: 2,
      lastUpdatedAt: '2026-01-01T00:00:00Z',
      // 評価列は新サーバーが追加（欠落時は null / 0 / null）
      ratingAvg: null,
      ratingCount: 0,
      myRating: null,
      items: [],
    })
    expect(groups[1].key).toBe('bk_002')
    expect(groups[1].count).toBe(5)
    expect(groups[1].userid).toBe('parkuser')
  })

  it('items（施設一覧）は持たない（詳細は遅延取得）', () => {
    const groups = booksToGroups([book()])
    expect(groups[0].items).toEqual([])
  })

  it('book_key が無い・不正なエントリはスキップする', () => {
    const groups = booksToGroups([
      book({ book_key: '' }),
      book({ book_key: null }),
      book(),
      null,
      'x',
    ])
    expect(groups).toHaveLength(1)
    expect(groups[0].key).toBe('bk_001')
  })

  it('名前・説明文・所有者・更新日の欠落はそれぞれ null または空文字に落とす', () => {
    const groups = booksToGroups([
      book({ name: '', description: null, owner_display_name: '', updated_at: '' }),
    ])
    expect(groups[0].book).toBeNull()
    expect(groups[0].description).toBe('')
    expect(groups[0].userid).toBeNull()
    expect(groups[0].lastUpdatedAt).toBeNull()
  })

  it('memo_count が不正（欠落・負値・非整数）なら 0 になる', () => {
    const groups = booksToGroups([
      book({ memo_count: undefined }),
      book({ book_key: 'bk_b', memo_count: -1 }),
      book({ book_key: 'bk_c', memo_count: 1.5 }),
      book({ book_key: 'bk_d', memo_count: '3' }),
    ])
    expect(groups.map((g) => g.count)).toEqual([0, 0, 0, 0])
  })

  it('評価列（rating_avg / rating_count / my_rating）を変換する', () => {
    const groups = booksToGroups([
      book({ rating_avg: 4.5, rating_count: 2, my_rating: 5 }),
      book({ book_key: 'bk_b', rating_avg: null, rating_count: 0, my_rating: null }),
    ])
    expect(groups[0].ratingAvg).toBe(4.5)
    expect(groups[0].ratingCount).toBe(2)
    expect(groups[0].myRating).toBe(5)
    expect(groups[1].ratingAvg).toBeNull()
    expect(groups[1].ratingCount).toBe(0)
    expect(groups[1].myRating).toBeNull()
  })

  it('評価列の欠落・不正値は null / 0 / null に落とす（旧サーバー互換）', () => {
    const groups = booksToGroups([
      book({ rating_avg: '4', rating_count: '2', my_rating: '5' }),
      book({ book_key: 'bk_b', rating_avg: 0, rating_count: -1, my_rating: 6 }),
      book({ book_key: 'bk_c', rating_avg: 1.5, rating_count: 2.5, my_rating: 1.5 }),
    ])
    expect(groups[0].ratingAvg).toBeNull()
    expect(groups[0].ratingCount).toBe(0)
    expect(groups[0].myRating).toBeNull()
    expect(groups[1].ratingAvg).toBeNull()
    expect(groups[1].ratingCount).toBe(0)
    expect(groups[1].myRating).toBeNull()
    // 平均は小数可（1〜5）。件数・自分の評価は整数のみ
    expect(groups[2].ratingAvg).toBe(1.5)
    expect(groups[2].ratingCount).toBe(0)
    expect(groups[2].myRating).toBeNull()
  })

  it('説明文（description）はそのまま保持される（複数行含む）', () => {
    const groups = booksToGroups([book({ description: '1行目\n2行目' })])
    expect(groups[0].description).toBe('1行目\n2行目')
  })

  it('null / 非配列は空', () => {
    expect(booksToGroups(null)).toEqual([])
    expect(booksToGroups(undefined)).toEqual([])
    expect(booksToGroups('x')).toEqual([])
  })
})

describe('filterBookGroups', () => {
  const groups = booksToGroups([
    book({ book_key: 'bk_001', name: 'カフェ集', description: 'カフェ巡りの記録', memo_count: 2 }),
    book({ book_key: 'bk_002', name: '公園集', description: 'みらい公園など', owner_display_name: 'parkuser', memo_count: 1 }),
    book({ book_key: 'bk_003', name: ' unnamed ', description: '', owner_display_name: 'CafeOwner', memo_count: 0 }),
  ])

  it('キーワードは冊子名に部分一致', () => {
    expect(filterBookGroups(groups, { keyword: '公園' }).length).toBe(1)
    expect(filterBookGroups(groups, { keyword: '公園' })[0].key).toBe('bk_002')
  })

  it('キーワードは説明文にも部分一致', () => {
    expect(filterBookGroups(groups, { keyword: '巡り' }).length).toBe(1)
    expect(filterBookGroups(groups, { keyword: '巡り' })[0].key).toBe('bk_001')
  })

  it('キーワードは所有者表示名にも部分一致', () => {
    expect(filterBookGroups(groups, { keyword: 'parkuser' }).length).toBe(1)
    expect(filterBookGroups(groups, { keyword: 'parkuser' })[0].key).toBe('bk_002')
  })

  it('キーワードは大小文字無視・空白を除去して扱う', () => {
    expect(filterBookGroups(groups, { keyword: '  CAFEowner  ' }).length).toBe(1)
    expect(filterBookGroups(groups, { keyword: ' CAFEowner ' })[0].key).toBe('bk_003')
  })

  it('items の施設名・メモにも部分一致（遅延取得後のグループ向け）', () => {
    const withItems = [{ ...groups[0], items: [{ name: 'テスト珈琲店', memo: '広々' }] }]
    expect(filterBookGroups(withItems, { keyword: '珈琲' }).length).toBe(1)
    expect(filterBookGroups(withItems, { keyword: '広々' }).length).toBe(1)
  })

  it('不一致のキーワードは 0 件', () => {
    expect(filterBookGroups(groups, { keyword: '図書館' }).length).toBe(0)
  })

  it('キーワードが空・欠落のときは全グループ', () => {
    expect(filterBookGroups(groups, {}).length).toBe(3)
    expect(filterBookGroups(groups, { keyword: '   ' }).length).toBe(3)
    expect(filterBookGroups(groups, { keyword: null }).length).toBe(3)
  })

  it('種別条件は items を持つグループでだけ意味を持つ（一覧のグループは一致しない）', () => {
    // 一覧のグループ（items: []）は種別条件を指定すると一致しない
    expect(filterBookGroups(groups, { type: '喫茶店' }).length).toBe(0)
    // items を持つグループは該当種別があれば残る
    const withItems = [{ ...groups[0], items: [{ name: 'テスト珈琲店', tags: { amenity: 'cafe' } }] }]
    expect(filterBookGroups(withItems, { type: '喫茶店' }).length).toBe(1)
    expect(filterBookGroups(withItems, { type: '公園' }).length).toBe(0)
    // type: all / 空は全グループ
    expect(filterBookGroups(groups, { type: 'all' }).length).toBe(3)
    expect(filterBookGroups(groups, { type: '' }).length).toBe(3)
  })

  it('null / 非配列は空', () => {
    expect(filterBookGroups(null)).toEqual([])
    expect(filterBookGroups('x')).toEqual([])
  })
})

describe('totalExplorationItems', () => {
  it('全グループのメモ件数合計を返す', () => {
    const groups = booksToGroups([
      book({ memo_count: 2 }),
      book({ book_key: 'bk_002', memo_count: 3 }),
    ])
    expect(totalExplorationItems(groups)).toBe(5)
    expect(totalExplorationItems([])).toBe(0)
    expect(totalExplorationItems(null)).toBe(0)
  })
})
describe('filterBookGroups: ratedOnly（評価済みのみ）', () => {
  const rated = () => booksToGroups([
    book({ book_key: 'bk_a', name: '評価あり', rating_avg: 4, rating_count: 2, my_rating: 5 }),
    book({ book_key: 'bk_b', name: '未評価' }),
  ])

  it('ratedOnly: true で評価済み（ratingCount > 0）のグループだけ残る', () => {
    const filtered = filterBookGroups(rated(), { ratedOnly: true })
    expect(filtered.map((g) => g.key)).toEqual(['bk_a'])
  })

  it('ratedOnly: false（既定）は全グループ', () => {
    expect(filterBookGroups(rated(), { ratedOnly: false })).toHaveLength(2)
    expect(filterBookGroups(rated())).toHaveLength(2)
  })

  it('キーワードと AND 結合する', () => {
    const filtered = filterBookGroups(rated(), { keyword: 'ないない', ratedOnly: true })
    expect(filtered).toHaveLength(0)
  })
})

describe('sortBookGroups', () => {
  const groupsOf = () => booksToGroups([
    book({ book_key: 'bk_a', name: 'A', rating_avg: 3, rating_count: 1, memo_count: 2, updated_at: '2026-01-01T00:00:00Z' }),
    book({ book_key: 'bk_b', name: 'B', rating_avg: 5, rating_count: 4, memo_count: 5, updated_at: '2026-06-01T00:00:00Z' }),
    book({ book_key: 'bk_c', name: 'C', memo_count: 9, updated_at: '2026-03-01T00:00:00Z' }),
    book({ book_key: 'bk_d', name: 'D', rating_avg: 4.5, rating_count: 4, memo_count: 1, updated_at: '2025-12-01T00:00:00Z' }),
  ])

  it('評価順: 平均が高い順。同点は件数が多い順。未評価は末尾', () => {
    const sorted = sortBookGroups(groupsOf(), 'rating')
    // B: 5.0（4件）→ D: 4.5（4件）→ A: 3.0（1件）→ C: 未評価
    expect(sorted.map((g) => g.key)).toEqual(['bk_b', 'bk_d', 'bk_a', 'bk_c'])
  })

  it('評価順: 平均が同じなら件数が多い順', () => {
    const sorted = sortBookGroups(booksToGroups([
      book({ book_key: 'bk_x', rating_avg: 4, rating_count: 1 }),
      book({ book_key: 'bk_y', rating_avg: 4, rating_count: 3 }),
    ]), 'rating')
    expect(sorted.map((g) => g.key)).toEqual(['bk_y', 'bk_x'])
  })

  it('新しい順: 更新日時の降順。解析不能は末尾', () => {
    const sorted = sortBookGroups(groupsOf(), 'updated')
    expect(sorted.map((g) => g.key)).toEqual(['bk_b', 'bk_c', 'bk_a', 'bk_d'])
    const withBad = [...sorted, { key: 'bk_bad', lastUpdatedAt: null }]
    expect(sortBookGroups(withBad, 'updated').at(-1).key).toBe('bk_bad')
  })

  it('メモ件数順: 件数が多い順', () => {
    const sorted = sortBookGroups(groupsOf(), 'memo')
    expect(sorted.map((g) => g.key)).toEqual(['bk_c', 'bk_b', 'bk_a', 'bk_d'])
  })

  it('既定（none）や未知のキーは返順そのまま。元配列は変更しない', () => {
    const original = groupsOf()
    expect(sortBookGroups(original, 'none').map((g) => g.key)).toEqual(original.map((g) => g.key))
    expect(sortBookGroups(original, 'unknown').map((g) => g.key)).toEqual(original.map((g) => g.key))
    expect(original.map((g) => g.key)).toEqual(['bk_a', 'bk_b', 'bk_c', 'bk_d'])
  })

  it('null / 非配列は空', () => {
    expect(sortBookGroups(null)).toEqual([])
    expect(sortBookGroups(undefined, 'rating')).toEqual([])
  })
})
