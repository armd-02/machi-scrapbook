// @vitest-environment jsdom
/**
 * まちメモ帳 データ層（memocho.js）のテスト
 * - loadMemocho: 未保存・壊れたJSON・不正要素
 * - addMemocho: スナップショット生成・name優先順位・tagsコピーの独立性・重複防止
 * - removeMemocho / updateMemo / updateRating / hasMemocho
 * - mergeMemocho: added/skipped 件数、既存優先
 * - ごみ箱（論理削除）: isDeletedItem / activeItems / trashItems /
 *   trashMemocho / restoreMemocho。hasMemocho はごみ箱を未登録扱い、
 *   addMemocho はごみ箱の同キーを復元、parseMemochoJSON は deletedAt を保持
 * - serializeMemocho → parseMemochoJSON の往復
 * - parseMemochoJSON: 素の配列・全体が不正な場合
 * - bookId（スクラップブックの所属）: 読み取り時の正規化（欠落・不正 → 'default'）、
 *   updateBook、serialize/parse での往復・ブックリスト（books）の復元
 * - 多冊子登録モデル（Issue #76 第1段階）: 同一施設は複数冊子へ登録可、
 *   重複防止は同一冊子内のみ、bookId スコープ付きのアイテム操作、
 *   moveBookItems の衝突処理（移動先にごみ箱）、addImportedMemo / mergeMemocho
 *   の冊子単位の対応付け
 */
import { describe, it, expect, beforeEach } from 'vitest'
import {
  MEMOCHO_STORAGE_KEY,
  loadMemocho,
  saveMemocho,
  memochoKeyOf,
  hasMemocho,
  addMemocho,
  removeMemocho,
  updateMemo,
  updateMapImage,
  updateRating,
  updateBook,
  moveBookItems,
  mergeMemocho,
  addImportedMemo,
  updateItemFields,
  hasMemochoInBook,
  serializeMemocho,
  parseMemochoJSON,
  isLocalFacility,
  createLocalFacility,
  updateLocalFacility,
  isDeletedItem,
  activeItems,
  trashItems,
  trashMemocho,
  restoreMemocho,
  addCopiedBookMemos,
  migrateLocalFacility,
  addMemochoBulk,
  trashMemochoBulk,
} from '../memocho'

/** localStorage のインメモリスタブ */
function createLocalStorageStub() {
  const store = new Map()
  return {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
    clear: () => store.clear(),
    key: (index) => [...store.keys()][index] ?? null,
    get length() {
      return store.size
    },
  }
}

function makeResult(overrides = {}) {
  return {
    type: 'node',
    id: 123,
    lat: 35.68,
    lon: 139.77,
    tags: { name: 'テスト施設', cuisine: 'coffee' },
    ...overrides,
  }
}

function makeItem(overrides = {}) {
  return {
    type: 'way',
    id: 456,
    name: '既存施設',
    lat: 35.69,
    lon: 139.78,
    tags: { name: '既存施設' },
    memo: '元のメモ',
    rating: 0,
    addedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }
}

