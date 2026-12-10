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
  booksToGroups, filterBookGroups, totalExplorationItems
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