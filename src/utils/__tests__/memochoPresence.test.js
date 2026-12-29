/**
 * OSM側で消えた施設の検知（memochoPresence.js）のテスト。
 * - 実行タイミング（チェック間隔: 1日未満なら実行しない）
 * - 対象抽出（local除外・ごみ箱除外・重複キー除外・古い順でmax件まで）
 * - ID一括クエリ生成（bboxなし・全IDを含む）
 * - 応答解析・欠落キー計算
 * - markPresence（osmDeletedAt の付与・復活時の解除・無変更時は配列そのまま）
 * - runMemochoPresenceCheck の総合（fetchモック注入: ネットワークに触れない）
 */
import { describe, it, expect, vi } from 'vitest'
import {
  MEMOCHO_PRESENCE_CHECKED_AT_KEY,
  PRESENCE_CHECK_INTERVAL_MS,
  PRESENCE_CHECK_MAX_ITEMS,
  isPresenceCheckDue,
  selectPresenceTargets,
  buildPresenceQuery,
  parseExistingIds,
  computeMissingKeys,
  markPresence,
  runMemochoPresenceCheck,
  loadPresenceCheckedAt,
  savePresenceCheckedAt,
} from '../memochoPresence'

function makeStorage(initial = {}) {
  const map = new Map(Object.entries(initial))
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    _map: map,
  }
}

function makeItem(overrides = {}) {
  return {
    type: 'node',
    id: 1001,
    name: 'テスト珈琲店',
    lat: 34.85,
    lon: 135.5,
    tags: null,
    memo: '',
    addedAt: '2026-01-01T00:00:00.000Z',
    rating: 0,
    bookId: 'default',
    ...overrides,
  }
}

describe('isPresenceCheckDue', () => {
  it('未チェックなら実行する', () => {
    expect(isPresenceCheckDue(null, 1000)).toBe(true)
    expect(isPresenceCheckDue('不正', 1000)).toBe(true)
  })
  it('間隔（1日）未満なら実行しない', () => {
    expect(isPresenceCheckDue(1000, 1000 + PRESENCE_CHECK_INTERVAL_MS - 1)).toBe(false)
  })
  it('間隔以上经过していれば実行する', () => {
    expect(isPresenceCheckDue(1000, 1000 + PRESENCE_CHECK_INTERVAL_MS)).toBe(true)
  })
})

describe('selectPresenceTargets', () => {
  it('ローカル施設（type: local）は対象外', () => {
    const items = [
      makeItem(),
      makeItem({ type: 'local', id: '550e8400-e29b-41d4-a716-446655440000' }),
    ]
    const targets = selectPresenceTargets(items)
    expect(targets).toHaveLength(1)
    expect(targets[0].id).toBe(1001)
  })

  it('ごみ箱（deletedAt付き）は対象外', () => {
    const items = [makeItem(), makeItem({ id: 1002, deletedAt: '2026-02-01T00:00:00.000Z' })]
    expect(selectPresenceTargets(items)).toHaveLength(1)
  })

  it('同一施設が複数冊子にあっても1件として扱う', () => {
    const items = [makeItem(), makeItem({ bookId: 'book-2' }), makeItem({ id: 1002, bookId: 'book-2' })]
    expect(selectPresenceTargets(items)).toHaveLength(2)
  })

  it('追加が古い順に並び、max件までに切り上げる', () => {
    const items = [
      makeItem({ id: 1, addedAt: '2026-03-01T00:00:00.000Z' }),
      makeItem({ id: 2, addedAt: '2026-01-01T00:00:00.000Z' }),
      makeItem({ id: 3, addedAt: '2026-02-01T00:00:00.000Z' }),
    ]
    expect(selectPresenceTargets(items).map((i) => i.id)).toEqual([2, 3, 1])
    expect(selectPresenceTargets(items, { max: 2 }).map((i) => i.id)).toEqual([2, 3])
  })

  it('上限の既定値は PRESENCE_CHECK_MAX_ITEMS 件', () => {
    const items = Array.from({ length: PRESENCE_CHECK_MAX_ITEMS + 50 }, (_, i) => makeItem({ id: i + 1 }))
    expect(selectPresenceTargets(items)).toHaveLength(PRESENCE_CHECK_MAX_ITEMS)
  })

  it('null・不正な要素を含まない', () => {
    const items = [null, makeItem(), { type: 'bad', id: 1 }, 'string']
    expect(selectPresenceTargets(items)).toHaveLength(1)
  })
})