describe('memocho', () => {
  beforeEach(() => {
    // jsdom の localStorage は getter のみなので defineProperty で差し替える
    Object.defineProperty(globalThis, 'localStorage', {
      value: createLocalStorageStub(),
      writable: true,
      configurable: true,
    })
  })

  describe('loadMemocho', () => {
    it('未保存なら [] を返す', () => {
      expect(loadMemocho()).toEqual([])
    })

    it('壊れたJSONなら [] を返す', () => {
      localStorage.setItem(MEMOCHO_STORAGE_KEY, '{oops')
      expect(loadMemocho()).toEqual([])
    })

    it('配列でなければ [] を返す', () => {
      localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify({ items: [] }))
      expect(loadMemocho()).toEqual([])
      localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify('ただの文字列'))
      expect(loadMemocho()).toEqual([])
    })

    it('type/id が不正な要素を落として読む', () => {
      const valid = makeItem()
      localStorage.setItem(
        MEMOCHO_STORAGE_KEY,
        JSON.stringify([
          valid,
          { ...valid, type: 'planet' }, // type が不正
          { ...valid, id: '456' }, // id が数値でない
          null, // オブジェクトでない
        ])
      )
      // 読み取り時に bookId が正規化される（欠落 → 'default'）
      expect(loadMemocho()).toEqual([{ ...valid, bookId: 'default' }])
    })

    it('saveMemocho → loadMemocho で往復する', () => {
      const items = [makeItem(), makeItem({ type: 'node', id: 789 })]
      saveMemocho(items)
      // 読み取り時に bookId が正規化される（欠落 → 'default'）
      expect(loadMemocho()).toEqual(items.map((item) => ({ ...item, bookId: 'default' })))
    })
  })

  describe('memochoKeyOf / hasMemocho', () => {
    it('一意キーを "type/id" 形式で返す', () => {
      expect(memochoKeyOf({ type: 'node', id: 123 })).toBe('node/123')
      expect(memochoKeyOf({ type: 'way', id: 456 })).toBe('way/456')
      expect(memochoKeyOf({ type: 'relation', id: 789 })).toBe('relation/789')
    })

    it('登録済みかどうかを正しく判定する', () => {
      const items = [makeItem()]
      expect(hasMemocho(items, 'way/456')).toBe(true)
      expect(hasMemocho(items, 'node/456')).toBe(false)
      expect(hasMemocho(items, 'way/999')).toBe(false)
      expect(hasMemocho([], 'way/456')).toBe(false)
    })
  })

  describe('addMemochoBulk / trashMemochoBulk（一括操作）', () => {
    it('addMemochoBulk: 未登録分だけ追加し、登録済みはスキップした件数を返す', () => {
      const a = makeResult({ id: 1, tags: { name: 'A', amenity: 'cafe' } })
      const b = makeResult({ id: 2, tags: { name: 'B', amenity: 'cafe' } })
      const registered = addMemocho([], a, 'sb_A')

      const { items, added } = addMemochoBulk(registered, [a, b], 'sb_A')
      expect(items).toHaveLength(2)
      expect(added).toBe(1) // A は登録済みでスキップ、B のみ追加
    })

    it('addMemochoBulk: 対象冊子のごみ箱にある施設は復元され、他の冊子には影響しない', () => {
      const a = makeResult({ id: 1, tags: { name: 'A' } })
      let items = addMemocho([], a, 'sb_A')
      items = trashMemocho(items, 'node/1', 'sb_A')
      items = addMemocho(items, a, 'sb_B')

      const { items: next, added } = addMemochoBulk(items, [a], 'sb_A')
      expect(added).toBe(1)
      // sb_A のごみ箱は復元済み・アクティブ
      expect(hasMemochoInBook(next, 'node/1', 'sb_A')).toBe(true)
      // sb_B の登録はそのまま残る
      expect(hasMemochoInBook(next, 'node/1', 'sb_B')).toBe(true)
    })

    it('trashMemochoBulk: 指定冊子のアクティブ分だけごみ箱へ移り、件数を返す', () => {
      const a = makeResult({ id: 1, tags: { name: 'A' } })
      const b = makeResult({ id: 2, tags: { name: 'B' } })
      let items = addMemocho([], a, 'sb_A')
      items = addMemocho(items, b, 'sb_A')
      items = addMemocho(items, b, 'sb_B') // 他冊子にも同じキーを登録
      items = trashMemocho(items, 'node/2', 'sb_A') // sb_A では既にごみ箱

      const { items: next, trashed } = trashMemochoBulk(items, ['node/1', 'node/2', 'node/999'], 'sb_A')
      expect(trashed).toBe(1) // node/1 のみ。node/2 は既にごみ箱、node/999 は不存在なので数えない
      expect(hasMemochoInBook(next, 'node/1', 'sb_A')).toBe(false)
      // 他冊子（sb_B）の node/2 はアクティブのまま残る
      expect(hasMemochoInBook(next, 'node/2', 'sb_B')).toBe(true)
    })
  })

  describe('addMemocho', () => {
    it('検索結果からスナップショットを作って追加する', () => {
      const result = makeResult()
      const items = addMemocho([], result)

      expect(items).toHaveLength(1)
      const item = items[0]
      expect(item.type).toBe('node')
      expect(item.id).toBe(123)
      expect(item.name).toBe('テスト施設')
      expect(item.lat).toBe(35.68)
      expect(item.lon).toBe(139.77)
      expect(item.memo).toBe('')
      expect(item.rating).toBe(0) // 未評価で初期化
      expect(item.addedAt).toBeTypeOf('string')
      expect(new Date(item.addedAt).toISOString()).toBe(item.addedAt) // ISO形式
    })

    it('name は tags.name → tags["name:ja"] → "名称なし" の優先順', () => {
      // 両方ある場合は tags.name が優先
      let items = addMemocho([], makeResult({ tags: { name: '英語名', 'name:ja': '日本語名' } }))
      expect(items[0].name).toBe('英語名')

      // name がない場合は name:ja
      items = addMemocho([], makeResult({ tags: { 'name:ja': '日本語名' } }))
      expect(items[0].name).toBe('日本語名')

      // どちらもなければ "名称なし"
      items = addMemocho([], makeResult({ tags: { cuisine: 'coffee' } }))
      expect(items[0].name).toBe('名称なし')

      // tags 自体がない場合も "名称なし"
      items = addMemocho([], makeResult({ tags: undefined }))
      expect(items[0].name).toBe('名称なし')
      expect(items[0].tags).toBeNull()
    })

    it('tags は浅いコピーで、元のオブジェクトと独立', () => {
      const result = makeResult()
      const items = addMemocho([], result)

      result.tags.cuisine = 'source-mutated'
      expect(items[0].tags.cuisine).toBe('coffee') // 元を変える側: コピーは不変
      expect(items[0].tags).not.toBe(result.tags) // 別オブジェクト

      items[0].tags.cuisine = 'item-mutated'
      expect(result.tags.cuisine).toBe('source-mutated') // アイテムを変える側: 元は不変
    })

    it('既に同じキーが登録済みなら配列をそのまま返す', () => {
      const items = [makeItem({ type: 'node', id: 123, name: '既存', tags: null, addedAt: '2026-01-01T00:00:00.000Z' })]
      const next = addMemocho(items, makeResult())

      expect(next).toBe(items) // 同じ配列を返す（重複追加しない）
      expect(next).toHaveLength(1)
      expect(next[0].name).toBe('既存')
    })

    it('result が不正なら配列をそのまま返す', () => {
      expect(addMemocho([], { type: 'planet', id: 1 })).toEqual([])
      expect(addMemocho([], { type: 'node', id: '1' })).toEqual([])
      expect(addMemocho([], null)).toEqual([])
    })
  })

  describe('removeMemocho / updateMemo / updateRating', () => {
    const items = () => [
      makeItem({ type: 'node', id: 1, name: 'A', memo: 'aメモ' }),
      makeItem({ type: 'node', id: 2, name: 'B', memo: 'bメモ' }),
    ]

    it('removeMemocho は該当キーを除いた新しい配列を返す', () => {
      const next = removeMemocho(items(), 'node/1')
      expect(next).toHaveLength(1)
      expect(next[0].name).toBe('B')
      expect(items()).toHaveLength(2) // 元の配列は不変
    })

    it('removeMemocho で無いキーを指定したらそのまま返す', () => {
      const src = items()
      expect(removeMemocho(src, 'node/999')).toEqual(src)
    })

    it('updateMemo は該当キーの memo を差し替える', () => {
      const next = updateMemo(items(), 'node/1', '新しいメモ')
      expect(next[0].memo).toBe('新しいメモ')
      expect(next[1].memo).toBe('bメモ') // 他は不変
      expect(items()[0].memo).toBe('aメモ') // 元の配列は不変
      expect(next[0]).not.toBe(items()[0]) // 新しいオブジェクト
    })

    it('updateMemo で無いキーを指定したら内容が変わらない', () => {
      const src = items()
      expect(updateMemo(src, 'way/999', 'x')).toEqual(src)
    })

    it('updateRating は該当キーの rating を差し替える', () => {
      const next = updateRating(items(), 'node/1', 5)
      expect(next[0].rating).toBe(5)
      expect(next[1].rating).toBe(0) // 他は不変（未評価のまま）
      expect(items()[0].rating).toBe(0) // 元の配列は不変
      expect(next[0]).not.toBe(items()[0]) // 新しいオブジェクト
    })

    it('updateRating で無いキーを指定したら内容が変わらない', () => {
      const src = items()
      expect(updateRating(src, 'way/999', 3)).toEqual(src)
    })

    it('updateBook は該当キーの bookId を差し替える（他のアイテムは不変）', () => {
      const next = updateBook(items(), 'node/1', 'sb_001')
      expect(next[0].bookId).toBe('sb_001')
      expect('bookId' in next[1]).toBe(false) // 他は不変
      expect(next[0]).not.toBe(items()[0]) // 新しいオブジェクト
    })

    it('updateBook で無いキーを指定したら内容が変わらない', () => {
      const src = items()
      expect(updateBook(src, 'way/999', 'sb_001')).toEqual(src)
    })

    it('updateBook は空でない文字列以外の bookId では変更しない', () => {
      const src = items()
      for (const bad of ['', 42, null, undefined, {}]) {
        expect(updateBook(src, 'node/1', bad)).toEqual(src)
      }
    })
  })

  describe('moveBookItems（ブック削除時の所属移動）', () => {
    it('fromBookId の全アイテム（ごみ箱含む）の bookId を toBookId に置き換える', () => {
      const src = [
        makeItem({ bookId: 'sb_001' }),
        makeItem({ type: 'way', id: 2, bookId: 'sb_001', deletedAt: '2026-01-02T00:00:00.000Z' }),
        makeItem({ type: 'node', id: 3, bookId: 'sb_002' }),
        makeItem({ type: 'node', id: 4 }),
      ]
      const next = moveBookItems(src, 'sb_001', 'default')
      expect(next[0].bookId).toBe('default')
      expect(next[1].bookId).toBe('default') // ごみ箱のアイテムも移動する
      expect(next[1].deletedAt).toBe('2026-01-02T00:00:00.000Z') // 他のフィールドは不変
      expect(next[2].bookId).toBe('sb_002') // 別のブックは不変
      expect('bookId' in next[3]).toBe(false) // bookId 無いアイテムは不変
    })

    it('該当アイテムが無ければ元の配列をそのまま返す（同じ参照）', () => {
      const src = [makeItem({ bookId: 'sb_002' }), makeItem({ type: 'node', id: 2 })]
      expect(moveBookItems(src, 'sb_001', 'default')).toBe(src)
    })

    it('引数が空でない文字列以外なら変更しない', () => {
      const src = [makeItem({ bookId: 'sb_001' })]
      expect(moveBookItems(src, '', 'default')).toBe(src)
      expect(moveBookItems(src, 'sb_001', '')).toBe(src)
      expect(moveBookItems(src, 42, 'default')).toBe(src)
      expect(moveBookItems(src, 'sb_001', null)).toBe(src)
    })
  })

  describe('mergeMemocho', () => {
    it('キー重複は既存を優先して合流し、added/skipped を返す', () => {
      const current = [
        makeItem({ type: 'node', id: 1, name: '既存A', memo: '既存メモ', tags: { name: '既存A' } }),
        makeItem({ type: 'node', id: 2, name: '既存B', memo: '', tags: null }),
      ]
      const imported = [
        makeItem({ type: 'node', id: 1, name: '取り込みA', memo: '取り込みメモ', tags: { name: '取り込みA' } }), // 重複
        makeItem({ type: 'way', id: 3, name: '新着C', memo: '', tags: null }), // 新規
      ]

      const { items, added, skipped } = mergeMemocho(current, imported)

      expect(items).toHaveLength(3)
      expect(added).toHaveLength(1)
      expect(skipped).toBe(1)
      // 既存が優先される
      expect(items[0].name).toBe('既存A')
      expect(items[0].memo).toBe('既存メモ')
      expect(added[0].name).toBe('新着C')
      // 元の配列は不変
      expect(current).toHaveLength(2)
    })

    it('imported 内の重複もスキップされる', () => {
      const imported = [
        makeItem({ type: 'way', id: 3, name: 'C', memo: '', tags: null }),
        makeItem({ type: 'way', id: 3, name: 'C2', memo: '', tags: null }),
      ]
      const { items, added, skipped } = mergeMemocho([], imported)
      expect(items).toHaveLength(1)
      expect(added).toHaveLength(1)
      expect(skipped).toBe(1)
      expect(items[0].name).toBe('C')
    })

    it('空の imported / current でも動く', () => {
      const { items, added, skipped } = mergeMemocho([], [])
      expect(items).toEqual([])
      expect(added).toEqual([])
      expect(skipped).toBe(0)
    })
  })

  describe('ごみ箱（論理削除）', () => {
    const trashed = (overrides = {}) => ({ ...makeItem({ ...overrides, deletedAt: '2026-06-15T10:30:00.000Z' }) })

    it('isDeletedItem: deletedAt が非空の文字列なら true', () => {
      expect(isDeletedItem(trashed())).toBe(true)
      expect(isDeletedItem(makeItem())).toBe(false)
      expect(isDeletedItem({ ...makeItem(), deletedAt: '' })).toBe(false)
      expect(isDeletedItem({ ...makeItem(), deletedAt: 123 })).toBe(false)
      expect(isDeletedItem(null)).toBe(false)
    })

    it('activeItems / trashItems: deletedAt で分割する', () => {
      const items = [makeItem(), trashed({ type: 'node', id: 789, name: 'ごみ箱店' })]
      expect(activeItems(items)).toEqual([items[0]])
      expect(trashItems(items)).toEqual([items[1]])
      expect(activeItems([])).toEqual([])
      expect(trashItems([])).toEqual([])
    })

    it('hasMemocho: ごみ箱のアイテムは未登録として扱う', () => {
      expect(hasMemocho([trashed()], 'way/456')).toBe(false) // ごみ箱＝未登録
      expect(hasMemocho([makeItem()], 'way/456')).toBe(true)
    })

    it('trashMemocho: 該当キーに deletedAt（ISO）を付けて論理削除する', () => {
      const items = [makeItem({ type: 'node', id: 1 }), makeItem({ type: 'node', id: 2 })]
      const next = trashMemocho(items, 'node/1')
      expect(next).toHaveLength(2)
      expect(next[0].deletedAt).toBeTypeOf('string')
      expect(new Date(next[0].deletedAt).toISOString()).toBe(next[0].deletedAt) // ISO形式
      expect(next[1].deletedAt).toBeUndefined() // 他は不変
      expect(items[0].deletedAt).toBeUndefined() // 元の配列は不変
      expect(next[0]).not.toBe(items[0]) // 新しいオブジェクト
    })

    it('trashMemocho: 既にゴミ箱にある・存在しないキーならそのまま返す', () => {
      const src = [trashed()]
      expect(trashMemocho(src, 'way/456')).toBe(src) // 既にゴミ箱
      const src2 = [makeItem()]
      expect(trashMemocho(src2, 'node/999')).toBe(src2) // 存在しない
    })

    it('restoreMemocho: deletedAt を除去して復元する', () => {
      const items = [trashed(), makeItem({ type: 'node', id: 2 })]
      const next = restoreMemocho(items, 'way/456')
      expect(next[0].deletedAt).toBeUndefined()
      expect(next[0]).not.toBe(items[0])
      expect(next[0]).toEqual(makeItem()) // 他のフィールドは保持
      expect(next[1]).toBe(items[1]) // 他は不変（同じ参照）
    })

    it('restoreMemocho: ごみ箱に該当キーが無ければそのまま返す', () => {
      const src = [makeItem()]
      expect(restoreMemocho(src, 'way/456')).toBe(src)
    })

    it('addMemocho: 同じキーがごみ箱にあるなら復元する（重複作成しない）', () => {
      const result = makeResult() // node/123
      const items = [trashed({ type: 'node', id: 123, name: 'ごみ箱店', tags: { name: 'ごみ箱店' } })]
      const next = addMemocho(items, result)
      expect(next).toHaveLength(1) // 重複作成されない
      expect(next[0].deletedAt).toBeUndefined()
      expect(next[0].name).toBe('ごみ箱店') // 既存条目のデータ（メモ・評価等）を保持
    })

    it('parseMemochoJSON: 妥当な deletedAt を保持する（ごみ箱も復元できる）', () => {
      const { items } = parseMemochoJSON(JSON.stringify({
        app: 'machi-memocho', version: 1,
        items: [{ ...makeItem(), deletedAt: '2026-06-15T10:30:00.000Z' }],
      }))
      expect(items[0].deletedAt).toBe('2026-06-15T10:30:00.000Z')
    })

    it('parseMemochoJSON: 不正な deletedAt は落とす（寛容な方式）', () => {
      for (const bad of [123, '', null, { at: 'x' }]) {
        const { items } = parseMemochoJSON(JSON.stringify({
          app: 'machi-memocho', version: 1,
          items: [{ ...makeItem(), deletedAt: bad }],
        }))
        expect('deletedAt' in items[0]).toBe(false)
      }
    })

    it('serialize → parse で deletedAt が往復する', () => {
      const items = [makeItem(), trashed({ type: 'node', id: 789, name: 'ごみ箱店' })]
      const { items: round } = parseMemochoJSON(serializeMemocho(items))
      expect(round[0].deletedAt).toBeUndefined()
      expect(round[1].deletedAt).toBe('2026-06-15T10:30:00.000Z')
    })

    it('mergeMemocho: 既存がゴミ箱・読み込みがアクティブなら復元（読み込み側で差し替え）', () => {
      const current = [trashed({ type: 'node', id: 1, name: '既存A', memo: '既存メモ', tags: { name: '既存A' } })]
      const imported = [makeItem({ type: 'node', id: 1, name: '取り込みA', memo: '取り込みメモ', tags: { name: '取り込みA' } })]
      const { items, added, skipped } = mergeMemocho(current, imported)
      expect(items).toHaveLength(1)
      expect(added).toHaveLength(1)
      expect(skipped).toBe(0)
      expect(items[0].name).toBe('取り込みA') // 読み込み側で差し替え（復元）
      expect(items[0].deletedAt).toBeUndefined()
    })

    it('mergeMemocho: 既存と読み込みの両方がゴミ箱ならスキップ', () => {
      const current = [trashed({ type: 'node', id: 1, name: '既存A', memo: '既存メモ', tags: { name: '既存A' } })]
      const imported = [trashed({ type: 'node', id: 1, name: '取り込みA', memo: '取り込みメモ', tags: { name: '取り込みA' } })]
      const { items, added, skipped } = mergeMemocho(current, imported)
      expect(items).toHaveLength(1)
      expect(items[0].name).toBe('既存A') // 既存優先
      expect(added).toHaveLength(0)
      expect(skipped).toBe(1)
    })
  })

  describe('serializeMemocho / parseMemochoJSON の往復', () => {
    it('serializeMemocho は { app, version, items, books } 形式の文字列を返す', () => {
      const items = [makeItem()]
      const parsed = JSON.parse(serializeMemocho(items))
      expect(parsed.app).toBe('machi-memocho')
      expect(parsed.version).toBe(1)
      // bookId は正規化（欠落 → 'default'）されて出力される
      expect(parsed.items).toEqual([{ ...items[0], bookId: 'default' }])
      // books は指定しなければ空配列
      expect(parsed.books).toEqual([])
    })

    it('serialize → parse で内容が一致する（往復）', () => {
      const items = [
        makeItem(),
        makeItem({ type: 'node', id: 789, name: '名称なし', lat: null, lon: null, tags: null, memo: 'メモ', addedAt: '2026-02-01T00:00:00.000Z' }),
      ]
      const { items: roundTripped } = parseMemochoJSON(serializeMemocho(items))
      expect(roundTripped).toEqual(items.map((item) => ({ ...item, bookId: 'default' })))
    })

    it('addMemocho で作ったスナップショットも往復で一致する', () => {
      const items = addMemocho([], makeResult())
      const { items: roundTripped } = parseMemochoJSON(serializeMemocho(items))
      // addMemocho のスナップショットには bookId が無い → 正規化で 'default'
      expect(roundTripped).toEqual(items.map((item) => ({ ...item, bookId: 'default' })))
    })

    it('ローカル施設も往復で保持される（type/id はそのまま）', () => {
      const local = createLocalFacility({ name: 'ローカルカフェ', lat: 35.1, lon: 139.1, tags: { amenity: 'cafe' } })
      const items = [makeItem(), {
        ...local,
        name: 'ローカルカフェ',
        addedAt: '2026-01-01T00:00:00.000Z',
        bookId: 'default',
        memo: 'メモ',
        rating: 3,
      }]
      const { items: roundTripped } = parseMemochoJSON(serializeMemocho(items))
      expect(roundTripped).toEqual(items.map((item) => ({ ...item, bookId: 'default' })))
      expect(roundTripped[1].type).toBe('local')
      expect(roundTripped[1].id).toBe(local.id)
      expect(roundTripped[1].tags).toEqual({ amenity: 'cafe', name: 'ローカルカフェ' })
    })

    it('guildSubmissions（ギルド申請対応付け）を任意セクションとして含め、往復で保持する', () => {
      const items = [makeItem()]
      const guildSubmissions = {
        'uuid-1234': { submissionId: 12, status: 'pending', version: 1, requestId: 'req-1', osmType: 'node', osmId: 123, reviewComment: '', updatedAt: '2026-12-01T00:00:00.000Z' },
      }
      const parsed = JSON.parse(serializeMemocho(items, [], guildSubmissions))
      expect(parsed.guildSubmissions).toEqual(guildSubmissions)
      const { guildSubmissions: roundTripped } = parseMemochoJSON(serializeMemocho(items, [], guildSubmissions))
      expect(roundTripped).toEqual(guildSubmissions)
    })

    it('guildSubmissions が無い・空の場合はセクションを出さない（旧形式のまま）', () => {
      const parsed = JSON.parse(serializeMemocho([makeItem()], [], null))
      expect(parsed.guildSubmissions).toBeUndefined()
      expect(JSON.parse(serializeMemocho([makeItem()], [], {}))).toEqual(
        JSON.parse(serializeMemocho([makeItem()]))
      )
      // 旧形式（セクションなし）のバックアップは従来どおり読み込める
      const oldText = JSON.stringify({ app: 'machi-memocho', version: 1, items: [makeItem()], books: [] })
      const { items, books, guildSubmissions } = parseMemochoJSON(oldText)
      expect(items).toHaveLength(1)
      expect(books).toEqual([])
      expect(guildSubmissions).toBeNull()
    })

    it('guildSubmissions の不正な項目は除外され、セクションが非オブジェクトなら null', () => {
      const text = JSON.stringify({
        app: 'machi-memocho',
        version: 1,
        items: [makeItem()],
        guildSubmissions: {
          'uuid-1': { status: 'pending' }, // 正常
          '': { status: 'pending' }, // キーが空 → 除外
          'uuid-2': null, // 値が null → 除外
          'uuid-3': 'bad', // 値が文字列 → 除外
        },
      })
      const { guildSubmissions } = parseMemochoJSON(text)
      expect(guildSubmissions).toEqual({ 'uuid-1': { status: 'pending' } })
      const { guildSubmissions: asString } = parseMemochoJSON(
        JSON.stringify({ app: 'machi-memocho', version: 1, items: [], guildSubmissions: 'nope' }),
      )
      expect(asString).toBeNull()
    })
  })

  describe('parseMemochoJSON', () => {
    it('形式付きオブジェクトを受け付ける（{ items, books } を返す）', () => {
      const items = [makeItem()]
      const text = JSON.stringify({ app: 'machi-memocho', version: 1, items })
      expect(parseMemochoJSON(text)).toEqual({
        items: [{ ...items[0], bookId: 'default' }],
        books: [],
        guildSubmissions: null,
      })
    })

    it('素の配列も受け付ける', () => {
      const items = [
        { type: 'node', id: 1, name: 'A' }, // memo 無ければ ''
        { type: 'way', id: 2, memo: 'm', lat: 35.7, lon: 139.8, tags: { name: 'B' } },
        { type: 'relation', id: 3 }, // name 無ければ '名称なし'、lat/lon は null
      ]
      const { items: normalized } = parseMemochoJSON(JSON.stringify(items))
      expect(normalized).toEqual([
        { type: 'node', id: 1, name: 'A', lat: null, lon: null, tags: null, memo: '', rating: 0, addedAt: null, bookId: 'default' },
        { type: 'way', id: 2, name: '名称なし', lat: 35.7, lon: 139.8, tags: { name: 'B' }, memo: 'm', rating: 0, addedAt: null, bookId: 'default' },
        { type: 'relation', id: 3, name: '名称なし', lat: null, lon: null, tags: null, memo: '', rating: 0, addedAt: null, bookId: 'default' },
      ])
    })

    it('不正な全体形式では throw する', () => {
      expect(() => parseMemochoJSON('not json')).toThrow()
      expect(() => parseMemochoJSON(JSON.stringify({ app: 'machi-memocho' }))).toThrow() // items なし
      expect(() => parseMemochoJSON(JSON.stringify({ app: 'machi-memocho', items: 'nope' }))).toThrow()
      expect(() => parseMemochoJSON(JSON.stringify({ app: 'other-app', version: 1, items: [] }))).toThrow() // app が違う
      expect(() => parseMemochoJSON(JSON.stringify('配列でない素の値'))).toThrow()
      expect(() => parseMemochoJSON(JSON.stringify(42))).toThrow()
    })

    it('要素が不正なら throw する', () => {
      const wrap = (items) => JSON.stringify({ app: 'machi-memocho', version: 1, items })
      expect(() => parseMemochoJSON(wrap([{ type: 'planet', id: 1 }]))).toThrow(/type/)
      expect(() => parseMemochoJSON(wrap([{ type: 'node', id: '1' }]))).toThrow(/id/)
      expect(() => parseMemochoJSON(wrap([{ type: 'node', id: 1, lat: '35.7' }]))).toThrow(/lat/)
      expect(() => parseMemochoJSON(wrap([null]))).toThrow()
    })
  })

  describe('bookId（スクラップブックの所属）', () => {
    const wrap = (items) => JSON.stringify({ app: 'machi-memocho', version: 1, items })

    it('loadMemocho: bookId が無いアイテムは default として正規化される', () => {
      localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([makeItem()]))
      expect(loadMemocho()[0].bookId).toBe('default')
    })

    it('loadMemocho: 不正な bookId は default に落とす（寛容な方式）', () => {
      for (const bad of ['', 42, null, {}]) {
        localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([{ ...makeItem(), bookId: bad }]))
        expect(loadMemocho()[0].bookId).toBe('default')
      }
    })

    it('loadMemocho: 有効な bookId はそのまま保持される', () => {
      localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([{ ...makeItem(), bookId: 'sb_001' }]))
      expect(loadMemocho()[0].bookId).toBe('sb_001')
    })

    it('parseMemochoJSON: bookId が無い・不正なアイテムは default に正規化される', () => {
      const { items } = parseMemochoJSON(wrap([makeItem(), { ...makeItem({ id: 2 }), bookId: 42 }]))
      expect(items[0].bookId).toBe('default')
      expect(items[1].bookId).toBe('default')
    })

    it('parseMemochoJSON: 有効な bookId は保持される', () => {
      const { items } = parseMemochoJSON(wrap([{ ...makeItem(), bookId: 'sb_001' }]))
      expect(items[0].bookId).toBe('sb_001')
    })

    it('serializeMemocho: bookId が無いアイテムは default として出力される', () => {
      const parsed = JSON.parse(serializeMemocho([makeItem()]))
      expect(parsed.items[0].bookId).toBe('default')
    })

    it('serialize → parse で bookId が往復する', () => {
      const items = [{ ...makeItem(), bookId: 'sb_001' }]
      const { items: round } = parseMemochoJSON(serializeMemocho(items))
      expect(round[0].bookId).toBe('sb_001')
    })

    it('serialize → parse でブックリスト（books）が復元される', () => {
      const books = [
        { id: 'default', name: 'デフォルト', createdAt: null, bookKey: 'bk_default' },
        { id: 'sb_001', name: 'カフェ', createdAt: '2026-01-01T00:00:00.000Z', bookKey: 'bk_001' },
      ]
      const { items, books: roundBooks } = parseMemochoJSON(serializeMemocho([{ ...makeItem(), bookId: 'sb_001' }], books))
      // アイテムの所属は保持される
      expect(items[0].bookId).toBe('sb_001')
      // ブックリストは ID・名前・bookKey で復元される（createdAt は書き出されない → null）
      expect(roundBooks).toEqual([
        { id: 'default', name: 'デフォルト', createdAt: null, public: false, bookKey: 'bk_default', description: '' },
        { id: 'sb_001', name: 'カフェ', createdAt: null, public: false, bookKey: 'bk_001', description: '' },
      ])
    })

    it('旧形式（books なし）のファイルは books: [] として読める', () => {
      const { items, books } = parseMemochoJSON(wrap([makeItem()]))
      expect(books).toEqual([])
      expect(items[0].bookId).toBe('default')
    })

    it('公開フラグ（public）も往復で保持される（複数冊子）', () => {
      const books = [
        { id: 'default', name: 'デフォルト', createdAt: null, public: true, bookKey: 'bk_default', description: '街のコーヒー巡り' },
        { id: 'sb_001', name: 'カフェ', createdAt: '2026-01-01T00:00:00.000Z', public: false, bookKey: 'bk_001' },
        { id: 'sb_002', name: '公園', createdAt: '2026-01-02T00:00:00.000Z', public: true, bookKey: 'bk_002' },
      ]
      const serialized = JSON.parse(serializeMemocho([{ ...makeItem(), bookId: 'sb_001' }], books))
      expect(serialized.books).toEqual([
        { id: 'default', name: 'デフォルト', public: true, bookKey: 'bk_default', description: '街のコーヒー巡り' },
        { id: 'sb_001', name: 'カフェ', public: false, bookKey: 'bk_001', description: '' },
        { id: 'sb_002', name: '公園', public: true, bookKey: 'bk_002', description: '' },
      ])
      const { books: roundBooks } = parseMemochoJSON(serializeMemocho([{ ...makeItem(), bookId: 'sb_001' }], books))
      expect(roundBooks).toEqual([
        // 説明文（description）も往復で保持される（欠落は '' に 正規化）
        { id: 'default', name: 'デフォルト', createdAt: null, public: true, bookKey: 'bk_default', description: '街のコーヒー巡り' },
        { id: 'sb_001', name: 'カフェ', createdAt: null, public: false, bookKey: 'bk_001', description: '' },
        { id: 'sb_002', name: '公園', createdAt: null, public: true, bookKey: 'bk_002', description: '' },
      ])
    })
  })

  describe('cmmId / cmmUpdatedAt（CMM 同期フィールド）', () => {
    const wrap = (items) => JSON.stringify({ app: 'machi-memocho', version: 1, items })

    it('parseMemochoJSON: 空でない文字列の cmmId / cmmUpdatedAt は保持される', () => {
      const { items } = parseMemochoJSON(wrap([
        { ...makeItem(), cmmId: 'cmm_abc123', cmmUpdatedAt: '2026-03-01T12:00:00.000Z' },
      ]))
      expect(items[0].cmmId).toBe('cmm_abc123')
      expect(items[0].cmmUpdatedAt).toBe('2026-03-01T12:00:00.000Z')
    })

    it('parseMemochoJSON: 欠落・空文字・型違いの cmmId / cmmUpdatedAt は落とされる', () => {
      const { items } = parseMemochoJSON(wrap([
        makeItem(), // 欠落
        { ...makeItem({ id: 2 }), cmmId: '' }, // 空文字
        { ...makeItem({ id: 3 }), cmmId: 42 }, // 型違い
        { ...makeItem({ id: 4 }), cmmUpdatedAt: null }, // null
      ]))
      for (const item of items) {
        expect('cmmId' in item).toBe(false)
        expect('cmmUpdatedAt' in item).toBe(false)
      }
    })

    it('cmmId だけ、cmmUpdatedAt だけを個別に保持できる', () => {
      const { items } = parseMemochoJSON(wrap([
        { ...makeItem({ id: 1 }), cmmId: 'cmm_1' },
        { ...makeItem({ id: 2 }), cmmUpdatedAt: '2026-03-02T00:00:00.000Z' },
      ]))
      expect(items[0].cmmId).toBe('cmm_1')
      expect('cmmUpdatedAt' in items[0]).toBe(false)
      expect('cmmId' in items[1]).toBe(false)
      expect(items[1].cmmUpdatedAt).toBe('2026-03-02T00:00:00.000Z')
    })

    it('serializeMemocho: cmmId / cmmUpdatedAt は出力に含まれる', () => {
      const parsed = JSON.parse(serializeMemocho([
        { ...makeItem(), cmmId: 'cmm_abc123', cmmUpdatedAt: '2026-03-01T12:00:00.000Z' },
      ]))
      expect(parsed.items[0].cmmId).toBe('cmm_abc123')
      expect(parsed.items[0].cmmUpdatedAt).toBe('2026-03-01T12:00:00.000Z')
    })

    it('serialize → parse で cmmId / cmmUpdatedAt が往復する', () => {
      const items = [{ ...makeItem(), cmmId: 'cmm_abc123', cmmUpdatedAt: '2026-03-01T12:00:00.000Z' }]
      const { items: round } = parseMemochoJSON(serializeMemocho(items))
      expect(round[0].cmmId).toBe('cmm_abc123')
      expect(round[0].cmmUpdatedAt).toBe('2026-03-01T12:00:00.000Z')
    })

    it('loadMemocho: 保存済みの cmmId / cmmUpdatedAt は保持される', () => {
      localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([
        { ...makeItem(), cmmId: 'cmm_abc123', cmmUpdatedAt: '2026-03-01T12:00:00.000Z' },
      ]))
      const loaded = loadMemocho()[0]
      expect(loaded.cmmId).toBe('cmm_abc123')
      expect(loaded.cmmUpdatedAt).toBe('2026-03-01T12:00:00.000Z')
      expect(loaded.bookId).toBe('default') // bookId 正規化と併存する
    })

    it('ごみ箱・復元操作で cmmId は保持される', () => {
      const items = [{ ...makeItem(), cmmId: 'cmm_abc123' }]
      const trashed = trashMemocho(items, 'way/456')
      expect(trashed[0].cmmId).toBe('cmm_abc123')
      const restored = restoreMemocho(trashed, 'way/456')
      expect(restored[0].cmmId).toBe('cmm_abc123')
    })
  })

  describe('osmDeletedAt（OSM側削除マーク）', () => {
    const wrap = (items) => JSON.stringify({ app: 'machi-memocho', version: 1, items })

    it('parseMemochoJSON: 空でない文字列の osmDeletedAt は保持される', () => {
      const { items } = parseMemochoJSON(wrap([
        { ...makeItem(), osmDeletedAt: '2026-12-12T00:00:00.000Z' },
      ]))
      expect(items[0].osmDeletedAt).toBe('2026-12-12T00:00:00.000Z')
    })

    it('parseMemochoJSON: 欠落・空文字・型違いの osmDeletedAt は落とされる', () => {
      const { items } = parseMemochoJSON(wrap([
        makeItem(), // 欠落
        { ...makeItem({ id: 2 }), osmDeletedAt: '' }, // 空文字
        { ...makeItem({ id: 3 }), osmDeletedAt: 42 }, // 型違い
      ]))
      for (const item of items) {
        expect('osmDeletedAt' in item).toBe(false)
      }
    })

    it('loadMemocho: 保存済みの osmDeletedAt は保持される', () => {
      localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([
        { ...makeItem(), osmDeletedAt: '2026-12-12T00:00:00.000Z' },
      ]))
      expect(loadMemocho()[0].osmDeletedAt).toBe('2026-12-12T00:00:00.000Z')
    })
  })

  describe('多冊子登録モデル（Issue #76 第1段階）', () => {
    const result = () => makeResult() // node/123
    const inBook = (bookId, overrides = {}) =>
      makeItem({ type: 'node', id: 123, bookId, ...overrides })

    it('同じ施設を冊子A・冊子Bの両方に追加でき、同一冊子への再追加は増えない', () => {
      let items = addMemocho([], result(), 'sb_A')
      expect(items).toHaveLength(1)
      expect(items[0].bookId).toBe('sb_A')
      expect(items[0].name).toBe('テスト施設')

      items = addMemocho(items, result(), 'sb_B')
      expect(items).toHaveLength(2)
      expect(items[1].bookId).toBe('sb_B')

      // 同一冊子（A）への再追加 → 増えない（同じ配列を返す）
      const next = addMemocho(items, result(), 'sb_A')
      expect(next).toHaveLength(2)
      expect(next[0]).toBe(items[0])
      expect(next[1]).toBe(items[1])
    })

    it('bookId を指定しない場合は default 冊子に追加される', () => {
      const items = addMemocho([], result())
      expect(items).toHaveLength(1)
      expect(items[0].bookId).toBe('default')
    })

    it('冊子Aのごみ箱にある施設を冊子Bへ追加すると新規登録になり、冊子Aのごみ箱はそのまま残る。冊子Aへ再追加すると冊子Aのごみ箱が復元される', () => {
      const items = [
        inBook('sb_A', { deletedAt: '2026-01-02T00:00:00.000Z', name: 'Aのごみ箱', memo: 'Aメモ', rating: 4 }),
      ]
      // 冊子Bへの追加 → 新規登録。冊子Aのごみ箱はそのまま（同じ参照）
      const next = addMemocho(items, result(), 'sb_B')
      expect(next).toHaveLength(2)
      expect(next[1].bookId).toBe('sb_B')
      expect(next[1].deletedAt).toBeUndefined()
      expect(next[1].name).toBe('テスト施設')
      expect(next[0]).toBe(items[0])
      expect(next[0].deletedAt).toBe('2026-01-02T00:00:00.000Z')

      // 冊子Aへの再追加 → 冊子Aのごみ箱が復元される（メモ・評価が保持）
      const next2 = addMemocho(next, result(), 'sb_A')
      expect(next2).toHaveLength(2)
      expect(next2[0].deletedAt).toBeUndefined()
      expect(next2[0].bookId).toBe('sb_A')
      expect(next2[0].memo).toBe('Aメモ')
      expect(next2[0].rating).toBe(4)
      expect(next2[1].bookId).toBe('sb_B')
    })

    it('hasMemochoInBook が冊子ごとに正しく判定する', () => {
      const items = [
        inBook('sb_A'), // active
        makeItem({ type: 'node', id: 124, bookId: 'sb_B' }), // active
        inBook('sb_B', { deletedAt: '2026-01-02T00:00:00.000Z' }), // trash
      ]
      expect(hasMemochoInBook(items, 'node/123', 'sb_A')).toBe(true)
      expect(hasMemochoInBook(items, 'node/123', 'sb_B')).toBe(false) // B はごみ箱のみ
      expect(hasMemochoInBook(items, 'node/124', 'sb_B')).toBe(true)
      expect(hasMemochoInBook(items, 'node/123', 'sb_C')).toBe(false) // その冊子に無い
      expect(hasMemochoInBook(items, 'node/999', 'sb_A')).toBe(false) // キー不一致
      expect(hasMemochoInBook([], 'node/123', 'sb_A')).toBe(false)
      // bookId が未指定なら default（欠落 bookId のアイテムも default として扱われる）
      expect(hasMemochoInBook([makeItem({ type: 'node', id: 123 })], 'node/123', undefined)).toBe(true)
    })

    it('冊子スコープ付きの trash/restore/remove/updateMemo/updateRating/updateItemFields が他冊子の同じ施設に影響しない', () => {
      const items = [
        makeItem({ type: 'node', id: 1, bookId: 'sb_A', memo: 'Aメモ', rating: 1 }),
        makeItem({ type: 'node', id: 1, bookId: 'sb_B', memo: 'Bメモ', rating: 2 }),
      ]

      const trashed = trashMemocho(items, 'node/1', 'sb_A')
      expect(trashed[0].deletedAt).toBeTypeOf('string')
      expect(trashed[1].deletedAt).toBeUndefined() // B は不変

      const restored = restoreMemocho(trashed, 'node/1', 'sb_A')
      expect(restored[0].deletedAt).toBeUndefined()
      expect(restored[1].deletedAt).toBeUndefined() // B は不変

      const removed = removeMemocho(items, 'node/1', 'sb_A')
      expect(removed).toHaveLength(1)
      expect(removed[0].bookId).toBe('sb_B')

      const memo = updateMemo(items, 'node/1', 'Bのみ変更', 'sb_B')
      expect(memo[1].memo).toBe('Bのみ変更')
      expect(memo[0].memo).toBe('Aメモ') // A は不変

      const rating = updateRating(items, 'node/1', 5, 'sb_B')
      expect(rating[1].rating).toBe(5)
      expect(rating[0].rating).toBe(1) // A は不変

      const fields = updateItemFields(items, 'node/1', { cmmId: 'cmm_1' }, 'sb_B')
      expect(fields[1].cmmId).toBe('cmm_1')
      expect('cmmId' in fields[0]).toBe(false) // A は不変
    })

    it('restoreMemocho: 同じキーのアクティブアイテムがある範囲では復元しない。複数ごみ箱がある場合は1件だけ復元する', () => {
      const items = [
        makeItem({ type: 'node', id: 1, bookId: 'sb_A' }), // A: active
        makeItem({ type: 'node', id: 1, bookId: 'sb_A', deletedAt: '2026-01-02T00:00:00.000Z' }), // A: trash
        makeItem({ type: 'node', id: 1, bookId: 'sb_B', deletedAt: '2026-01-02T00:00:00.000Z' }), // B: trash
      ]
      // sb_A をスコープ: A にアクティブが既に存在 → 復元しない（そのまま）
      expect(restoreMemocho(items, 'node/1', 'sb_A')).toBe(items)

      // sb_B をスコープ: B にアクティブなし → B のごみ箱を復元、A は影響しない
      const nextB = restoreMemocho(items, 'node/1', 'sb_B')
      expect(nextB[2].deletedAt).toBeUndefined()
      expect(nextB[0].deletedAt).toBeUndefined()
      expect(nextB[1].deletedAt).toBe('2026-01-02T00:00:00.000Z')

      // 未指定（メモ帳全体）: アクティブが A にある → 復元しない
      expect(restoreMemocho(items, 'node/1')).toBe(items)

      // スコープ内にごみ箱が複数 → 最初の1件だけ復元
      const two = [
        makeItem({ type: 'node', id: 1, bookId: 'sb_A', deletedAt: '2026-01-02T00:00:00.000Z' }),
        makeItem({ type: 'node', id: 1, bookId: 'sb_A', deletedAt: '2026-01-03T00:00:00.000Z' }),
      ]
      const nextTwo = restoreMemocho(two, 'node/1', 'sb_A')
      expect(nextTwo[0].deletedAt).toBeUndefined()
      expect(nextTwo[1].deletedAt).toBe('2026-01-03T00:00:00.000Z')
    })

    it('updateBook: 移動先に同じ施設がある場合は変更されない', () => {
      const src = [
        makeItem({ type: 'node', id: 1, bookId: 'sb_A' }),
        makeItem({ type: 'node', id: 2, bookId: 'sb_A' }),
        makeItem({ type: 'node', id: 2, bookId: 'sb_B' }), // 移動先にアクティブ存在
      ]
      expect(updateBook(src, 'node/2', 'sb_B')).toBe(src) // アクティブとの衝突 → 変更なし

      const src2 = [
        makeItem({ type: 'node', id: 1, bookId: 'sb_A' }),
        makeItem({ type: 'node', id: 1, bookId: 'sb_B', deletedAt: '2026-01-02T00:00:00.000Z' }), // 移動先にごみ箱存在
      ]
      expect(updateBook(src2, 'node/1', 'sb_B')).toBe(src2) // ごみ箱との衝突でも変更なし

      // 衝突なし → bookId が差し替わる
      const next = updateBook(src, 'node/1', 'sb_B')
      expect(next[0].bookId).toBe('sb_B')
      expect(next[1].bookId).toBe('sb_A')
      expect(next[2].bookId).toBe('sb_B')
    })

    it('moveBookItems: 移動先に同じ施設がアクティブで存在する場合、移動分はごみ箱状態で移動先に入り、メモ内容が保持される', () => {
      const items = [
        makeItem({ type: 'node', id: 1, bookId: 'sb_A', memo: 'Aのメモ', rating: 3 }),
        makeItem({ type: 'node', id: 2, bookId: 'sb_A', memo: 'Bのメモ' }),
        makeItem({ type: 'node', id: 3, bookId: 'sb_A', deletedAt: '2026-01-02T00:00:00.000Z' }),
        makeItem({ type: 'node', id: 1, bookId: 'sb_B', name: 'B側の施設' }), // 移動先でアクティブ
      ]
      const next = moveBookItems(items, 'sb_A', 'sb_B')

      // node/1: 衝突 → ごみ箱状態で移動先に入り、内容が保持される
      expect(next.filter((item) => item.id === 1 && item.bookId === 'sb_A')).toHaveLength(0)
      const b1s = next.filter((item) => item.id === 1 && item.bookId === 'sb_B')
      expect(b1s).toHaveLength(2) // 移動先既存 + 移動分
      const moved = b1s.find((item) => item.memo === 'Aのメモ')
      expect(moved).toBeTruthy()
      expect(moved.deletedAt).toBeTypeOf('string')
      expect(moved.memo).toBe('Aのメモ') // メモ保持
      expect(moved.rating).toBe(3) // 評価保持
      // 移動先の既存アイテムはアクティブのまま
      const existing = b1s.find((item) => item.name === 'B側の施設')
      expect(existing.deletedAt).toBeUndefined()

      // node/2: 衝突なし → 従来どおり移動
      const moved2 = next.find((item) => item.id === 2 && item.bookId === 'sb_B')
      expect(moved2.deletedAt).toBeUndefined()
      expect(moved2.memo).toBe('Bのメモ')

      // node/3: 既にごみ箱 → そのままの deletedAt で移動
      const moved3 = next.find((item) => item.id === 3 && item.bookId === 'sb_B')
      expect(moved3.deletedAt).toBe('2026-01-02T00:00:00.000Z')
    })

    it('addImportedMemo / mergeMemocho: 同じ施設・別冊子の取り込みができる。同じ冊子への再取り込みは重複しない', () => {
      const entry = {
        key: 'node/123', name: '取り込み', memo: 'メモ', rating: 0,
        bookId: 'sb_A', cmmId: 'cmm_1', cmmUpdatedAt: '2026-03-01T00:00:00.000Z',
      }

      // 初回（sb_A）: 追加
      let items = addImportedMemo([], entry)
      expect(items).toHaveLength(1)
      expect(items[0].bookId).toBe('sb_A')

      // 同じ冊子（sb_A）の再取り込み → 重複しない（同じ配列）
      expect(addImportedMemo(items, entry)).toBe(items)

      // 別冊子（sb_B）の取り込み → 許可
      const items2 = addImportedMemo(items, { ...entry, bookId: 'sb_B' })
      expect(items2).toHaveLength(2)
      expect(items2[1].bookId).toBe('sb_B')

      // 別冊子（sb_B）への再取り込み（別 cmmId でも）→ 重複しない
      expect(addImportedMemo(items2, { ...entry, bookId: 'sb_B', cmmId: 'cmm_2' })).toBe(items2)

      // bookId が欠落 → 'default' として扱われ、別取り込みとなる
      const items3 = addImportedMemo(items2, { ...entry, bookId: null })
      expect(items3).toHaveLength(3)
      expect(items3[2].bookId).toBe('default')

      // mergeMemocho: 別冊子の同じ施設は別登録として取り込まれる
      const current = [makeItem({ type: 'node', id: 123, bookId: 'sb_A' })]
      const imported = [makeItem({ type: 'node', id: 123, bookId: 'sb_B', name: 'B側' })]
      const merged = mergeMemocho(current, imported)
      expect(merged.items).toHaveLength(2)
      expect(merged.added).toHaveLength(1)
      expect(merged.skipped).toBe(0)

      // 同一冊子の再取り込み → 重複しない（既存を優先）
      const merged2 = mergeMemocho(current, [makeItem({ type: 'node', id: 123, bookId: 'sb_A', name: 'A' })])
      expect(merged2.items).toHaveLength(1)
      expect(merged2.added).toHaveLength(0)
      expect(merged2.skipped).toBe(1)
      expect(merged2.items[0].name).toBe('既存施設') // 既存優先
    })

    it('addImportedMemo: local/<uuid> の key はローカル施設として追加される（id は文字列）', () => {
      const entry = {
        key: 'local/uuid-1234', name: 'ローカルカフェ', memo: 'メモ', rating: 3,
        bookId: 'sb_A', cmmId: 'cmm_1', cmmUpdatedAt: '2026-03-01T00:00:00.000Z',
        lat: 35.1, lon: 139.1, tags: { name: 'ローカルカフェ' },
      }

      // 初回: 追加。id は数値化されず文字列のまま
      let items = addImportedMemo([], entry)
      expect(items).toHaveLength(1)
      expect(items[0].type).toBe('local')
      expect(items[0].id).toBe('uuid-1234')
      expect(items[0].bookId).toBe('sb_A')
      expect(items[0].lat).toBe(35.1)
      expect(items[0].lon).toBe(139.1)
      expect(items[0].rating).toBe(3)
      expect(items[0].tags).toEqual({ name: 'ローカルカフェ' })

      // 同じ冊子の再取り込み → 重複しない（同じ配列）
      expect(addImportedMemo(items, entry)).toBe(items)

      // 別冊子への取り込み → 許可
      const items2 = addImportedMemo(items, { ...entry, bookId: 'sb_B' })
      expect(items2).toHaveLength(2)
      expect(items2[1].bookId).toBe('sb_B')
    })

    it('addImportedMemo: local/ の不正 key（空 id）は追加されない', () => {
      const entry = { key: 'local/', name: 'ローカルカフェ', memo: '', rating: 0, bookId: 'sb_A' }
      expect(addImportedMemo([], entry)).toEqual([])
      // id が数字でも local の id は文字列として保持される
      const items = addImportedMemo([], { key: 'local/123', name: 'x', memo: '', rating: 0, bookId: 'sb_A' })
      expect(items).toHaveLength(1)
      expect(items[0].id).toBe('123')
    })
  })
})

