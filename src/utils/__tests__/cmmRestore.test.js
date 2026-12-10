// @vitest-environment jsdom
/**
 * (Issue #75) CMM 公開冊子の復元（cmmRestore.js）のテスト
 *
 * - セッションあり: 本人の Activity が全件取得され（ userid で絞り込み、差分なし）、
 *   冊子・施設・メモ・評価・タグ・cmmId が復元される
 * - CMM への書き込み（writeBatch）が呼ばれない
 * - 対応付け: cmmId 一致 → 更新（冊子は移動しない）／ 復元先冊子＋OSM型+ID 一致 →
 *   cmmId・cmmUpdatedAt を付けて更新 ／ ごみ箱の項目は復活せずスキップ ／ それ以外 → 追加
 * - 冊子上限に達した場合はデフォルト冊子へ入れる（件数に含む）
 * - 取得失敗・認証失敗ではローカルデータが変わらず、失敗と表示される
 * - 墓碑リスト・最終同期日時（localStorage）は変更されない
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { restoreMemos, formatRestoreNotice } from '../cmmRestore'
import { MAX_BOOKS, DEFAULT_BOOK_ID } from '../scrapbooks.js'
import { MEMOCHO_STORAGE_KEY } from '../memocho.js'
import { CMM_LAST_SYNC_KEY } from '../../hooks/useCmmSync'
import { CMM_TOMBSTONE_KEY } from '../cmmTombstones'

const fetchActivities = vi.fn()
const session = {
  userid: 'user1',
  writeBatch: vi.fn(),
  readSnapshot: async () => {
    const activities = await fetchActivities()
    return {
      books: activities.map((activity) => ({ book_key: activity?.book_key, is_public: 1 })),
      activities,
    }
  },
}

function makeActivity(overrides = {}) {
  return {
    id: 'act/1',
    osmid: 'node/1001',
    name: 'テスト珈琲店',
    memo: 'リモートのメモ',
    rating: '4',
    book: 'カフェ',
    latitude: 34.85,
    longitude: 135.5,
    tags: JSON.stringify({ amenity: 'cafe', name: 'テスト珈琲店' }),
    updated_at: '2026-03-01T12:00:00Z',
    ...overrides,
  }
}

function makeMemo(overrides = {}) {
  return {
    type: 'node',
    id: 1001,
    name: 'ローカルの名前',
    lat: 34.85,
    lon: 135.5,
    tags: { name: 'ローカル' },
    memo: 'ローカルのメモ',
    rating: 0,
    addedAt: '2026-01-01T00:00:00.000Z',
    bookId: DEFAULT_BOOK_ID,
    ...overrides,
  }
}

const books = [
  { id: DEFAULT_BOOK_ID, name: 'デフォルト', createdAt: null, public: false },
  { id: 'sb_cafe', name: 'カフェ', createdAt: '2026-01-01T00:00:00.000Z', public: true },
]

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  fetchActivities.mockResolvedValue([])
  session.writeBatch.mockClear()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('restoreMemos', () => {
  it('セッションありで本人の Activity を全件取得し、冊子・施設・メモ・評価・タグ・cmmId を復元する', async () => {
    const activity = makeActivity()
    fetchActivities.mockResolvedValue([activity])

    const result = await restoreMemos({ memos: [], books, session })

    // 本人の Activity を全件取得（差分取得は使わない）
    expect(fetchActivities).toHaveBeenCalledTimes(1)
    expect(fetchActivities).toHaveBeenCalledWith()

    // CMM への書き込みは呼ばれない
    expect(session.writeBatch).not.toHaveBeenCalled()

    // 冊子「カフェ」は既に存在 → 作成しない
    expect(result.books).toEqual(books)
    // メモは追加され、cmmId / cmmUpdatedAt / rating / tags / 座標が保持される
    expect(result.added).toBe(1)
    expect(result.updated).toBe(0)
    expect(result.skipped).toBe(0)
    expect(result.restoredBooks).toBe(1)
    expect(result.errors).toEqual([])
    expect(result.items).toHaveLength(1)
    const item = result.items[0]
    expect(item).toEqual({
      type: 'node',
      id: 1001,
      name: 'テスト珈琲店',
      lat: 34.85,
      lon: 135.5,
      tags: { amenity: 'cafe', name: 'テスト珈琲店' },
      memo: 'リモートのメモ',
      rating: 4,
      bookId: 'sb_cafe',
      addedAt: expect.any(String),
      cmmId: 'act/1',
      cmmUpdatedAt: '2026-03-01T12:00:00Z',
    })
  })

  it('ローカルに無い冊子名はその名目で作成して公開（public: true）にする', async () => {
    const activity = makeActivity({ book: '新しい冊子' })
    fetchActivities.mockResolvedValue([activity])

    const result = await restoreMemos({ memos: [], books, session })

    expect(result.errors).toEqual([])
    const created = result.books.find((b) => b.name === '新しい冊子')
    expect(created).toBeTruthy()
    expect(created.public).toBe(true)
    expect(result.items[0].bookId).toBe(created.id)
    expect(result.added).toBe(1)
  })

  it('ローカルに同じ cmmId のメモがある場合は内容を更新し、冊子は移動しない', async () => {
    const activity = makeActivity({ book: 'カフェ' })
    fetchActivities.mockResolvedValue([activity])
    // cmmUpdatedAt と activity.updated_at が一致するので更新される
    const memo = makeMemo({ cmmId: 'act/1', cmmUpdatedAt: '2026-03-01T12:00:00Z' })

    const result = await restoreMemos({ memos: [memo], books, session })

    expect(result.errors).toEqual([])
    expect(result.updated).toBe(1)
    expect(result.added).toBe(0)
    expect(result.skipped).toBe(0)
    const item = result.items[0]
    // 内容は Activity 側で更新される
    expect(item.name).toBe('テスト珈琲店')
    expect(item.memo).toBe('リモートのメモ')
    expect(item.rating).toBe(4)
    expect(item.tags).toEqual({ amenity: 'cafe', name: 'テスト珈琲店' })
    expect(item.cmmId).toBe('act/1')
    expect(item.cmmUpdatedAt).toBe('2026-03-01T12:00:00Z')
    // 冊子は移動しない
    expect(item.bookId).toBe(DEFAULT_BOOK_ID)
  })

  it('同じ cmmId が無く復元先冊子に同じ OSM 型＋ID のメモがある場合は cmmId を付けて更新する', async () => {
    const activity = makeActivity({ book: 'カフェ' })
    fetchActivities.mockResolvedValue([activity])
    // 「カフェ」冊子に同じ施設が登録済み（cmmId なし）。内容は Activity と一致
    const memo = makeMemo({
      bookId: 'sb_cafe',
      name: 'テスト珈琲店',
      memo: 'リモートのメモ',
      rating: 4,
      tags: { amenity: 'cafe', name: 'テスト珈琲店' },
    })

    const result = await restoreMemos({ memos: [memo], books, session })

    expect(result.errors).toEqual([])
    expect(result.updated).toBe(1)
    expect(result.added).toBe(0)
    const item = result.items[0]
    expect(item.cmmId).toBe('act/1')
    expect(item.cmmUpdatedAt).toBe('2026-03-01T12:00:00Z')
    expect(item.name).toBe('テスト珈琲店')
    expect(item.bookId).toBe('sb_cafe')
  })

  it('cmmId 一致でも cmmUpdatedAt と updated_at が不一致なら競合としてスキップし上書きしない', async () => {
    const activity = makeActivity({ book: 'カフェ' })
    fetchActivities.mockResolvedValue([activity])
    // cmmUpdatedAt が activity.updated_at と異なる
    const memo = makeMemo({ cmmId: 'act/1', cmmUpdatedAt: '2026-01-01T00:00:00Z' })

    const result = await restoreMemos({ memos: [memo], books, session })

    expect(result.errors).toEqual([])
    expect(result.conflicts).toBe(1)
    expect(result.updated).toBe(0)
    expect(result.added).toBe(0)
    expect(result.skipped).toBe(0)
    // 内容はローカル側のまま（上書きされない）
    const item = result.items[0]
    expect(item.name).toBe('ローカルの名前')
    expect(item.memo).toBe('ローカルのメモ')
    expect(item.cmmUpdatedAt).toBe('2026-01-01T00:00:00Z')
  })

  it('（冊子＋施設）一致で内容が1つでも異なれば競合としてスキップし cmmId を付けない', async () => {
    const activity = makeActivity({ book: 'カフェ' })
    fetchActivities.mockResolvedValue([activity])
    // 「カフェ」冊子に同じ施設が登録済み（cmmId なし）。名前が異なる
    const memo = makeMemo({ bookId: 'sb_cafe' })

    const result = await restoreMemos({ memos: [memo], books, session })

    expect(result.errors).toEqual([])
    expect(result.conflicts).toBe(1)
    expect(result.updated).toBe(0)
    expect(result.added).toBe(0)
    const item = result.items[0]
    // cmmId は付かれず、内容は不変
    expect(item.cmmId).toBeUndefined()
    expect(item.name).toBe('ローカルの名前')
  })

  it('（冊子＋施設）一致でメモが別の cmmId を持つ場合は競合としてスキップする', async () => {
    const activity = makeActivity({ book: 'カフェ' })
    fetchActivities.mockResolvedValue([activity])
    const memo = makeMemo({
      bookId: 'sb_cafe',
      cmmId: 'act/9',
      name: 'テスト珈琲店',
      memo: 'リモートのメモ',
      rating: 4,
      tags: { amenity: 'cafe', name: 'テスト珈琲店' },
    })

    const result = await restoreMemos({ memos: [memo], books, session })

    expect(result.errors).toEqual([])
    expect(result.conflicts).toBe(1)
    expect(result.updated).toBe(0)
    expect(result.added).toBe(0)
    const item = result.items[0]
    // 別の cmmId を上書きされない
    expect(item.cmmId).toBe('act/9')
  })

  it('同名の複数冊子がある場合は ambiguous としてスキップする（cmmId 一致の経路は処理される）', async () => {
    const activity = makeActivity({ book: 'カフェ' })
    const activity2 = makeActivity({ id: 'act/2', osmid: 'node/2002', book: 'カフェ' })
    fetchActivities.mockResolvedValue([activity, activity2])
    // 同名の「カフェ」が2冊ある
    const ambiguousBooks = [
      ...books,
      { id: 'sb_cafe2', name: 'カフェ', createdAt: '2026-01-01T00:00:00.000Z', public: true },
    ]
    // cmmId 一致のメモ（デフォルト冊子）
    const cmmMemo = makeMemo({ cmmId: 'act/1', cmmUpdatedAt: '2026-03-01T12:00:00Z' })

    const result = await restoreMemos({ memos: [cmmMemo], books: ambiguousBooks, session })

    expect(result.errors).toEqual([])
    // cmmId 一致の経路は曖昧でも処理される（更新）
    expect(result.updated).toBe(1)
    // cmmId 不一致の新規追加は曖昧でスキップ
    expect(result.ambiguous).toBe(1)
    expect(result.added).toBe(0)
    expect(result.items).toHaveLength(1)
  })

  it('非公開の冊子への（冊子＋施設）一致は cmmId を付けないまま privateSkipped でスキップする', async () => {
    const activity = makeActivity({ book: 'デフォルト' })
    fetchActivities.mockResolvedValue([activity])
    // デフォルト冊子（非公開）に同じ施設が登録済み（cmmId なし、内容一致）
    const memo = makeMemo({
      name: 'テスト珈琲店',
      memo: 'リモートのメモ',
      rating: 4,
      tags: { amenity: 'cafe', name: 'テスト珈琲店' },
    })

    const result = await restoreMemos({ memos: [memo], books, session })

    expect(result.errors).toEqual([])
    expect(result.privateSkipped).toBe(1)
    expect(result.updated).toBe(0)
    expect(result.added).toBe(0)
    const item = result.items[0]
    // cmmId は付かれず、内容は不変
    expect(item.cmmId).toBeUndefined()
    expect(item.name).toBe('テスト珈琲店')
  })

  it('非公開の冊子への新規追加は cmmId を付けずに detached で追加する', async () => {
    const activity = makeActivity({ book: 'デフォルト' })
    fetchActivities.mockResolvedValue([activity])

    const result = await restoreMemos({ memos: [], books, session })

    expect(result.errors).toEqual([])
    expect(result.added).toBe(1)
    expect(result.detached).toBe(1)
    const item = result.items[0]
    expect(item.bookId).toBe(DEFAULT_BOOK_ID)
    expect(item.cmmId).toBeUndefined()
    expect(item.cmmUpdatedAt).toBeUndefined()
  })

  it('別冊子に同じ施設がある場合は追加する（複数冊子登録）', async () => {
    const activity = makeActivity({ book: 'カフェ' })
    fetchActivities.mockResolvedValue([activity])
    // デフォルト冊子に同じ施設が登録済み
    const memo = makeMemo()

    const result = await restoreMemos({ memos: [memo], books, session })

    expect(result.errors).toEqual([])
    expect(result.added).toBe(1)
    expect(result.updated).toBe(0)
    expect(result.items).toHaveLength(2)
    expect(result.items[1].bookId).toBe('sb_cafe')
    expect(result.items[1].cmmId).toBe('act/1')
    expect(result.items[0].bookId).toBe(DEFAULT_BOOK_ID) // 既存は不変
  })

  it('ごみ箱にあるメモと cmmId が一致する場合は復活せずスキップする', async () => {
    const activity = makeActivity({ book: 'カフェ' })
    fetchActivities.mockResolvedValue([activity])
    const memo = makeMemo({ cmmId: 'act/1', deletedAt: '2026-01-05T00:00:00.000Z' })

    const result = await restoreMemos({ memos: [memo], books, session })

    expect(result.errors).toEqual([])
    expect(result.skipped).toBe(1)
    expect(result.added).toBe(0)
    expect(result.updated).toBe(0)
    // ごみ箱のままであり
    expect(result.items).toHaveLength(1)
    expect(result.items[0].deletedAt).toBe('2026-01-05T00:00:00.000Z')
  })

  it('ごみ箱にあるメモと（冊子＋施設）が一致する場合は復活せずスキップする', async () => {
    const activity = makeActivity({ book: 'カフェ' })
    fetchActivities.mockResolvedValue([activity])
    const memo = makeMemo({ bookId: 'sb_cafe', deletedAt: '2026-01-05T00:00:00.000Z' })

    const result = await restoreMemos({ memos: [memo], books, session })

    expect(result.errors).toEqual([])
    expect(result.skipped).toBe(1)
    expect(result.added).toBe(0)
    expect(result.items).toHaveLength(1)
    expect(result.items[0].deletedAt).toBe('2026-01-05T00:00:00.000Z')
  })

  it('同じ施設が別冊子にごみ箱にある場合は、復元先冊子に追加する', async () => {
    const activity = makeActivity({ book: 'カフェ' })
    fetchActivities.mockResolvedValue([activity])
    // デフォルト冊子にごみ箱登録（復元先はカフェ）
    const memo = makeMemo({ deletedAt: '2026-01-05T00:00:00.000Z' })

    const result = await restoreMemos({ memos: [memo], books, session })

    expect(result.errors).toEqual([])
    expect(result.added).toBe(1)
    expect(result.skipped).toBe(0)
    expect(result.items).toHaveLength(2)
    expect(result.items[1].bookId).toBe('sb_cafe')
    expect(result.items[1].deletedAt).toBeUndefined()
  })

  it('冊子上限に達した場合はデフォルト冊子へ入れ、件数に含める', async () => {
    const activity = makeActivity({ book: '上限を超えたい' })
    const fullBooks = [
      ...books,
      // 上限（100冊）に達させる
      ...Array.from({ length: MAX_BOOKS - books.length }, (_, i) => ({
        id: `sb_fill_${i}`, name: `埋め ${i}`, createdAt: '2026-01-01T00:00:00.000Z', public: false,
      })),
    ]
    fetchActivities.mockResolvedValue([activity])

    const result = await restoreMemos({ memos: [], books: fullBooks, session })

    expect(result.errors).toEqual([])
    expect(result.added).toBe(1)
    expect(result.defaultBookFallback).toBe(1)
    expect(result.items[0].bookId).toBe(DEFAULT_BOOK_ID)
    expect(result.books).toEqual(fullBooks) // 新ブックは作られない
  })

  it('取得失敗ではローカルデータは一切変更せず、エラーを返す', async () => {
    fetchActivities.mockRejectedValue(new Error('接続できません'))
    const memos = [makeMemo()]
    const booksNow = books

    const result = await restoreMemos({ memos, books: booksNow, session })

    expect(result.errors).toHaveLength(1)
    expect(result.errors[0].kind).toBe('network')
    expect(result.items).toBe(memos) // 元の参照（変更なし）
    expect(result.books).toBe(booksNow) // 元の参照（変更なし）
    expect(result.added).toBe(0)
    expect(result.updated).toBe(0)
    expect(result.skipped).toBe(0)
  })

  it('セッションが無い場合は認証エラーで取得しない', async () => {
    const result = await restoreMemos({ memos: [makeMemo()], books, session: null })
    expect(result.errors).toHaveLength(1)
    expect(result.errors[0].kind).toBe('auth')
    expect(fetchActivities).not.toHaveBeenCalled()
    expect(result.items).toHaveLength(1)
  })

  it('cmmId / osmid が無い Activity はスキップする', async () => {
    fetchActivities.mockResolvedValue([
      { id: '', osmid: 'node/1', name: 'A', memo: '', book: 'カフェ' },
      { id: 'act/2', osmid: '', name: 'B', memo: '', book: 'カフェ' },
    ])
    const result = await restoreMemos({ memos: [], books, session })
    expect(result.errors).toEqual([])
    expect(result.skipped).toBe(2)
    expect(result.added).toBe(0)
    expect(result.items).toHaveLength(0)
  })

  it('tombstones・最終同期日時は変更されない', async () => {
    const activity = makeActivity({ book: 'カフェ' })
    fetchActivities.mockResolvedValue([activity])
    localStorage.setItem(CMM_TOMBSTONE_KEY, JSON.stringify(['old/act']))
    localStorage.setItem(CMM_LAST_SYNC_KEY, JSON.stringify('2026-01-01T00:00:00Z'))

    await restoreMemos({ memos: [], books, session })

    expect(JSON.parse(localStorage.getItem(CMM_TOMBSTONE_KEY))).toEqual(['old/act'])
    expect(JSON.parse(localStorage.getItem(CMM_LAST_SYNC_KEY))).toBe('2026-01-01T00:00:00Z')
    expect(localStorage.getItem(MEMOCHO_STORAGE_KEY)).toBeNull() // メモ帳自体には触れない
  })
})

describe('formatRestoreNotice', () => {
  it('成功時は件数サマリーと非公開冊子等の案内を含む', () => {
    const notice = formatRestoreNotice({
      errors: [], restoredBooks: 2, added: 3, updated: 1, skipped: 0, defaultBookFallback: 0,
    })
    expect(notice.kind).toBe('ok')
    expect(notice.text).toContain('2冊分復元しました')
    expect(notice.text).toContain('追加3件')
    expect(notice.text).toContain('更新1件')
    expect(notice.text).toContain('スキップ0件')
    expect(notice.text).toContain('非公開の冊子・まだ反映していない変更・空の冊子はこの操作では復元できません。')
  })

  it('失敗時はエラーメッセージを含む', () => {
    const notice = formatRestoreNotice({
      errors: [{ kind: 'network', message: '接続できません' }],
      restoredBooks: 0, added: 0, updated: 0, skipped: 0, defaultBookFallback: 0,
    })
    expect(notice.kind).toBe('err')
    expect(notice.text).toContain('復元失敗しました: 接続できません')
  })

  it('競合・曖昧・非公開取り込みがある場合のみそれらの件数を含む', () => {
    const notice = formatRestoreNotice({
      errors: [], restoredBooks: 1, added: 0, updated: 0, skipped: 0,
      conflicts: 2, ambiguous: 1, privateSkipped: 1, detached: 3, defaultBookFallback: 0,
    })
    expect(notice.kind).toBe('ok')
    expect(notice.text).toContain('競合でスキップ2件')
    expect(notice.text).toContain('同名の複数冊子がありスキップ1件')
    expect(notice.text).toContain('非公開の冊子に cmmId を付けて取り込めずスキップ1件')
    expect(notice.text).toContain('非公開の冊子へはサーバーと紐付けずに取り込んだ3件')
  })
})

describe('restoreMemos（book_key による冊子解決）', () => {
  const booksWithKey = [
    { id: DEFAULT_BOOK_ID, name: 'デフォルト', createdAt: null, public: false, bookKey: 'bk_default' },
    { id: 'sb_cafe', name: 'カフェ', createdAt: '2026-01-01T00:00:00.000Z', public: true, bookKey: 'bk_cafe' },
  ]

  it('book_key がローカルブックと一致し、名前が異なる場合、そのブックを参照し名前をリモートの名前に変える', async () => {
    const activity = makeActivity({ book_key: 'bk_cafe', book: 'カフェ（改名）' })
    fetchActivities.mockResolvedValue([activity])
    const result = await restoreMemos({ memos: [], books: booksWithKey, session })
    expect(result.errors).toEqual([])
    const cafe = result.books.find((b) => b.id === 'sb_cafe')
    expect(cafe.name).toBe('カフェ（改名）')
    expect(cafe.bookKey).toBe('bk_cafe')
    expect(result.items[0].bookId).toBe('sb_cafe')
  })

  it('book_key が一致し名前も同一の場合、ブックは不変', async () => {
    const activity = makeActivity({ book_key: 'bk_cafe', book: 'カフェ' })
    fetchActivities.mockResolvedValue([activity])
    const result = await restoreMemos({ memos: [], books: booksWithKey, session })
    expect(result.errors).toEqual([])
    const cafe = result.books.find((b) => b.id === 'sb_cafe')
    expect(cafe.name).toBe('カフェ')
    expect(cafe.bookKey).toBe('bk_cafe')
    expect(result.items[0].bookId).toBe('sb_cafe')
  })

  it('book_key が一致しないが名前が一致する場合、リモートの book_key を引き継ぐ', async () => {
    const activity = makeActivity({ book_key: 'bk_remote', book: 'カフェ' })
    fetchActivities.mockResolvedValue([activity])
    const result = await restoreMemos({ memos: [], books: booksWithKey, session })
    expect(result.errors).toEqual([])
    const cafe = result.books.find((b) => b.id === 'sb_cafe')
    expect(cafe.bookKey).toBe('bk_remote')
    expect(result.items[0].bookId).toBe('sb_cafe')
  })

  it('book_key・名前とも一致しない場合、新規作成しリモートの book_key を付与する', async () => {
    const activity = makeActivity({ book_key: 'bk_new', book: '新しい冊子' })
    fetchActivities.mockResolvedValue([activity])
    const result = await restoreMemos({ memos: [], books: booksWithKey, session })
    expect(result.errors).toEqual([])
    const created = result.books.find((b) => b.name === '新しい冊子')
    expect(created).toBeTruthy()
    expect(created.bookKey).toBe('bk_new')
    expect(created.public).toBe(true)
    expect(result.items[0].bookId).toBe(created.id)
  })
})

describe('restoreMemos（Issue #77 第1段階-6: ローカル施設の復元）', () => {
  function makeLocalFacility(overrides = {}) {
    return {
      type: 'local',
      id: 'uuid-1234',
      name: 'ローカルカフェ',
      lat: 35.1,
      lon: 139.1,
      tags: { name: 'ローカルカフェ' },
      memo: 'ローカルのメモ',
      rating: 0,
      bookId: DEFAULT_BOOK_ID,
      addedAt: '2026-01-01T00:00:00.000Z',
      ...overrides,
    }
  }

  const localActivity = (overrides = {}) => makeActivity({
    id: 'ACT-LOCAL-1',
    osmid: 'local/uuid-1234',
    name: 'ローカルカフェ',
    memo: 'リモートのメモ',
    rating: '5',
    latitude: 35.1,
    longitude: 139.1,
    tags: JSON.stringify({ name: 'ローカルカフェ' }),
    ...overrides,
  })

  it('osmid が local/... の Activity はローカル施設（type "local"、id は文字列）として取り込まれる', async () => {
    fetchActivities.mockResolvedValue([localActivity()])

    const result = await restoreMemos({ memos: [], books, session })

    expect(result.added).toBe(1)
    expect(result.updated).toBe(0)
    expect(result.skipped).toBe(0)
    expect(result.errors).toEqual([])
    expect(result.items).toHaveLength(1)
    const item = result.items[0]
    expect(item.type).toBe('local')
    expect(item.id).toBe('uuid-1234')
    expect(item.name).toBe('ローカルカフェ')
    expect(item.lat).toBe(35.1)
    expect(item.lon).toBe(139.1)
    expect(item.tags).toEqual({ name: 'ローカルカフェ' })
    expect(item.memo).toBe('リモートのメモ')
    expect(item.rating).toBe(5)
    expect(item.bookId).toBe('sb_cafe')
    expect(item.cmmId).toBe('ACT-LOCAL-1')
    expect(item.cmmUpdatedAt).toBe('2026-03-01T12:00:00Z')
  })

  it('復元先冊子に同じ osmid のローカル施設がある場合は cmmId を付けて更新する（重複しない）', async () => {
    const local = makeLocalFacility({
      bookId: 'sb_cafe',
      name: 'ローカルカフェ',
      memo: 'リモートのメモ',
      rating: 5,
    })
    fetchActivities.mockResolvedValue([localActivity({ id: 'ACT-LOCAL-2' })])

    const result = await restoreMemos({ memos: [local], books, session })

    expect(result.added).toBe(0)
    expect(result.updated).toBe(1)
    expect(result.skipped).toBe(0)
    expect(result.errors).toEqual([])
    expect(result.items).toHaveLength(1)
    expect(result.items[0].type).toBe('local')
    expect(result.items[0].id).toBe('uuid-1234')
    expect(result.items[0].cmmId).toBe('ACT-LOCAL-2')
    expect(result.items[0].cmmUpdatedAt).toBe('2026-03-01T12:00:00Z')
  })

  it('同じ osmid のローカル施設が cmmId を持ち Activity と cmmId が一致する場合は更新される', async () => {
    const local = makeLocalFacility({
      bookId: 'sb_cafe',
      name: 'ローカルカフェ',
      memo: 'ローカルのメモ',
      rating: 0,
      cmmId: 'ACT-LOCAL-3',
      cmmUpdatedAt: '2026-03-01T12:00:00Z',
    })
    fetchActivities.mockResolvedValue([localActivity({ id: 'ACT-LOCAL-3', memo: '更新されたリモートのメモ' })])

    const result = await restoreMemos({ memos: [local], books, session })

    expect(result.updated).toBe(1)
    expect(result.added).toBe(0)
    expect(result.skipped).toBe(0)
    expect(result.items).toHaveLength(1)
    expect(result.items[0].memo).toBe('更新されたリモートのメモ')
    expect(result.items[0].cmmId).toBe('ACT-LOCAL-3')
  })

  it('ごみ箱にあるローカル施設（同じ osmid）は復活せずスキップされる', async () => {
    const local = makeLocalFacility({
      bookId: 'sb_cafe',
      deletedAt: '2026-01-02T00:00:00.000Z',
    })
    fetchActivities.mockResolvedValue([localActivity({ id: 'ACT-LOCAL-4' })])

    const result = await restoreMemos({ memos: [local], books, session })

    expect(result.added).toBe(0)
    expect(result.updated).toBe(0)
    expect(result.skipped).toBe(1)
    expect(result.errors).toEqual([])
    expect(result.items).toHaveLength(1)
    expect(result.items[0].deletedAt).toBe('2026-01-02T00:00:00.000Z')
    expect(result.items[0].cmmId).toBeUndefined()
  })

  it('通常（node/...）の Activity は引き続き復元される', async () => {
    const local = makeLocalFacility()
    const activity = makeActivity()
    fetchActivities.mockResolvedValue([activity])

    const result = await restoreMemos({ memos: [local], books, session })

    expect(result.added).toBe(1)
    expect(result.updated).toBe(0)
    expect(result.skipped).toBe(0)
    expect(result.items).toHaveLength(2)
    expect(result.items[0]).toEqual(local) // ローカル施設はそのまま
  })
})
