// @vitest-environment jsdom
/**
 * (CMM同期、ピースC) useCmmSync フックのテスト
 *
 * syncMemos（cmmSync.js）だけをモックし、フック側の「結果適用・状態管理・
 * 最終同期時刻の保存」を検証する。ネットワークにはアクセスしない。
 *
 * 検証内容:
 * - runSync は 現在のメモ・冊子・墓碑・認証情報を syncMemos に渡す
 * - created/updated → 対応するメモに cmmId と cmmUpdatedAt が保存される
 * - deleted → 墓碑リストから除去され、その cmmId を持つメモの cmmId もクリアされる
 * - imported update-memo → 既存メモにリモートの新しい内容が反映される
 * - imported new-memo → 共有メモとして追加される
 * - new-memo で未知のブック名（createBook）→ 新しいブックが作成され公開される
 * - new-memo でキーが重複 → 追加されない
 * - lastSyncAt → localStorage（machi-cmm-last-sync-v1）に保存され state へ反映
 * - syncMemos が例外を投げたら → 空の結果＋errors にエラー、lastSyncAt は更新されない
 * - 認証情報は localStorage に保存されない（呼び出し引数として一度だけ渡される）
 * - （ピースJ）result に userId（公開ユーザーID）が含まれ、パスワードは含まず、
 *   localStorage には書かれない
 * - （ピースL）同期を実行したら使った 公開ユーザーID が localStorage
 *   （machi-cmm-last-userid-v1）に保存され state に反映される
 * - syncing フラグが同期実行中に true、完了後に false
 * - dismissResult で結果がクリアされる
 * - loadLastSyncAt / saveLastSyncAt のユニット挙動
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import { useCmmSync, CMM_LAST_SYNC_KEY, CMM_LAST_USERID_KEY, loadLastSyncAt, saveLastSyncAt, loadLastUserId, saveLastUserId } from '../useCmmSync'
import { syncMemos, CmmError } from '../../utils/cmmSync'
import { resetMemochoStore } from '../useMemocho'
import { resetScrapbooksStore } from '../useScrapbooks'
import { loadMemocho, MEMOCHO_STORAGE_KEY } from '../../utils/memocho'
import { loadScrapbooks, SCRAPBOOKS_STORAGE_KEY } from '../../utils/scrapbooks'
import { CMM_TOMBSTONE_KEY, loadCmmTombstones } from '../../utils/cmmTombstones'

vi.mock('../../utils/cmmSync', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, syncMemos: vi.fn() }
})

function makeMemo(overrides = {}) {
  return {
    type: 'node',
    id: 1001,
    name: 'テスト珈琲店',
    lat: 34.85,
    lon: 135.5,
    memo: '',
    rating: 0,
    bookId: 'default',
    ...overrides,
  }
}

function seedMemos(items) {
  localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify(items))
}

function seedBooks(books) {
  localStorage.setItem(SCRAPBOOKS_STORAGE_KEY, JSON.stringify(books))
}

function seedTombstones(ids) {
  localStorage.setItem(CMM_TOMBSTONE_KEY, JSON.stringify(ids))
}

const okResult = (overrides = {}) => ({
  created: [],
  updated: [],
  deleted: [],
  imported: [],
  errors: [],
  lastSyncAt: '2026-01-18T14:32:00Z',
  ...overrides,
})

beforeEach(() => {
  localStorage.clear()
  resetMemochoStore()
  resetScrapbooksStore()
  vi.clearAllMocks()
  syncMemos.mockResolvedValue(okResult())
})

afterEach(() => {
  localStorage.clear()
  resetMemochoStore()
  resetScrapbooksStore()
  vi.restoreAllMocks()
})

it('別端末で削除された冊子を取り除き、その端末に残るメモはデフォルトに移す', async () => {
  seedBooks([
    { id: 'default', name: 'デフォルト', bookKey: 'default-key' },
    { id: 'old-local', name: '削除済み', bookKey: 'deleted-book', public: true },
  ])
  seedMemos([makeMemo({ bookId: 'old-local', memo: 'この端末で追加したメモ' })])
  syncMemos.mockResolvedValue(okResult({ deletedBookKeys: ['deleted-book'] }))

  const { result } = renderHook(() => useCmmSync())
  await act(async () => { await result.current.runSync({ userid: 'user' }) })

  const books = JSON.parse(localStorage.getItem(SCRAPBOOKS_STORAGE_KEY))
  expect(books.map((book) => book.bookKey)).toEqual(['default-key'])
  expect(loadMemocho()).toEqual([expect.objectContaining({ bookId: 'default', memo: 'この端末で追加したメモ' })])
})

describe('runSync の引数', () => {
  it('現在のメモ・冊子・墓碑・認証情報を syncMemos に渡す', async () => {
    seedMemos([makeMemo()])
    seedBooks([{ id: 'default', name: 'デフォルト', createdAt: '2026-01-01T00:00:00Z', public: true }])
    seedTombstones(['act/9'])

    const { result } = renderHook(() => useCmmSync())
    await act(async () => {
      await result.current.runSync({ userid: 'user' })
    })

    expect(syncMemos).toHaveBeenCalledTimes(1)
    expect(syncMemos).toHaveBeenCalledWith({
      memos: expect.arrayContaining([expect.objectContaining({ type: 'node', id: 1001 })]),
      books: expect.arrayContaining([expect.objectContaining({ id: 'default', public: true })]),
      tombstones: ['act/9'],
      deletedBookKeys: [],
      session: { userid: 'user' },
    })
  })

  it('最終同期時刻は表示に使い、全件取得するエンジンへの条件に使わない', async () => {
    const lastSyncAt = '2026-01-01T00:00:00Z'
    localStorage.setItem(CMM_LAST_SYNC_KEY, JSON.stringify(lastSyncAt))
    const { result } = renderHook(() => useCmmSync())
    expect(result.current.lastSyncAt).toBe(lastSyncAt)
    await act(async () => {
      await result.current.runSync({ userid: 'u', osm_id: 12 })
    })
    expect(syncMemos.mock.calls[0][0]).not.toHaveProperty('lastSyncAt')
  })
})

describe('同期結果の適用', () => {
  it('取得した空の非公開冊子と説明文をローカルへ保存する', async () => {
    syncMemos.mockResolvedValue(okResult({
      importedBooks: [{
        bookKey: 'private', name: '非公開の空冊子', public: false,
        description: '保存した説明', cmmDescription: '保存した説明', cmmPublic: false,
      }],
    }))
    const { result } = renderHook(() => useCmmSync())
    await act(async () => {
      await result.current.runSync({ userid: '表示名', osm_id: 12 })
    })
    expect(loadScrapbooks()).toContainEqual(expect.objectContaining({
      bookKey: 'private', name: '非公開の空冊子', public: false, description: '保存した説明',
    }))
  })

  it('created → 対応するメモに cmmId と cmmUpdatedAt が保存される', async () => {
    seedMemos([makeMemo()])
    const { result } = renderHook(() => useCmmSync())
    syncMemos.mockResolvedValue(
      okResult({ created: [{ id: 'act/11', osmid: 'node/1001', localBookId: 'default', updated_at: '2026-01-18T14:32:00Z' }] })
    )

    await act(async () => {
      await result.current.runSync({ userid: 'u' })
    })

    const item = loadMemocho().find((it) => it.type === 'node' && it.id === 1001)
    expect(item.cmmId).toBe('act/11')
    expect(item.cmmUpdatedAt).toBe('2026-01-18T14:32:00Z')
  })

  it('updated → 同様に cmmId と cmmUpdatedAt が保存される', async () => {
    seedMemos([makeMemo({ cmmId: 'act/12' })])
    const { result } = renderHook(() => useCmmSync())
    syncMemos.mockResolvedValue(
      okResult({ updated: [{ id: 'act/12', osmid: 'node/1001', localBookId: 'default', updated_at: '2026-01-19T00:00:00Z' }] })
    )

    await act(async () => {
      await result.current.runSync({ userid: 'u' })
    })

    const item = loadMemocho().find((it) => it.type === 'node' && it.id === 1001)
    expect(item.cmmId).toBe('act/12')
    expect(item.cmmUpdatedAt).toBe('2026-01-19T00:00:00Z')
  })

  it('(Issue #77 第1段階-6) osmid が local/... の created/updated はローカル施設に cmmId を付与する', async () => {
    const local = {
      type: 'local',
      id: 'uuid-1234',
      name: 'ローカルカフェ',
      lat: 35.1,
      lon: 139.1,
      memo: '',
      rating: 0,
      bookId: 'default',
    }
    seedMemos([local])
    const { result } = renderHook(() => useCmmSync())
    syncMemos.mockResolvedValue(okResult({
      created: [{ id: 'act/local-1', osmid: 'local/uuid-1234', localBookId: 'default', updated_at: '2026-01-18T14:32:00Z' }],
      updated: [{ id: 'act/local-2', osmid: 'local/uuid-1234', localBookId: 'default', updated_at: '2026-01-18T14:32:00Z' }],
    }))

    await act(async () => {
      await result.current.runSync({ userid: 'u' })
    })

    const item = loadMemocho().find((it) => it.type === 'local')
    expect(item.cmmId).toBe('act/local-2')
    expect(item.cmmUpdatedAt).toBe('2026-01-18T14:32:00Z')
  })

  it('(Issue #76 V4) 同一 osmid が 2 冊子にあるとき、created の書き戻しは各所属冊子に限定される', async () => {
    seedBooks([
      { id: 'default', name: 'デフォルト', createdAt: '2026-01-01T00:00:00Z', public: false },
      { id: 'b-a', name: '冊子A', createdAt: '2026-01-01T00:00:00Z', public: true },
      { id: 'b-b', name: '冊子B', createdAt: '2026-01-01T00:00:00Z', public: true },
    ])
    seedMemos([
      makeMemo({ bookId: 'b-a' }),
      makeMemo({ bookId: 'b-b' }),
    ])
    const { result } = renderHook(() => useCmmSync())
    syncMemos.mockResolvedValue(
      okResult({
        created: [
          { id: 'act/a1', osmid: 'node/1001', book: '冊子A', localBookId: 'b-a', updated_at: '2026-01-18T14:32:00Z' },
          { id: 'act/b1', osmid: 'node/1001', book: '冊子B', localBookId: 'b-b', updated_at: '2026-01-18T14:32:00Z' },
        ],
      })
    )

    await act(async () => {
      await result.current.runSync({ userid: 'u' })
    })

    const items = loadMemocho()
    const memoA = items.find((it) => it.type === 'node' && it.id === 1001 && it.bookId === 'b-a')
    const memoB = items.find((it) => it.type === 'node' && it.id === 1001 && it.bookId === 'b-b')
    // 各メモはそれぞれの冊子に正しい cmmId が書かれ、混線しない
    expect(memoA.cmmId).toBe('act/a1')
    expect(memoB.cmmId).toBe('act/b1')
  })

  it('(Issue #76 W3) 同一 osmid が同名の 2 冊子にあるとき、created の書き戻しは localBookId で各所属冊子に限定される', async () => {
    seedBooks([
      { id: 'default', name: 'デフォルト', createdAt: '2026-01-01T00:00:00Z', public: false },
      { id: 'b-a', name: '同名', createdAt: '2026-01-01T00:00:00Z', public: true },
      { id: 'b-b', name: '同名', createdAt: '2026-01-01T00:00:00Z', public: true },
    ])
    seedMemos([
      makeMemo({ bookId: 'b-a' }),
      makeMemo({ bookId: 'b-b' }),
    ])
    const { result } = renderHook(() => useCmmSync())
    syncMemos.mockResolvedValue(
      okResult({
        created: [
          { id: 'act/a1', osmid: 'node/1001', book: '同名', localBookId: 'b-a', updated_at: '2026-01-18T14:32:00Z' },
          { id: 'act/b1', osmid: 'node/1001', book: '同名', localBookId: 'b-b', updated_at: '2026-01-18T14:32:00Z' },
        ],
      })
    )

    await act(async () => {
      await result.current.runSync({ userid: 'u' })
    })

    const items = loadMemocho()
    const memoA = items.find((it) => it.type === 'node' && it.id === 1001 && it.bookId === 'b-a')
    const memoB = items.find((it) => it.type === 'node' && it.id === 1001 && it.bookId === 'b-b')
    // 同名の 2 冊子が混線しない：localBookId で各所属冊子に正しい cmmId が書かれる
    expect(memoA.cmmId).toBe('act/a1')
    expect(memoB.cmmId).toBe('act/b1')
    // localBookId で両方解決されたため保留件数は 0
    expect(result.current.result.unresolved).toBe(0)
  })

  it('deleted → 墓碑リストから除去され、その cmmId を持つメモの cmmId もクリアされる', async () => {
    seedMemos([makeMemo({ cmmId: 'act/5' })])
    seedTombstones(['act/5', 'act/9'])
    const { result } = renderHook(() => useCmmSync())
    syncMemos.mockResolvedValue(okResult({ deleted: ['act/5'] }))

    await act(async () => {
      await result.current.runSync({ userid: 'u' })
    })

    expect(loadCmmTombstones()).toEqual(['act/9'])
    const item = loadMemocho().find((it) => it.type === 'node' && it.id === 1001)
    expect(item.cmmId).toBe('')
  })

  it('(Issue #76 W1) 同一 osmid が 2 冊子に別 cmmId で登録されたとき、deleted が A の cmmId のみなら A だけクリアされ B は維持される', async () => {
    seedBooks([
      { id: 'default', name: 'デフォルト', createdAt: '2026-01-01T00:00:00Z', public: false },
      { id: 'b-a', name: '冊子A', createdAt: '2026-01-01T00:00:00Z', public: true },
      { id: 'b-b', name: '冊子B', createdAt: '2026-01-01T00:00:00Z', public: true },
    ])
    seedMemos([
      makeMemo({ bookId: 'b-a', cmmId: 'act/a1', cmmUpdatedAt: '2026-01-10T00:00:00Z', memo: 'Aのメモ', rating: 5 }),
      makeMemo({ bookId: 'b-b', cmmId: 'act/b1', cmmUpdatedAt: '2026-01-10T00:00:00Z', memo: 'Bのメモ', rating: 4 }),
    ])
    seedTombstones(['act/a1', 'act/b1'])
    const { result } = renderHook(() => useCmmSync())
    syncMemos.mockResolvedValue(okResult({ deleted: ['act/a1'] }))

    await act(async () => {
      await result.current.runSync({ userid: 'u' })
    })

    const items = loadMemocho()
    const memoA = items.find((it) => it.type === 'node' && it.id === 1001 && it.bookId === 'b-a')
    const memoB = items.find((it) => it.type === 'node' && it.id === 1001 && it.bookId === 'b-b')
    // A の登録だけがクリアされる
    expect(memoA.cmmId).toBe('')
    expect(memoA.cmmUpdatedAt).toBe('')
    // B の登録は cmmId・メモ・評価が維持される（他冊子の登録を壊さない）
    expect(memoB.cmmId).toBe('act/b1')
    expect(memoB.memo).toBe('Bのメモ')
    expect(memoB.rating).toBe(4)
    // 墓碑リストの挙動は従来どおり（A の cmmId のみ除去）
    expect(loadCmmTombstones()).toEqual(['act/b1'])
  })

  it('imported update-memo → 既存メモにリモートの新しい内容が反映される', async () => {
    seedMemos([makeMemo()])
    const { result } = renderHook(() => useCmmSync())
    syncMemos.mockResolvedValue(
      okResult({
        imported: [
          {
            type: 'update-memo',
            key: 'node/1001',
            cmmId: 'act/21',
            cmmUpdatedAt: '2026-02-01T00:00:00Z',
            name: '改名珈琲店',
            memo: 'リモートのメモ',
            rating: 4,
            bookName: 'デフォルト',
            bookId: 'default',
            createBook: false,
          },
        ],
      })
    )

    await act(async () => {
      await result.current.runSync({ userid: 'u' })
    })

    const item = loadMemocho().find((it) => it.type === 'node' && it.id === 1001)
    expect(item.name).toBe('改名珈琲店')
    expect(item.memo).toBe('リモートのメモ')
    expect(item.rating).toBe(4)
    expect(item.cmmId).toBe('act/21')
    expect(item.cmmUpdatedAt).toBe('2026-02-01T00:00:00Z')
  })

  it('imported new-memo → 共有メモとして追加される', async () => {
    const { result } = renderHook(() => useCmmSync())
    syncMemos.mockResolvedValue(
      okResult({
        imported: [
          {
            type: 'new-memo',
            key: 'way/2002',
            cmmId: 'act/31',
            cmmUpdatedAt: '2026-02-01T00:00:00Z',
            name: '遠くの公園',
            memo: '',
            rating: 0,
            bookName: 'デフォルト',
            bookId: 'default',
            createBook: false,
            lat: 35.0,
            lon: 135.77,
          },
        ],
      })
    )

    await act(async () => {
      await result.current.runSync({ userid: 'u' })
    })

    const items = loadMemocho()
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      type: 'way',
      id: 2002,
      name: '遠くの公園',
      lat: 35.0,
      lon: 135.77,
      bookId: 'default',
      cmmId: 'act/31',
      cmmUpdatedAt: '2026-02-01T00:00:00Z',
    })
  })

  it('(ピースG0) imported new-memo に tags がある → メモに tags が保存される', async () => {
    const { result } = renderHook(() => useCmmSync())
    syncMemos.mockResolvedValue(
      okResult({
        imported: [
          {
            type: 'new-memo',
            key: 'node/3003',
            cmmId: 'act/41',
            cmmUpdatedAt: '2026-02-01T00:00:00Z',
            name: '喫茶店',
            memo: '',
            rating: 0,
            bookName: 'デフォルト',
            bookId: 'default',
            createBook: false,
            lat: 35.0,
            lon: 135.77,
            tags: { amenity: 'cafe', 'name:ja': '喫茶店' },
          },
        ],
      })
    )

    await act(async () => {
      await result.current.runSync({ userid: 'u' })
    })

    const item = loadMemocho().find((it) => it.type === 'node' && it.id === 3003)
    expect(item).toMatchObject({ name: '喫茶店', cmmId: 'act/41' })
    expect(item.tags).toEqual({ amenity: 'cafe', 'name:ja': '喫茶店' })
  })

  it('(ピースG0) imported new-memo に tags が無さ → 従来どおり tags: null', async () => {
    const { result } = renderHook(() => useCmmSync())
    syncMemos.mockResolvedValue(
      okResult({
        imported: [
          {
            type: 'new-memo',
            key: 'node/3004',
            cmmId: 'act/42',
            cmmUpdatedAt: '2026-02-01T00:00:00Z',
            name: '旧投稿',
            memo: '',
            rating: 0,
            bookName: 'デフォルト',
            bookId: 'default',
            createBook: false,
            lat: 35.0,
            lon: 135.77,
          },
        ],
      })
    )

    await act(async () => {
      await result.current.runSync({ userid: 'u' })
    })

    const item = loadMemocho().find((it) => it.type === 'node' && it.id === 3004)
    expect(item.tags).toBeNull()
  })

  it('(ピースG0) imported update-memo に tags がある → 既存メモの tags が更新される', async () => {
    seedMemos([makeMemo({ tags: { amenity: 'cafe' } })])
    const { result } = renderHook(() => useCmmSync())
    syncMemos.mockResolvedValue(
      okResult({
        imported: [
          {
            type: 'update-memo',
            key: 'node/1001',
            cmmId: 'act/21',
            cmmUpdatedAt: '2026-02-01T00:00:00Z',
            name: '改名珈琲店',
            memo: 'リモートのメモ',
            rating: 4,
            bookName: 'デフォルト',
            bookId: 'default',
            createBook: false,
            tags: { amenity: 'cafe', wheelchair: 'yes' },
          },
        ],
      })
    )

    await act(async () => {
      await result.current.runSync({ userid: 'u' })
    })

    const item = loadMemocho().find((it) => it.type === 'node' && it.id === 1001)
    expect(item.tags).toEqual({ amenity: 'cafe', wheelchair: 'yes' })
  })

  it('(ピースG0) imported update-memo に tags が無さ → ローカル側の tags は維持される', async () => {
    seedMemos([makeMemo({ tags: { amenity: 'cafe' } })])
    const { result } = renderHook(() => useCmmSync())
    syncMemos.mockResolvedValue(
      okResult({
        imported: [
          {
            type: 'update-memo',
            key: 'node/1001',
            cmmId: 'act/21',
            cmmUpdatedAt: '2026-02-01T00:00:00Z',
            name: '改名珈琲店',
            memo: 'リモートのメモ',
            rating: 4,
            bookName: 'デフォルト',
            bookId: 'default',
            createBook: false,
          },
        ],
      })
    )

    await act(async () => {
      await result.current.runSync({ userid: 'u' })
    })

    const item = loadMemocho().find((it) => it.type === 'node' && it.id === 1001)
    expect(item.name).toBe('改名珈琲店')
    expect(item.tags).toEqual({ amenity: 'cafe' })
  })

  it('new-memo で未知のブック名（createBook）→ 新しいブックが作成され公開される', async () => {
    seedBooks([{ id: 'default', name: 'デフォルト', createdAt: '2026-01-01T00:00:00Z', public: false }])
    const { result } = renderHook(() => useCmmSync())
    syncMemos.mockResolvedValue(
      okResult({
        imported: [
          {
            type: 'new-memo',
            key: 'way/2002',
            cmmId: 'act/31',
            cmmUpdatedAt: '2026-02-01T00:00:00Z',
            name: '遠くの公園',
            memo: '',
            rating: 0,
            bookName: 'ハイキング',
            bookId: null,
            createBook: true,
            lat: 35.0,
            lon: 135.77,
          },
        ],
      })
    )

    await act(async () => {
      await result.current.runSync({ userid: 'u' })
    })

    const books = loadScrapbooks()
    const hiking = books.find((b) => b.name === 'ハイキング')
    expect(hiking).toBeTruthy()
    expect(hiking.public).toBe(true)
    const item = loadMemocho().find((it) => it.type === 'way' && it.id === 2002)
    expect(item.bookId).toBe(hiking.id)
  })

  // (ピースH) 上限（100冊）に達していて新規ブックが作れない場合、
  // メモは取り込まれ「デフォルト」に入る
  it('new-memo（createBook）で上限（100冊）に達している → ブックは作られずメモは「デフォルト」に入る', async () => {
    // デフォルト＋99冊（合計100冊）をシード
    const books = [{ id: 'default', name: 'デフォルト', createdAt: '2026-01-01T00:00:00Z', public: false }]
    for (let i = 1; i < 100; i += 1) {
      books.push({ id: `sb_${String(i).padStart(3, '0')}`, name: `カテゴリ${i}`, createdAt: null, public: false })
    }
    seedBooks(books)
    const { result } = renderHook(() => useCmmSync())
    syncMemos.mockResolvedValue(
      okResult({
        imported: [
          {
            type: 'new-memo',
            key: 'way/2002',
            cmmId: 'act/31',
            cmmUpdatedAt: '2026-02-01T00:00:00Z',
            name: '遠くの公園',
            memo: '',
            rating: 0,
            bookName: 'ハイキング',
            bookId: null,
            createBook: true,
            lat: 35.0,
            lon: 135.77,
          },
        ],
      })
    )

    await act(async () => {
      await result.current.runSync({ userid: 'u' })
    })

    // ブックは100冊のまま（「ハイキング」は作られない）
    const storedBooks = loadScrapbooks()
    expect(storedBooks).toHaveLength(100)
    expect(storedBooks.some((b) => b.name === 'ハイキング')).toBe(false)
    // メモは「デフォルト」に追加される
    const item = loadMemocho().find((it) => it.type === 'way' && it.id === 2002)
    expect(item).toBeTruthy()
    expect(item.bookId).toBe('default')
    expect(item.cmmId).toBe('act/31')
  })

  it('new-memo でキーが重複 → 追加されない', async () => {
    seedMemos([makeMemo({ type: 'way', id: 2002, name: '既存の公園' })])
    const { result } = renderHook(() => useCmmSync())
    syncMemos.mockResolvedValue(
      okResult({
        imported: [
          {
            type: 'new-memo',
            key: 'way/2002',
            cmmId: 'act/31',
            cmmUpdatedAt: '2026-02-01T00:00:00Z',
            name: '遠くの公園',
            memo: '',
            rating: 0,
            bookName: 'デフォルト',
            bookId: 'default',
            createBook: false,
            lat: 35.0,
            lon: 135.77,
          },
        ],
      })
    )

    await act(async () => {
      await result.current.runSync({ userid: 'u' })
    })

    const items = loadMemocho()
    expect(items).toHaveLength(1)
    expect(items[0].name).toBe('既存の公園')
  })
})

describe('migrated（サーバー側で OpenStreetMap ID に切り替わった手動追加施設）', () => {
  const local = {
    type: 'local',
    id: 'uuid-1234',
    name: 'ローカルカフェ',
    lat: 35.1,
    lon: 139.1,
    memo: '',
    rating: 0,
    bookId: 'default',
    cmmId: 'act/local-1',
  }

  it('ローカル施設が OSM ID へ付け替わり、リモートの内容が反映される', async () => {
    seedMemos([local])
    const { result } = renderHook(() => useCmmSync())
    syncMemos.mockResolvedValue(okResult({
      migrated: [{
        type: 'migrate-local',
        uuid: 'uuid-1234',
        localKey: 'local/uuid-1234',
        osmType: 'node',
        osmId: '778899',
        key: 'node/778899',
        cmmId: 'act/local-1',
        cmmUpdatedAt: '2026-02-01T00:00:00Z',
        name: 'ローカルカフェ（登録後）',
        memo: '',
        rating: 0,
        bookId: 'default',
      }],
    }))

    await act(async () => {
      await result.current.runSync({ userid: 'u' })
    })

    const items = loadMemocho()
    expect(items.find((it) => it.type === 'local' && it.id === 'uuid-1234')).toBeUndefined()
    const item = items.find((it) => it.type === 'node' && it.id === 778899)
    expect(item).toBeDefined()
    expect(item.name).toBe('ローカルカフェ（登録後）')
    expect(item.cmmId).toBe('act/local-1')
    expect(item.cmmUpdatedAt).toBe('2026-02-01T00:00:00Z')
    // 付け替え通知が記録される（メモ帳画面のバナー）
    const notices = JSON.parse(localStorage.getItem('machi-migration-notices-v1'))
    expect(notices).toContainEqual(expect.objectContaining({ name: 'ローカルカフェ（登録後）', key: 'node/778899' }))
  })

  it('付け替え先キーが同じ冊子にある競合時は local/<UUID> を残す', async () => {
    seedMemos([local, makeMemo({ type: 'node', id: 778899 })])
    const { result } = renderHook(() => useCmmSync())
    syncMemos.mockResolvedValue(okResult({
      migrated: [{
        type: 'migrate-local',
        uuid: 'uuid-1234',
        localKey: 'local/uuid-1234',
        osmType: 'node',
        osmId: '778899',
        key: 'node/778899',
        cmmId: 'act/local-1',
        cmmUpdatedAt: '2026-02-01T00:00:00Z',
        name: 'ローカルカフェ（登録後）',
        memo: '',
        rating: 0,
        bookId: 'default',
      }],
    }))

    await act(async () => {
      await result.current.runSync({ userid: 'u' })
    })

    // ローカル施設はそのまま残る（二重にはならないが、上書きもしない）
    const kept = loadMemocho().find((it) => it.type === 'local' && it.id === 'uuid-1234')
    expect(kept).toBeDefined()
    expect(kept.cmmId).toBe('act/local-1')
  })
})

describe('最終同期時刻', () => {
  it('成功したら localStorage（machi-cmm-last-sync-v1）に保存され state へ反映される', async () => {
    const { result } = renderHook(() => useCmmSync())
    await act(async () => {
      await result.current.runSync({ userid: 'u' })
    })

    expect(loadLastSyncAt()).toBe('2026-01-18T14:32:00Z')
    expect(JSON.parse(localStorage.getItem(CMM_LAST_SYNC_KEY))).toBe('2026-01-18T14:32:00Z')
    expect(result.current.lastSyncAt).toBe('2026-01-18T14:32:00Z')
  })

  it('saveLastSyncAt(null) だと何も保存されない', () => {
    saveLastSyncAt(null)
    expect(localStorage.getItem(CMM_LAST_SYNC_KEY)).toBeNull()
    expect(loadLastSyncAt()).toBeNull()
  })

  it('壊れた保存値は loadLastSyncAt が null で返す', () => {
    localStorage.setItem(CMM_LAST_SYNC_KEY, '{壊れたJSON')
    expect(loadLastSyncAt()).toBeNull()
  })
})

describe('最後のユーザーID', () => {
  it('同期後に OSM 表示名を保存し、公開マップ ID も表示名になる', async () => {
    const { result } = renderHook(() => useCmmSync())
    await act(async () => {
      await result.current.runSync({ userid: 'user1', osm_id: 12 })
    })

    expect(JSON.parse(localStorage.getItem(CMM_LAST_USERID_KEY))).toBe('user1')
    expect(result.current.lastUserId).toBe('user1')
  })

  it('公開ユーザーID が空なら保存されず lastUserId は null', async () => {
    const { result } = renderHook(() => useCmmSync())
    await act(async () => {
      await result.current.runSync({ userid: '' })
    })

    expect(localStorage.getItem(CMM_LAST_USERID_KEY)).toBeNull()
    expect(result.current.lastUserId).toBeNull()
  })

  it('saveLastUserId(null) だと何も保存されない', () => {
    saveLastUserId(null)
    expect(localStorage.getItem(CMM_LAST_USERID_KEY)).toBeNull()
    expect(loadLastUserId()).toBeNull()
  })

  it('壊れた保存値は loadLastUserId が null で返す', () => {
    localStorage.setItem(CMM_LAST_USERID_KEY, '{壊れたJSON')
    expect(loadLastUserId()).toBeNull()
  })
})

describe('エラー時の挙動', () => {
  it('syncMemos が CmmError を投げたら → 空の結果＋errors、lastSyncAt は更新されない', async () => {
    const { result } = renderHook(() => useCmmSync())
    syncMemos.mockRejectedValue(new CmmError({ kind: 'auth', message: '認証に失敗しました' }))

    await act(async () => {
      await result.current.runSync({ userid: 'u' })
    })

    expect(result.current.status).toBe('done')
    expect(result.current.result.errors).toEqual([
      expect.objectContaining({ kind: 'auth', message: '認証に失敗しました' }),
    ])
    expect(result.current.lastSyncAt).toBeNull()
    expect(localStorage.getItem(CMM_LAST_SYNC_KEY)).toBeNull()
  })

  it('syncMemos が network エラーを投げても runSync 自体は投げない', async () => {
    const { result } = renderHook(() => useCmmSync())
    syncMemos.mockRejectedValue(new CmmError({ kind: 'network', message: '通信エラー' }))

    await act(async () => {
      await result.current.runSync({ userid: 'u' })
    })

    expect(result.current.result.errors).toEqual([expect.objectContaining({ kind: 'network' })])
  })
})

describe('状態管理', () => {
  it('syncing フラグが同期実行中に true、完了後に false になる', async () => {
    let resolveSync
    syncMemos.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSync = () => resolve(okResult())
        })
    )
    const { result } = renderHook(() => useCmmSync())

    let pending
    act(() => {
      pending = result.current.runSync({ userid: 'u' })
    })
    await waitFor(() => expect(result.current.syncing).toBe(true))

    await act(async () => {
      resolveSync()
      await pending
    })
    expect(result.current.syncing).toBe(false)
    expect(result.current.status).toBe('done')
  })

  it('dismissResult で結果がクリアされ idle に戻る', async () => {
    const { result } = renderHook(() => useCmmSync())
    await act(async () => {
      await result.current.runSync({ userid: 'u' })
    })
    expect(result.current.result).not.toBeNull()

    act(() => {
      result.current.dismissResult()
    })
    expect(result.current.result).toBeNull()
    expect(result.current.status).toBe('idle')
  })

  it('前回と別のアカウントでは同期せず、公開ユーザーIDを維持する', async () => {
    const { result } = renderHook(() => useCmmSync())
    await act(async () => {
      await result.current.runSync({ userid: 'user1', osm_id: 12 })
      await result.current.runSync({ userid: 'user1', osm_id: 13 })
    })

    expect(syncMemos).toHaveBeenCalledTimes(1)
    expect(result.current.result.errors).toEqual([
      expect.objectContaining({ kind: 'auth', code: 'osm_account_changed' }),
    ])
    expect(loadLastUserId()).toBe('user1')
  })

  it('公開マップIDは表示名に追随し、同じ OSM ID の表示名変更は認める', async () => {
    saveLastUserId('saka')
    saveLastSyncAt('2026-01-01T00:00:00Z')
    const { result } = renderHook(() => useCmmSync())
    await act(async () => {
      await result.current.runSync({ userid: '表示名', osm_id: 12 })
    })
    const returned = await act(async () => result.current.runSync({ userid: '新しい表示名', osm_id: 12 }))
    expect(syncMemos).toHaveBeenCalledTimes(2)
    expect(returned.userId).toBe('新しい表示名')
    expect(loadLastUserId()).toBe('新しい表示名')
    expect(result.current.lastUserId).toBe('新しい表示名')
  })
})

describe('バックグラウンド同期（silent）', () => {
  it('成功したら結果を反映しない（result は null のまま）が、最終同期時刻は保存・state へ反映される', async () => {
    seedMemos([makeMemo()])
    syncMemos.mockResolvedValue(okResult())
    const { result } = renderHook(() => useCmmSync())

    await act(async () => {
      await result.current.runSync({ userid: 'user1', osm_id: 12 }, { silent: true })
    })

    expect(syncMemos).toHaveBeenCalledTimes(1)
    expect(result.current.result).toBeNull()
    expect(result.current.syncing).toBe(false)
    expect(result.current.status).toBe('idle')
    expect(loadLastSyncAt()).toBe('2026-01-18T14:32:00Z')
    expect(result.current.lastSyncAt).toBe('2026-01-18T14:32:00Z')
  })

  it('取り込み（new-memo）は従来どおりローカルへ反映される', async () => {
    seedMemos([makeMemo()])
    seedBooks([{ id: 'default', name: 'デフォルト', createdAt: '2026-01-01T00:00:00Z', public: true }])
    syncMemos.mockResolvedValue(okResult({
      imported: [{
        type: 'new-memo',
        key: 'node/5005',
        cmmId: 'act/77',
        cmmUpdatedAt: '2026-02-01T00:00:00Z',
        name: 'サーバー追加のメモ',
        memo: '',
        rating: 0,
        bookName: 'デフォルト',
        bookId: 'default',
        createBook: false,
        lat: 35.0,
        lon: 135.77,
      }],
    }))
    const { result } = renderHook(() => useCmmSync())

    await act(async () => {
      await result.current.runSync({ userid: 'user1', osm_id: 12 }, { silent: true })
    })

    expect(result.current.result).toBeNull()
    expect(loadMemocho().some((m) => m.name === 'サーバー追加のメモ')).toBe(true)
  })

  it('syncMemos が例外を投げても例外を投げず・結果も不出力（result は null）、lastSyncAt は更新されない', async () => {
    seedMemos([makeMemo()])
    syncMemos.mockRejectedValue(new CmmError({ kind: 'network', message: '接続失敗' }))
    const { result } = renderHook(() => useCmmSync())

    await act(async () => {
      await result.current.runSync({ userid: 'user1', osm_id: 12 }, { silent: true })
    })

    expect(result.current.result).toBeNull()
    expect(loadLastSyncAt()).toBeNull()
    expect(result.current.lastSyncAt).toBeNull()
  })

  it('実行中の重複実行を防ぐ: 同期中に呼ばれた2回目の runSync は無視され null を返す', async () => {
    seedMemos([makeMemo()])
    let resolveSync
    syncMemos.mockImplementation(
      () => new Promise((resolve) => { resolveSync = () => resolve(okResult()) })
    )
    const { result } = renderHook(() => useCmmSync())

    let first
    act(() => {
      first = result.current.runSync({ userid: 'user1', osm_id: 12 }, { silent: true })
    })
    await waitFor(() => expect(result.current.syncing).toBe(true))

    let second
    act(() => {
      second = result.current.runSync({ userid: 'user1', osm_id: 12 })
    })
    expect(second).toBeNull()

    await act(async () => {
      resolveSync()
      await first
    })
    expect(syncMemos).toHaveBeenCalledTimes(1)
    expect(result.current.syncing).toBe(false)
  })

  it('silent でない同期は従来どおり結果パネル用の result を反映する', async () => {
    seedMemos([makeMemo()])
    syncMemos.mockResolvedValue(okResult())
    const { result } = renderHook(() => useCmmSync())

    await act(async () => {
      await result.current.runSync({ userid: 'user1', osm_id: 12 })
    })

    expect(result.current.result).not.toBeNull()
    expect(result.current.status).toBe('done')
  })
})