describe('mapImage（地図サムネイル）', () => {
  const base = {
    type: 'node', id: 55, name: 'サムネイル店', lat: 34.7, lon: 135.5,
    tags: { name: 'サムネイル店', amenity: 'cafe' }, memo: '', addedAt: '2026-01-01T00:00:00.000Z',
  }
  const wrap = (items) => JSON.stringify({ app: 'machi-memocho', version: 1, items })

  it('updateMapImage で対象アイテムにだけ付く', () => {
    const next = updateMapImage([base], 'node/55', 'data:image/jpeg;base64,QUJD')
    expect(next[0].mapImage).toBe('data:image/jpeg;base64,QUJD')
    expect(base.mapImage).toBeUndefined()
  })

  it('parseMemochoJSON は正しい mapImage を保持する', () => {
    const { items } = parseMemochoJSON(wrap([{ ...base, mapImage: 'data:image/jpeg;base64,QUJD' }]))
    expect(items[0].mapImage).toBe('data:image/jpeg;base64,QUJD')
  })

  it('parseMemochoJSON は画像でない文字列を落とす', () => {
    const { items } = parseMemochoJSON(wrap([{ ...base, mapImage: 'https://example.com/x.png' }]))
    expect(items[0].mapImage).toBeUndefined()
  })

  it('mapImage が無いアイテムにはフィールド自体が付かない', () => {
    const { items } = parseMemochoJSON(wrap([base]))
    expect('mapImage' in items[0]).toBe(false)
  })
})