describe('buildPresenceQuery', () => {
  it('bboxなしのID一括クエリを生成し、全IDを含む', () => {
    const targets = [
      makeItem({ type: 'node', id: 1 }),
      makeItem({ type: 'way', id: 22 }),
      makeItem({ type: 'relation', id: 333 }),
      makeItem({ type: 'node', id: 4 }),
    ]
    expect(buildPresenceQuery(targets)).toBe(
      '[out:json][timeout:25];(node(id:1,4);way(id:22);relation(id:333););out ids;',
    )
  })
})

describe('parseExistingIds / computeMissingKeys', () => {
  it('応答要素から type/id キー集合を作り、不正要素は無視する', () => {
    const data = {
      elements: [
        { type: 'node', id: 1 },
        { type: 'way', id: 2 },
        null,
        { type: 'node' },
        { type: 'node', id: 'x' },
      ],
    }
    const ids = parseExistingIds(data)
    expect([...ids].sort()).toEqual(['node/1', 'way/2'])
  })

  it('存在が確認できなかったキーを返す', () => {
    const targets = [makeItem({ id: 1 }), makeItem({ id: 2 }), makeItem({ id: 3 })]
    const missing = computeMissingKeys(targets, new Set(['node/1', 'node/3']))
    expect(missing).toEqual(['node/2'])
  })
})

describe('markPresence', () => {
  const items = () => [makeItem({ id: 1 }), makeItem({ id: 2 }), makeItem({ id: 3 })]

  it('消えたキーに osmDeletedAt を付ける', () => {
    const next = markPresence(items(), {
      missingKeys: ['node/2'],
      presentKeys: ['node/1', 'node/3'],
      checkedAt: '2026-12-12T00:00:00.000Z',
    })
    expect(next[0].osmDeletedAt).toBeUndefined()
    expect(next[1].osmDeletedAt).toBe('2026-12-12T00:00:00.000Z')
    expect(next[2].osmDeletedAt).toBeUndefined()
  })

  it('既に付いている場合は初回検知時刻を維持する', () => {
    const prev = markPresence(items(), { missingKeys: ['node/2'], presentKeys: [], checkedAt: '2026-01-01T00:00:00.000Z' })
    const next = markPresence(prev, { missingKeys: ['node/2'], presentKeys: [], checkedAt: '2026-06-01T00:00:00.000Z' })
    expect(next[1].osmDeletedAt).toBe('2026-01-01T00:00:00.000Z')
    expect(next).toBe(prev) // 変更なしなら配列そのまま
  })

  it('存在が確認されたら osmDeletedAt を外す（復活）', () => {
    const prev = markPresence(items(), { missingKeys: ['node/2'], presentKeys: [], checkedAt: '2026-01-01T00:00:00.000Z' })
    const next = markPresence(prev, { missingKeys: [], presentKeys: ['node/1', 'node/2', 'node/3'], checkedAt: '2026-06-01T00:00:00.000Z' })
    expect(next[1].osmDeletedAt).toBeUndefined()
    expect('osmDeletedAt' in next[1]).toBe(false)
  })

  it('変更がなければ同じ配列を返す', () => {
    const base = items()
    const next = markPresence(base, { missingKeys: [], presentKeys: ['node/1'], checkedAt: '2026-06-01T00:00:00.000Z' })
    expect(next).toBe(base)
  })
})

