// @vitest-environment jsdom
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { submitLocalFacility, sweepUnsentLocalFacilities } from '../guildIntake'
import { MEMOCHO_STORAGE_KEY } from '../memocho'
import { loadSubmissionLinks } from '../guildSubmissionStore'
import { clearCache } from '../overpass'

const KEY = 'machi-guild-submissions-v1'

function makeLocalItem(overrides = {}) {
  return {
    type: 'local',
    id: 'uuid-1234',
    name: 'テスト喫茶店',
    lat: 34.8,
    lon: 135.5,
    tags: { name: 'テスト喫茶店', amenity: 'cafe' },
    memo: '',
    rating: 0,
    bookId: 'default',
    addedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }
}

let fetchMock

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  clearCache() // (#77 第3段階-2) 送信前チェックの Overpass キャッシュをテスト間で隔離
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

function respond(data, status = 201, headers = {}) {
  fetchMock.mockResolvedValueOnce({ ok: status >= 200 && status < 300, status, headers: new Headers(headers), json: async () => data })
}

function setMemocho(items) {
  localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify(items))
}

// (#77 第3段階-2) 送信前チェック（Overpass）の応答を先入れする。
// デフォルトは空結果（周辺に一致なし → 従来どおり送信する）
function respondOverpass(elements = []) {
  respond({ elements }, 200)
}

// (#77 第3段階-2) 送信前チェックの全フォールバック試行を失敗させる
function failOverpassAll() {
  // チェーンは ['custom', 'public', 'private_coffee'] → 'custom' は 'public' と
  // 同一 URL のため計 3 回試行される
  for (let i = 0; i < 3; i += 1) {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
  }
}

describe('submitLocalFacility', () => {
  it('送信成功時は submission_id を返し、記録に記録する', async () => {
    respond({ submission_id: 42 })
    const result = await submitLocalFacility(makeLocalItem())
    expect(result).toEqual({ submission_id: 42 })
    const link = loadSubmissionLinks()['uuid-1234']
    expect(link.submissionId).toBe(42)
    expect(typeof link.updatedAt).toBe('string')
  })

  it('失敗時は null を返し、記録しない', async () => {
    respond({ error: 'bad' }, 400)
    expect(await submitLocalFacility(makeLocalItem())).toBeNull()
    expect(loadSubmissionLinks()).toEqual({})
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    expect(await submitLocalFacility(makeLocalItem())).toBeNull()
    expect(loadSubmissionLinks()).toEqual({})
  })

  it('ローカル施設でない施設は送信しない（fetch は呼ばれない）', async () => {
    expect(await submitLocalFacility({ type: 'node', id: 100, name: 'x', lat: 1, lon: 1, tags: { name: 'x' } })).toBeNull()
    expect(await submitLocalFacility(null)).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('sweepUnsentLocalFacilities（Issue #77 第2段階: 起動時スイープ）', () => {
  it('送信記録のないローカル施設だけを送信する（件数を返す）', async () => {
    setMemocho([
      makeLocalItem(),
      makeLocalItem({ id: 'uuid-5678', name: '別の店', lat: 34.81, lon: 135.51 }),
      { type: 'node', id: 100, name: 'OSM施設', lat: 34.8, lon: 135.5, tags: { name: 'OSM施設' }, bookId: 'default' },
    ])
    respondOverpass([]) // 1件目の送信前チェック: 一致なし
    respond({ submission_id: 1 })
    respondOverpass([]) // 2件目の送信前チェック: 一致なし
    respond({ submission_id: 2 })
    const sent = await sweepUnsentLocalFacilities()
    expect(sent).toBe(2)
    expect(fetchMock).toHaveBeenCalledTimes(4)
    expect(loadSubmissionLinks()['uuid-1234'].submissionId).toBe(1)
    expect(loadSubmissionLinks()['uuid-5678'].submissionId).toBe(2)
  })

  it('送信記録がある施設は再送信しない', async () => {
    setMemocho([makeLocalItem()])
    // 送信記録を事前に保存する
    localStorage.setItem(KEY, JSON.stringify({ 'uuid-1234': { submissionId: 7, updatedAt: '2026-01-01T00:00:00.000Z' } }))
    const sent = await sweepUnsentLocalFacilities()
    expect(sent).toBe(0)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('失敗した施設は記録されず、件数に含まれない', async () => {
    setMemocho([
      makeLocalItem(),
      makeLocalItem({ id: 'uuid-5678', lat: 34.81, lon: 135.51 }),
    ])
    respondOverpass([])
    respond({ error: 'bad' }, 400) // 1件目: 失敗
    respondOverpass([])
    respond({ submission_id: 2 }) // 2件目: 成功
    const sent = await sweepUnsentLocalFacilities()
    expect(sent).toBe(1)
    expect(loadSubmissionLinks()['uuid-1234']).toBeUndefined()
    expect(loadSubmissionLinks()['uuid-5678'].submissionId).toBe(2)
  })

  it('施設名が空の施設は送信しない', async () => {
    setMemocho([makeLocalItem({ name: '' })])
    const sent = await sweepUnsentLocalFacilities()
    expect(sent).toBe(0)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('ローカル施設がない場合は何もしない', async () => {
    setMemocho([
      { type: 'node', id: 100, name: 'OSM施設', lat: 34.8, lon: 135.5, tags: { name: 'OSM施設' }, bookId: 'default' },
    ])
    const sent = await sweepUnsentLocalFacilities()
    expect(sent).toBe(0)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('メモ帳が空の場合は何もしない', async () => {
    const sent = await sweepUnsentLocalFacilities()
    expect(sent).toBe(0)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  // (#77 第3段階-2) 送信前チェック: 先に OSM へ登録された施設の受け皿
  it('周辺に一致する施設がある場合は送信しない（記録も作らない）', async () => {
    setMemocho([makeLocalItem({ name: 'うおまん', tags: { name: 'うおまん' } })])
    // 実例にならった部分一致（うおまん ⊂ 旬魚旬彩うおまん）で拾えること
    respondOverpass([
      { type: 'node', id: 14465287286, lat: 34.8, lon: 135.5, tags: { name: '旬魚旬彩うおまん' } },
    ])
    const sent = await sweepUnsentLocalFacilities()
    expect(sent).toBe(0)
    expect(loadSubmissionLinks()).toEqual({})
    expect(fetchMock).toHaveBeenCalledTimes(1) // 送信前チェックのみ（guild への送信なし）
  })

  it('Overpass の確認が失敗した場合は従来どおり送信する', async () => {
    setMemocho([makeLocalItem()])
    failOverpassAll() // 全フォールバック試行を失敗させる
    respond({ submission_id: 3 })
    const sent = await sweepUnsentLocalFacilities()
    expect(sent).toBe(1)
    expect(loadSubmissionLinks()['uuid-1234'].submissionId).toBe(3)
  })

  it('送信記録がある施設は送信前チェックもしない', async () => {
    setMemocho([makeLocalItem()])
    localStorage.setItem(KEY, JSON.stringify({ 'uuid-1234': { submissionId: 7, updatedAt: '2026-01-01T00:00:00.000Z' } }))
    const sent = await sweepUnsentLocalFacilities()
    expect(sent).toBe(0)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
