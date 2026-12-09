// @vitest-environment jsdom
/**
 * ギルド結果照会スイープ（guildResolve.js）のテスト（Issue #77 第3段階-1）。
 * - 新版の確定対応のみメモ帳アイテムへ適用（store 経由で localStorage にも保存）
 * - リンク記録に {osmType, osmId, version, status: 'completed'} を保存（由来保持）
 * - 同版・旧版は無視。失敗時は何も変えない（未確定と区別）
 * - 照会対象はメモ帳のローカル施設（ごみ箱含む）＋リンク記録のキー全件
 * - 複数 UUID が同じ OSM ID への対応でも付け替えられる
 * - 競合（同一冊子に付け替え先キー既存）では local のまま・リンク記録は保存
 * - (#77 第3段階-3) 実際に付け替えたときだけ通知ストアに記録が増える
 *   （競合・同版無視・mappings 空・失敗では増えない）
 */
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { sweepGuildResolutions } from '../guildResolve'
import { MEMOCHO_STORAGE_KEY } from '../memocho'
import { loadSubmissionLinks, saveSubmissionLink } from '../guildSubmissionStore'
import { loadMigrationNotices } from '../migrationNotices'
import { getMemochoStoreItems, resetMemochoStore } from '../../hooks/useMemocho'

const LINK_KEY = 'machi-guild-submissions-v1'

let fetchMock
let resolveModule

function localItem(uuid, overrides = {}) {
  return {
    type: 'local',
    id: uuid,
    name: 'テスト喫茶店',
    lat: 34.8,
    lon: 135.5,
    tags: { name: 'テスト喫茶店', amenity: 'cafe' },
    memo: 'メモ',
    rating: 0,
    bookId: 'default',
    addedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }
}

function setMemocho(items) {
  localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify(items))
}

function mappingResponse(mappings) {
  fetchMock.mockResolvedValueOnce({
    ok: true,
    status: 200,
    headers: new Headers(),
    json: async () => ({ mappings }),
  })
}

function lastRequestBody() {
  const [url, options] = fetchMock.mock.calls.at(-1)
  expect(url).toMatch(/\/submissions\/resolve$/)
  return JSON.parse(options.body)
}

beforeEach(async () => {
  vi.clearAllMocks()
  localStorage.clear()
  resetMemochoStore()
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  vi.resetModules()
  resolveModule = await import('../guildResolve')
})
afterEach(() => vi.unstubAllGlobals())