describe('runMemochoPresenceCheck', () => {
  const okResponse = (elements) => ({ ok: true, json: async () => ({ elements }) })

  it('チェック間隔内なら fetch せず実行しない', async () => {
    const fetchImpl = vi.fn()
    const storage = makeStorage()
    savePresenceCheckedAt(5000, storage)
    const result = await runMemochoPresenceCheck({
      fetchImpl,
      now: 5000 + PRESENCE_CHECK_INTERVAL_MS - 1,
      storage,
      loadItems: () => [makeItem()],
      saveItems: vi.fn(),
    })
    expect(result.ran).toBe(false)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('対象が0件なら fetch せず実行しない', async () => {
    const fetchImpl = vi.fn()
    const storage = makeStorage()
    const result = await runMemochoPresenceCheck({
      fetchImpl,
      now: 10000,
      storage,
      loadItems: () => [makeItem({ type: 'local', id: '550e8400-e29b-41d4-a716-446655440000' })],
      saveItems: vi.fn(),
    })
    expect(result.ran).toBe(false)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('消えた施設に osmDeletedAt を付け、ストアへ保存しチェック時刻を記録する', async () => {
    const base = [makeItem({ id: 1 }), makeItem({ id: 2 }), makeItem({ id: 3 })]
    let saved = null
    const storage = makeStorage()
    const saveItems = vi.fn((next) => { saved = next })
    const result = await runMemochoPresenceCheck({
      fetchImpl: async () => okResponse([{ type: 'node', id: 1 }, { type: 'node', id: 3 }]),
      now: 20000,
      storage,
      loadItems: () => base,
      saveItems,
    })
    expect(result).toEqual({ ran: true, checked: 3, missing: 1 })
    expect(saveItems).toHaveBeenCalledTimes(1)
    expect(saved[1].osmDeletedAt).toBe(new Date(20000).toISOString())
    expect(loadPresenceCheckedAt(storage)).toBe(20000)
  })

  it('前回マーク付きで今回存在が確認されたらマークを外す', async () => {
    const base = [makeItem({ id: 1, osmDeletedAt: '2026-01-01T00:00:00.000Z' })]
    const saveItems = vi.fn()
    const storage = makeStorage()
    const result = await runMemochoPresenceCheck({
      fetchImpl: async () => okResponse([{ type: 'node', id: 1 }]),
      now: 30000,
      storage,
      loadItems: () => base,
      saveItems,
    })
    expect(result.missing).toBe(0)
    expect(saveItems).toHaveBeenCalledTimes(1)
    expect(saveItems.mock.calls[0][0][0].osmDeletedAt).toBeUndefined()
  })

  it('変更がなければ saveItems を呼ばないがチェック時刻は記録する', async () => {
    const base = [makeItem({ id: 1 })]
    const saveItems = vi.fn()
    const storage = makeStorage()
    await runMemochoPresenceCheck({
      fetchImpl: async () => okResponse([{ type: 'node', id: 1 }]),
      now: 40000,
      storage,
      loadItems: () => base,
      saveItems,
    })
    expect(saveItems).not.toHaveBeenCalled()
    expect(loadPresenceCheckedAt(storage)).toBe(40000)
  })

  it('非2xx応答は静かに諦め、チェック時刻を記録しない', async () => {
    const storage = makeStorage()
    const saveItems = vi.fn()
    const result = await runMemochoPresenceCheck({
      fetchImpl: async () => ({ ok: false, status: 504 }),
      now: 50000,
      storage,
      loadItems: () => [makeItem()],
      saveItems,
    })
    expect(result.ran).toBe(false)
    expect(saveItems).not.toHaveBeenCalled()
    expect(loadPresenceCheckedAt(storage)).toBeNull()
  })

  it('エラー応答（errorキー）は静かに諦める', async () => {
    const storage = makeStorage()
    const result = await runMemochoPresenceCheck({
      fetchImpl: async () => ({ ok: true, json: async () => ({ error: 'timeout' }) }),
      now: 60000,
      storage,
      loadItems: () => [makeItem()],
      saveItems: vi.fn(),
    })
    expect(result.ran).toBe(false)
    expect(loadPresenceCheckedAt(storage)).toBeNull()
  })

  it('fetchが例外を投げても静かに諦める', async () => {
    const storage = makeStorage()
    const result = await runMemochoPresenceCheck({
      fetchImpl: async () => { throw new Error('ネットワーク不可') },
      now: 70000,
      storage,
      loadItems: () => [makeItem()],
      saveItems: vi.fn(),
    })
    expect(result.ran).toBe(false)
    expect(loadPresenceCheckedAt(storage)).toBeNull()
  })

  it('クエリはbboxなしで全対象IDを含み、上限件数を超えない', async () => {
    const items = Array.from({ length: PRESENCE_CHECK_MAX_ITEMS + 30 }, (_, i) => makeItem({ id: i + 1 }))
    let capturedQuery = ''
    const storage = makeStorage()
    await runMemochoPresenceCheck({
      fetchImpl: async (url, init) => {
        capturedQuery = decodeURIComponent(init.body.replace(/^data=/, ''))
        return okResponse([])
      },
      now: 80000,
      storage,
      loadItems: () => items,
      saveItems: vi.fn(),
    })
    expect(capturedQuery).not.toMatch(/\([0-9]/)
    const ids = capturedQuery.match(/node\(id:([\d,]+)\)/)?.[1].split(',').map(Number)
    expect(ids).toEqual(items.slice(0, PRESENCE_CHECK_MAX_ITEMS).map((item) => item.id))
  })
})

describe('チェック時刻の保存', () => {
  it('往復する・不正値は null', () => {
    const storage = makeStorage()
    savePresenceCheckedAt(12345, storage)
    expect(loadPresenceCheckedAt(storage)).toBe(12345)
    storage.setItem(MEMOCHO_PRESENCE_CHECKED_AT_KEY, '"不正"')
    expect(loadPresenceCheckedAt(storage)).toBeNull()
  })
})