describe('ローカル施設（Issue #77 第1段階）', () => {
  const makeLocal = (overrides = {}) =>
    createLocalFacility({
      name: 'ローカルカフェ',
      lat: 35.68,
      lon: 139.77,
      tags: { name: 'ローカルカフェ', amenity: 'cafe' },
      ...overrides,
    })

  it('createLocalFacility: UUID を発行し { type, id, lat, lon, tags } を返す。name は tags.name に反映する', () => {
    const item = makeLocal()
    expect(item.type).toBe('local')
    expect(typeof item.id).toBe('string')
    expect(item.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
    expect(item.lat).toBe(35.68)
    expect(item.lon).toBe(139.77)
    expect(item.tags).not.toBe(null)
    expect(item.tags.name).toBe('ローカルカフェ')
    expect(item.tags.amenity).toBe('cafe')
  })

  it('createLocalFacility: 呼び出しごとに別の UUID を発行する', () => {
    const a = makeLocal()
    const b = makeLocal()
    expect(a.id).not.toBe(b.id)
  })

  it('createLocalFacility: lat / lon が有限の数値でない場合は null を返す', () => {
    for (const lat of [NaN, Infinity, -Infinity, '35.68', null, undefined]) {
      expect(createLocalFacility({ name: 'X', lat, lon: 139.77, tags: {} })).toBeNull()
    }
    for (const lon of [NaN, Infinity, -Infinity, '139.77', null, undefined]) {
      expect(createLocalFacility({ name: 'X', lat: 35.68, lon, tags: {} })).toBeNull()
    }
  })

  it('createLocalFacility: tags は浅いコピー（元のオブジェクトと独立）', () => {
    const tags = { name: 'A', amenity: 'cafe' }
    const item = createLocalFacility({ name: 'A', lat: 35.68, lon: 139.77, tags })
    expect(item.tags).not.toBe(tags)
    tags.amenity = 'changed'
    expect(item.tags.amenity).toBe('cafe') // 元を変えてもコピーは不変
  })

  it('createLocalFacility: tags が無い・name が空の場合は tags が null のまま', () => {
    const item = createLocalFacility({ name: '', lat: 35.68, lon: 139.77, tags: null })
    expect(item.tags).toBeNull()
  })

  it('isLocalFacility: type が local かつ id が非空の文字列のときのみ true', () => {
    const item = makeLocal()
    expect(isLocalFacility(item)).toBe(true)
    expect(isLocalFacility({ ...item, id: 123 })).toBe(false) // 数値 id は不正
    expect(isLocalFacility({ ...item, id: '' })).toBe(false)
    expect(isLocalFacility({ type: 'node', id: 123 })).toBe(false)
    expect(isLocalFacility({ type: 'way', id: 456 })).toBe(false)
    expect(isLocalFacility(null)).toBe(false)
    expect(isLocalFacility([])).toBe(false)
  })

  it('addMemocho: ローカル施設のスナップショットを追加できる', () => {
    const result = makeLocal()
    const items = addMemocho([], result)
    expect(items).toHaveLength(1)
    expect(items[0].type).toBe('local')
    expect(items[0].id).toBe(result.id)
    expect(items[0].name).toBe('ローカルカフェ')
    expect(items[0].lat).toBe(35.68)
    expect(items[0].lon).toBe(139.77)
    expect(items[0].memo).toBe('')
    expect(items[0].rating).toBe(0)
    expect(items[0].bookId).toBe('default')
  })

  it('addMemocho: type "local" で数値 id、または "node" で文字列 id は追加しない', () => {
    const items = []
    expect(addMemocho(items, { type: 'local', id: 123, lat: 35.68, lon: 139.77, tags: null })).toBe(items)
    expect(addMemocho(items, { type: 'node', id: '123', lat: 35.68, lon: 139.77, tags: null })).toBe(items)
  })

  it('同じローカル施設を別冊子に追加でき、メモ・評価・ごみ箱状態は冊子ごとに独立する', () => {
    const result = makeLocal()
    const key = memochoKeyOf(result)
    let items = addMemocho([], result, 'sb_A')
    items = addMemocho(items, result, 'sb_B')
    expect(items).toHaveLength(2)
    expect(items[0].bookId).toBe('sb_A')
    expect(items[1].bookId).toBe('sb_B')

    // 同一冊子への再追加は増えない
    expect(addMemocho(items, result, 'sb_A')).toBe(items)

    // メモ・評価は冊子ごとに独立
    const memo = updateMemo(items, key, 'Aだけ', 'sb_A')
    expect(memo[0].memo).toBe('Aだけ')
    expect(memo[1].memo).toBe('')
    const rating = updateRating(items, key, 4, 'sb_B')
    expect(rating[1].rating).toBe(4)
    expect(rating[0].rating).toBe(0)

    // ごみ箱は冊子ごとに独立
    const trashed = trashMemocho(memo, key, 'sb_A')
    expect(trashed[0].deletedAt).toBeTypeOf('string')
    expect(trashed[1].deletedAt).toBeUndefined()

    // 冊子Aへ再追加 → 冊子Aのごみ箱が復元される（冊子Bには影響しない）
    const next = addMemocho(trashed, result, 'sb_A')
    expect(next[0].deletedAt).toBeUndefined()
    expect(next[0].memo).toBe('Aだけ') // メモ保持
    expect(next[1].deletedAt).toBeUndefined()
  })

  it('saveMemocho → loadMemocho でローカル施設が欠落・変形しない', () => {
    const result = makeLocal()
    const items = addMemocho([], result)
    saveMemocho(items)
    const loaded = loadMemocho()
    expect(loaded).toHaveLength(1)
    expect(loaded[0]).toEqual({ ...items[0], bookId: 'default' })
    expect(loaded[0].id).toBe(result.id) // UUID 文字列が保持される
  })

  it('serialize → parse でローカル施設が往復する', () => {
    const items = addMemocho([], makeLocal())
    const { items: round } = parseMemochoJSON(serializeMemocho(items))
    expect(round).toEqual(items.map((item) => ({ ...item, bookId: 'default' })))
  })

  it('mergeMemocho: ローカル施設もキー（local/<uuid>）で合流する', () => {
    const result = makeLocal()
    const current = [addMemocho([], result)[0]]
    // 別 UUID のローカル施設 → 新規登録
    const { items, added, skipped } = mergeMemocho(current, [makeLocal({ name: '別' })])
    expect(items).toHaveLength(2)
    expect(added).toHaveLength(1)
    expect(skipped).toBe(0)
    // 同じ UUID → 既存を優先してスキップ
    const { skipped: skippedSame } = mergeMemocho(current, [result])
    expect(skippedSame).toBe(1)
  })

  it('loadMemocho: type "local" で数値 id、または未知の type のアイテムは除外される', () => {
    const valid = makeItem()
    localStorage.setItem(
      MEMOCHO_STORAGE_KEY,
      JSON.stringify([
        valid,
        { ...makeLocal(), id: 123 }, // local で数値 id → 不正
        { type: 'planet', id: 1 }, // 未知の type
      ])
    )
    expect(loadMemocho()).toEqual([{ ...valid, bookId: 'default' }])
  })

  it('parseMemochoJSON: type "local" で数値 id のアイテムは throw する', () => {
    expect(() =>
      parseMemochoJSON(JSON.stringify({
        app: 'machi-memocho', version: 1,
        items: [{ ...makeLocal(), id: 123 }],
      }))
    ).toThrow(/id/)
  })

  it('ローカル施設を含まない旧データは従来どおり読み込める', () => {
    const items = [makeItem(), makeItem({ type: 'node', id: 789 })]
    const { items: parsed } = parseMemochoJSON(JSON.stringify({ app: 'machi-memocho', version: 1, items }))
    expect(parsed).toHaveLength(2)
    expect(parsed[0].type).toBe('way')
    expect(parsed[0].id).toBe(456)
    expect(parsed[1].type).toBe('node')
    expect(parsed[1].id).toBe(789)
  })

  it('冊子の複製でローカル施設はローカル施設のまま複製される（OSM 地物に扱い替わらない）', () => {
    const local = {
      ...makeLocal(),
      name: 'ローカルカフェ',
      memo: 'メモ',
      rating: 3,
      bookId: 'b-park',
    }
    const result = addCopiedBookMemos([], [local], 'b-shop')
    expect(result).toHaveLength(1)
    expect(result[0].type).toBe('local')
    expect(result[0].id).toBe(local.id)
    expect(result[0].name).toBe('ローカルカフェ')
    expect(result[0].bookId).toBe('b-shop')
    expect(result[0].memo).toBe('メモ')
    expect(result[0].rating).toBe(3)
    expect(result[0].cmmId).toBeUndefined()
  })
})

describe('updateLocalFacility（Issue #77 第1段階-4）', () => {
  const makeLocal = (overrides = {}) =>
    createLocalFacility({
      name: 'ローカルカフェ',
      lat: 35.68,
      lon: 139.77,
      tags: { name: 'ローカルカフェ', amenity: 'cafe' },
      ...overrides,
    })
  // ストアに入っている形（addMemocho で正規化済み: 上位 name 付き）のアイテムを作る
  const makeStoreItem = (result, bookId = 'default') => addMemocho([], result, bookId)[0]

  it('キーに一致する全アイテム（冊子・ごみ箱状態を問わない）に name/lat/lon/tags を反映する', () => {
    const result = makeLocal()
    const key = memochoKeyOf(result)
    const items = [makeStoreItem(result, 'sb_A'), makeStoreItem(result, 'sb_B')]
    // 1つはごみ箱入り
    const withTrash = items.map((item) => (item.bookId === 'sb_A' ? { ...item, deletedAt: '2026-01-01' } : item))
    const next = updateLocalFacility(withTrash, key, {
      name: '改名カフェ',
      lat: 35.69,
      lon: 139.78,
      tags: { name: '改名カフェ', amenity: 'cafe' },
    })
    expect(next).toHaveLength(2)
    for (const item of next) {
      expect(item.name).toBe('改名カフェ')
      expect(item.lat).toBe(35.69)
      expect(item.lon).toBe(139.78)
      expect(item.tags).toEqual({ name: '改名カフェ', amenity: 'cafe' })
    }
  })

  it('memo / rating / bookId / addedAt / deletedAt は変更しない', () => {
    const result = makeLocal()
    const key = memochoKeyOf(result)
    const items = [
      { ...makeStoreItem(result), bookId: 'sb_A', memo: 'メモA', rating: 4, addedAt: '2026-01-01' },
      { ...makeStoreItem(result), bookId: 'sb_B', memo: 'メモB', rating: 0, addedAt: '2026-01-02', deletedAt: '2026-01-03' },
    ]
    const next = updateLocalFacility(items, key, {
      name: '改名カフェ',
      lat: 35.69,
      lon: 139.78,
      tags: { name: '改名カフェ', amenity: 'cafe' },
    })
    expect(next[0].memo).toBe('メモA')
    expect(next[0].rating).toBe(4)
    expect(next[0].bookId).toBe('sb_A')
    expect(next[0].addedAt).toBe('2026-01-01')
    expect(next[0].deletedAt).toBeUndefined()
    expect(next[1].memo).toBe('メモB')
    expect(next[1].rating).toBe(0)
    expect(next[1].bookId).toBe('sb_B')
    expect(next[1].addedAt).toBe('2026-01-02')
    expect(next[1].deletedAt).toBe('2026-01-03')
  })

  it('OSM 地物のキー（node/… など）は更新せず、同じ配列を返す', () => {
    const items = [makeStoreItem(makeLocal()), { type: 'node', id: 123, name: 'OSM', lat: 35.0, lon: 139.0, tags: {} }]
    const next = updateLocalFacility(items, 'node/123', {
      name: '改名',
      lat: 35.69,
      lon: 139.78,
      tags: { name: '改名' },
    })
    expect(next).toBe(items)
  })

  it('キーが local/ で始まらない（空・undefined・誤った形式）場合は同じ配列を返す', () => {
    const items = [makeStoreItem(makeLocal())]
    for (const key of ['', undefined, 'local', 'local/', 'node/1', 'local/123']) {
      expect(updateLocalFacility(items, key, { name: 'x' })).toBe(items)
    }
  })

  it('対応するアイテムが無い場合は同じ配列を返す', () => {
    const items = [makeStoreItem(makeLocal())]
    const other = makeLocal()
    expect(updateLocalFacility(items, memochoKeyOf(other), { name: 'x' })).toBe(items)
  })

  it('name は tags.name にも反映する（追加時と同じ形）', () => {
    const result = makeLocal()
    const key = memochoKeyOf(result)
    const items = [makeStoreItem(result)]
    const next = updateLocalFacility(items, key, {
      name: '改名カフェ',
      lat: 35.69,
      lon: 139.78,
      tags: { amenity: 'cafe' }, // tags に name 未指定
    })
    expect(next[0].name).toBe('改名カフェ')
    expect(next[0].tags.name).toBe('改名カフェ')
    expect(next[0].tags.amenity).toBe('cafe')
  })

  it('tags は浅いコピー（元タグオブジェクトに汚染されない）', () => {
    const result = makeLocal()
    const key = memochoKeyOf(result)
    const items = [makeStoreItem(result)]
    const tags = { name: '改名カフェ', amenity: 'cafe' }
    const next = updateLocalFacility(items, key, { name: '改名カフェ', lat: 35.69, lon: 139.78, tags })
    expect(next[0].tags).not.toBe(tags)
    tags.amenity = 'changed'
    expect(next[0].tags.amenity).toBe('cafe')
  })

  it('非有限の lat/lon、空の name、不正の tags は既存値を保持する', () => {
    const result = makeLocal()
    const key = memochoKeyOf(result)
    const items = [makeStoreItem(result)]
    const next = updateLocalFacility(items, key, {
      name: '',
      lat: NaN,
      lon: Infinity,
      tags: 'bad',
    })
    expect(next[0].name).toBe('ローカルカフェ')
    expect(next[0].lat).toBe(35.68)
    expect(next[0].lon).toBe(139.77)
    expect(next[0].tags).toBe(items[0].tags)
  })
})

describe('rating（0〜5の評価、0＝未評価）', () => {
  const base = {
    type: 'node', id: 66, name: '評価店', lat: 34.7, lon: 135.5,
    tags: { name: '評価店', amenity: 'cafe' }, memo: '', addedAt: '2026-01-01T00:00:00.000Z',
  }
  const wrap = (items) => JSON.stringify({ app: 'machi-memocho', version: 1, items })

  it('updateRating で対象アイテムにだけ rating が付く', () => {
    const next = updateRating([base], 'node/66', 4)
    expect(next[0].rating).toBe(4)
    expect(base.rating).toBeUndefined()
  })

  it('updateRating に 0 を渡すと未評価に戻る（評価解除）', () => {
    const next = updateRating([{ ...base, rating: 4 }], 'node/66', 0)
    expect(next[0].rating).toBe(0)
  })

  it('updateRating は 0〜5 の整数以外の値では変更しない', () => {
    const src = [{ ...base, rating: 4 }]
    for (const bad of [6, -1, 3.5, '3', true, null, undefined]) {
      expect(updateRating(src, 'node/66', bad)).toEqual(src)
    }
    expect(src[0].rating).toBe(4) // 元は不変
  })

  it('parseMemochoJSON は正しい rating（0〜5 の整数）を保持する', () => {
    for (const good of [0, 1, 2, 3, 4, 5]) {
      const { items } = parseMemochoJSON(wrap([{ ...base, rating: good }]))
      expect(items[0].rating).toBe(good)
    }
  })

  it('parseMemochoJSON は不正な rating を 0（未評価）に落とす（寛容な方式）', () => {
    for (const bad of [6, -1, 3.5, '3', true, null, undefined]) {
      const { items } = parseMemochoJSON(wrap([{ ...base, rating: bad }]))
      expect(items[0].rating).toBe(0)
    }
  })

  it('rating が無いアイテムは 0（未評価）として正規化される', () => {
    const { items } = parseMemochoJSON(wrap([base]))
    expect(items[0].rating).toBe(0)
  })

  it('serializeMemocho → parseMemochoJSON で rating が往復する', () => {
    const items = [{ ...base, rating: 2, mapImage: 'data:image/jpeg;base64,QUJD' }]
    const { items: round } = parseMemochoJSON(serializeMemocho(items))
    expect(round[0].rating).toBe(2)
    expect(round[0].mapImage).toBe('data:image/jpeg;base64,QUJD')
  })
})

describe('migrateLocalFacility（Issue #77 第3段階-1）', () => {
  // ストアに入っている形のローカル施設アイテム（addMemocho で正規化済み）
  const makeLocalItem = (uuid, overrides = {}) =>
    addMemocho(
      [],
      { type: 'local', id: uuid, name: 'テスト施設', lat: 34.8, lon: 135.5, tags: { name: 'テスト施設', amenity: 'cafe' } },
      'sb_A',
    )[0]

  it('type/id を付け替え、name・memo・rating・bookId・createdAt・lat/lon・tags・cmmId などを保持する', () => {
    const base = makeLocalItem('uuid-1')
    const item = {
      ...base,
      memo: '备用メモ',
      rating: 4,
      createdAt: '2026-12-01T00:00:00.000Z',
      cmmId: 'cmm-xyz',
      cmmUpdatedAt: '2026-12-02T00:00:00.000Z',
    }
    const { items, migratedCount, conflictCount } = migrateLocalFacility([item], 'uuid-1', 'node', '14465287286')
    expect(migratedCount).toBe(1)
    expect(conflictCount).toBe(0)
    expect(items[0].type).toBe('node')
    expect(items[0].id).toBe(14465287286)
    expect(memochoKeyOf(items[0])).toBe('node/14465287286')
    // 他の項目はそのまま
    expect(items[0].name).toBe('テスト施設')
    expect(items[0].memo).toBe('备用メモ')
    expect(items[0].rating).toBe(4)
    expect(items[0].bookId).toBe('sb_A')
    expect(items[0].createdAt).toBe('2026-12-01T00:00:00.000Z')
    expect(items[0].lat).toBe(34.8)
    expect(items[0].lon).toBe(135.5)
    expect(items[0].tags).toEqual({ name: 'テスト施設', amenity: 'cafe' })
    expect(items[0].cmmId).toBe('cmm-xyz')
    expect(items[0].cmmUpdatedAt).toBe('2026-12-02T00:00:00.000Z')
  })

  it('全冊子・ごみ箱込みで対象となる', () => {
    const a = makeLocalItem('uuid-1')
    const b = { ...a, bookId: 'sb_B' }
    const inTrash = { ...a, bookId: 'sb_C', deletedAt: '2026-12-03T00:00:00.000Z' }
    const { items, migratedCount } = migrateLocalFacility([a, b, inTrash], 'uuid-1', 'node', '100')
    expect(migratedCount).toBe(3)
    for (const item of items) {
      expect(item.type).toBe('node')
      expect(item.id).toBe(100)
    }
    // 付替え後でも deletedAt / bookId はそのまま
    expect(items[2].deletedAt).toBe('2026-12-03T00:00:00.000Z')
    expect(items[2].bookId).toBe('sb_C')
  })

  it('同じ冊子に付け替え先キーのアイテムがあれば競合として残す（他冊子は独立）', () => {
    const local = makeLocalItem('uuid-1')
    const existing = addMemocho([], { type: 'node', id: 100, name: '既存' }, 'sb_A')[0]
    const otherBookCopy = { ...local, bookId: 'sb_B' } // sb_B には node/100 が無い
    const { items, migratedCount, conflictCount } = migrateLocalFacility(
      [local, existing, otherBookCopy],
      'uuid-1',
      'node',
      '100',
    )
    expect(conflictCount).toBe(1) // sb_A の方は競合でそのまま
    expect(migratedCount).toBe(1) // sb_B の方は独立して付替え
    const inA = items.find((it) => it.bookId === 'sb_A')
    const inB = items.find((it) => it.bookId === 'sb_B')
    expect(memochoKeyOf(inA)).toBe('local/uuid-1') // 元のまま
    expect(memochoKeyOf(inB)).toBe('node/100')
  })

  it('両方の冊子に付け替え先があれば付け替えず競合2件になる', () => {
    const local = makeLocalItem('uuid-1')
    const copyB = { ...local, bookId: 'sb_B' }
    const existingA = addMemocho([], { type: 'node', id: 100, name: '既存A' }, 'sb_A')[0]
    const existingB = addMemocho([], { type: 'node', id: 100, name: '既存B' }, 'sb_B')[0]
    const { items, migratedCount, conflictCount } = migrateLocalFacility(
      [local, copyB, existingA, existingB],
      'uuid-1',
      'node',
      '100',
    )
    expect(conflictCount).toBe(2)
    expect(migratedCount).toBe(0)
    expect(items.filter((it) => memochoKeyOf(it) === 'local/uuid-1')).toHaveLength(2) // どちらも元のまま
  })

  it('対象が無ければ items は無変更（同じ参照）', () => {
    const items = [makeLocalItem('uuid-1')]
    const result = migrateLocalFacility(items, 'uuid-999', 'node', '100')
    expect(result.items).toBe(items)
    expect(result.migratedCount).toBe(0)
    expect(result.conflictCount).toBe(0)
  })

  it('不正な引数（型・osmId 形式）では何もせず無変更', () => {
    const items = [makeLocalItem('uuid-1')]
    for (const [uuid, type, id] of [
      ['', 'node', '100'],
      ['uuid-1', 'local', '100'],
      ['uuid-1', 'area', '100'],
      ['uuid-1', 'node', '0'],
      ['uuid-1', 'node', '-1'],
      ['uuid-1', 'node', 100],
      ['uuid-1', 'node', '012'],
    ]) {
      const result = migrateLocalFacility(items, uuid, type, id)
      expect(result.items).toBe(items)
      expect(result.migratedCount).toBe(0)
    }
  })
})