describe('sweepGuildResolutions', () => {
  it('新版の確定対応をローカル施設に適用し、リンク記録に completed を保存する', async () => {
    const uuid = 'uuid-aaa'
    setMemocho([localItem(uuid)])
    saveSubmissionLink(uuid, { submissionId: 42, status: 'pending', version: '1' })
    mappingResponse([{ external_id: uuid, osm_type: 'node', osm_id: '14465287286', version: '2' }])

    const migrated = await resolveModule.sweepGuildResolutions()
    expect(migrated).toBe(1)

    // store 経由で適用され、localStorage にも保存されている
    const items = getMemochoStoreItems()
    expect(items).toHaveLength(1)
    expect(items[0].type).toBe('node')
    expect(items[0].id).toBe(14465287286)
    const saved = JSON.parse(localStorage.getItem(MEMOCHO_STORAGE_KEY))
    expect(saved[0].type).toBe('node')
    expect(saved[0].id).toBe(14465287286)
    // 他の項目は保持
    expect(saved[0].memo).toBe('メモ')
    expect(saved[0].bookId).toBe('default')

    // リンク記録: 確定対応を保存（由来の submissionId は保持される）
    const link = loadSubmissionLinks()[uuid]
    expect(link.osmType).toBe('node')
    expect(link.osmId).toBe('14465287286')
    expect(link.version).toBe('2')
    expect(link.status).toBe('completed')
    expect(link.submissionId).toBe(42)

    // (#77 第3段階-3) 付け替えが起きたので通知記録が残る
    const notices = loadMigrationNotices()
    expect(notices).toHaveLength(1)
    expect(notices[0].name).toBe('テスト喫茶店')
    expect(notices[0].key).toBe('node/14465287286')
  })

  it('リンク記録と同じ版・古い版は再適用しない', async () => {
    const uuid = 'uuid-bbb'
    setMemocho([localItem(uuid)])
    saveSubmissionLink(uuid, { submissionId: 7, osmType: 'node', osmId: '555', version: '3' })

    // 同版
    mappingResponse([{ external_id: uuid, osm_type: 'node', osm_id: '555', version: '3' }])
    expect(await resolveModule.sweepGuildResolutions()).toBe(0)
    expect(getMemochoStoreItems()[0].type).toBe('local')

    // 旧版
    mappingResponse([{ external_id: uuid, osm_type: 'node', osm_id: '555', version: '2' }])
    expect(await resolveModule.sweepGuildResolutions()).toBe(0)
    expect(getMemochoStoreItems()[0].type).toBe('local')
    expect(loadSubmissionLinks()[uuid].version).toBe('3') // 上書きされていない
    // 付け替えていないので通知記録も増えない（(#77 第3段階-3)）
    expect(loadMigrationNotices()).toHaveLength(0)
  })

  it('複数の UUID が同じ OSM ID への対応でも付け替えられる', async () => {
    setMemocho([localItem('uuid-x'), localItem('uuid-y', { bookId: 'sb_B' })])
    mappingResponse([
      { external_id: 'uuid-x', osm_type: 'way', osm_id: '9876543', version: '1' },
      { external_id: 'uuid-y', osm_type: 'way', osm_id: '9876543', version: '1' },
    ])
    const migrated = await resolveModule.sweepGuildResolutions()
    expect(migrated).toBe(2)
    for (const item of getMemochoStoreItems()) {
      expect(item.type).toBe('way')
      expect(item.id).toBe(9876543)
    }
    // 付け替えた施設ごとに通知記録が残る（(#77 第3段階-3)）
    const notices = loadMigrationNotices()
    expect(notices).toHaveLength(2)
    for (const notice of notices) {
      expect(notice.name).toBe('テスト喫茶店')
      expect(notice.key).toBe('way/9876543')
    }
  })

  it('照会対象はメモ帳のローカル施設（ごみ箱含む）＋リンク記録のキー全件', async () => {
    setMemocho([
      localItem('uuid-active'),
      localItem('uuid-trashed', { deletedAt: '2026-02-01T00:00:00.000Z' }),
      localItem('uuid-otherbook', { bookId: 'sb_B' }),
      { type: 'node', id: 123, name: 'OSM施設', bookId: 'default' }, // 対象外
    ])
    saveSubmissionLink('uuid-linkonly', { submissionId: 1 })
    mappingResponse([])

    await resolveModule.sweepGuildResolutions()
    expect(lastRequestBody().external_ids.sort()).toEqual(
      ['uuid-active', 'uuid-linkonly', 'uuid-otherbook', 'uuid-trashed'],
    )
  })

  it('対象が無いときはリクエストせず 0 を返す', async () => {
    setMemocho([{ type: 'node', id: 1, name: 'OSM施設', bookId: 'default' }])
    expect(await resolveModule.sweepGuildResolutions()).toBe(0)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    ['ネットワーク失敗', () => fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))],
    ['HTTP エラー', () => fetchMock.mockResolvedValueOnce({ ok: false, status: 500, headers: new Headers(), json: async () => ({}) })],
    ['JSON 不正', () => fetchMock.mockResolvedValueOnce({ ok: true, status: 200, headers: new Headers(), json: async () => { throw new SyntaxError() } })],
  ])('失敗時は何も変えない（%s）', async (_label, setup) => {
    const uuid = 'uuid-ccc'
    setMemocho([localItem(uuid)])
    saveSubmissionLink(uuid, { submissionId: 3, version: '1', status: 'pending' })
    setup()

    expect(await resolveModule.sweepGuildResolutions()).toBe(0)
    // アイテムは local のまま、リンク記録もそのまま
    expect(getMemochoStoreItems()[0].type).toBe('local')
    const link = loadSubmissionLinks()[uuid]
    expect(link.version).toBe('1')
    expect(link.status).toBe('pending')
    // 付け替え没有り→通知記録も没有り（(#77 第3段階-3)）
    expect(loadMigrationNotices()).toHaveLength(0)
  })

  it('mappings が空（全件未確定）なら何も変えない', async () => {
    const uuid = 'uuid-ddd'
    setMemocho([localItem(uuid)])
    saveSubmissionLink(uuid, { submissionId: 3, status: 'pending' })
    mappingResponse([])

    expect(await resolveModule.sweepGuildResolutions()).toBe(0)
    expect(getMemochoStoreItems()[0].type).toBe('local')
    expect(loadSubmissionLinks()[uuid].status).toBe('pending')
    // 照会しただけ（移行なし）では通知記録も残らない（(#77 第3段階-3)）
    expect(loadMigrationNotices()).toHaveLength(0)
  })

  it('競合（同一冊子に付け替え先キー既存）では local のまま・リンク記録だけ保存される', async () => {
    const uuid = 'uuid-eee'
    setMemocho([
      localItem(uuid),
      { type: 'node', id: 100, name: '既存', bookId: 'default', tags: {} },
    ])
    mappingResponse([{ external_id: uuid, osm_type: 'node', osm_id: '100', version: '1' }])

    const migrated = await resolveModule.sweepGuildResolutions()
    expect(migrated).toBe(0)
    // ローカル施設は local のまま残る
    const local = getMemochoStoreItems().find((it) => it.type === 'local')
    expect(local.id).toBe(uuid)
    // 既存の node/100 はそのまま
    expect(getMemochoStoreItems().filter((it) => it.type === 'node')).toHaveLength(1)
    // 確定した対応はリンク記録へ保存される
    const link = loadSubmissionLinks()[uuid]
    expect(link).toMatchObject({ osmType: 'node', osmId: '100', version: '1', status: 'completed' })
    // 競合で付け替えなかったものは通知記録しない（(#77 第3段階-3)）
    expect(loadMigrationNotices()).toHaveLength(0)
  })
})