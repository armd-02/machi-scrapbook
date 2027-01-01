// @vitest-environment jsdom
/**
 * (#62) useSearch — バリアフリー検索フローの統合テスト
 *
 * - バリアフリー検索（queryKind: barrier_free）は executeOverpassQuery に
 *   parseBarrierFreeResponse を渡す（既定の parseOverpassResponse では
 *   out geom のウェイが center 参照で落ちるため）
 * - バリアフリー検索では filterByKeyword を適用しない
 *   （歩道・縁石・音声案内ノードは name が無く、絞り込むと結果が消える）
 * - POI 検索は従来どおりキーワード絞り込みを適用（後方互換）
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act, cleanup } from '@testing-library/react'

const h = vi.hoisted(() => ({
  app: { state: null, dispatch: () => {} },
  actions: [],
  overpassCalls: [],
  overpassResults: [],
  overpassError: null, // 設定されていると executeOverpassQuery がそれをthrowする（通信エラー擬制）
  // (research-area-reload) true なら executeOverpassQuery がテスト制御可能なプロミス返す:
  // resolveOverpass() が呼ばれるまで保留し、signal が abort されると AbortError で reject
  // （実際の fetch のキャンセル挙動を模す）。古い検索が新しい検索に置き換えられた
  // ときの status 遷移のテスト用。
  deferOverpass: false,
  resolveOverpass: null
}))

vi.mock('../../context/AppContext', () => ({
  useApp: () => h.app
}))

vi.mock('../../utils/overpass', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    executeOverpassQuery: async (query, options = {}) => {
      h.overpassCalls.push({ query, options })
      if (h.overpassError) throw h.overpassError
      const meta = {
        elementCount: h.overpassResults.length,
        cached: false,
        fallback: false,
        endpoint: 'mock',
        elapsedMs: 1,
        fetchedAt: new Date().toISOString(),
        attempts: []
      }
      if (h.deferOverpass) {
        // (research-area-reload) abort で AbortError reject する保留プロミス（実 fetch 模倣）
        return new Promise((resolve, reject) => {
          const onAbort = () => {
            const err = new Error('The user aborted a request.')
            err.name = 'AbortError'
            reject(err)
          }
          if (options.signal?.aborted) { onAbort(); return }
          options.signal.addEventListener('abort', onAbort, { once: true })
          h.resolveOverpass = () => {
            options.signal.removeEventListener('abort', onAbort)
            resolve({ results: h.overpassResults, meta })
          }
        })
      }
      return { results: h.overpassResults, meta }
    }
  }
})

import { useSearch } from '../useSearch'
import { parseBarrierFreeResponse } from '../../utils/barrierFreeResults'
import { buildSimpleQuery } from '../../utils/overpass'
import { aroundSearchArea, searchAreaGeometry, dataRadiusM } from '../../utils/geo'
import { buildBarrierFreeQuery } from '../../utils/barrierFree'

const SMALL_BBOX = { south: 34.7, west: 135.5, north: 34.72, east: 135.52 }

/** name タグが無い要素（バリアフリー要素の大多数） */
const unnamedFootway = {
  type: 'way',
  id: 100,
  lat: 34.703,
  lon: 135.505,
  tags: { highway: 'footway', tactile_paving: 'yes' },
  name: null,
  osmId: 'way/100',
  // 検索BBOX（SMALL_BBOX: 34.7–34.72 / 135.5–135.52）の内側に置く（bboxフィルタ対策）
  bf: { kind: 'way', tactile: 'yes', lengthM: 152, kerb: null, hasSound: false, hasVibration: false, geometry: [[135.5, 34.7], [135.51, 34.71]] }
}

/** キーワードと完全一致する名称を持つ要素 */
const namedFootway = {
  type: 'way',
  id: 101,
  lat: 34.71,
  lon: 135.515,
  tags: { highway: 'footway', name: '駅前通り' },
  name: '駅前通り',
  osmId: 'way/101',
  // 検索BBOX（SMALL_BBOX: 34.7–34.72 / 135.5–135.52）の内側に置く（bboxフィルタ対策）
  bf: { kind: 'way', tactile: null, lengthM: 80, kerb: null, hasSound: false, hasVibration: false, geometry: [[135.51, 34.71], [135.52, 34.71]] }
}

function makeState(overrides = {}) {
  return {
    searchSource: 'map',
    searchMode: 'simple',
    bbox: SMALL_BBOX,
    simpleSearch: { category: '', keyword: '', cuisine: '', purpose: '' },
    municipalitySearch: { category: '', cuisine: '', purpose: '' },
    advancedSearch: { tags: [], keyword: '', useAnd: true },
    ...overrides
  }
}

async function runSearch(criteria = null) {
  const { result } = renderHook(() => useSearch())
  await act(async () => {
    await result.current.search(criteria)
  })
}

beforeEach(() => {
  h.actions.length = 0
  h.overpassCalls.length = 0
  h.overpassResults.length = 0
  h.overpassError = null
  h.deferOverpass = false
  h.resolveOverpass = null
  h.app.dispatch = (action) => { h.actions.push(action) }
  localStorage.clear()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const dispatched = (type) => h.actions.filter((a) => a.type === type)
const resultsPayload = () => dispatched('SET_RESULTS')[0]?.payload

describe('useSearch: バリアフリー検索 (#62)', () => {
  it('legacy経路: barrier_free カテゴリ → parseBarrierFreeResponse を渡し、キーワード絞り込みをしない', async () => {
    h.app.state = makeState({
      simpleSearch: { category: 'barrier_free', keyword: '駅前通り', cuisine: '', purpose: '' }
    })
    h.overpassResults = [unnamedFootway, namedFootway]

    // legacy方式: 裸のBBOXオブジェクトを渡すと最新のstateからクエリを生成する
    await runSearch({ ...SMALL_BBOX })

    // バリアフリー専用クエリ（buildBarrierFreeQuery の出力と一致）を生成している
    expect(h.overpassCalls[0].query).toBe(buildBarrierFreeQuery(SMALL_BBOX))
    // バリアフリーパーサを渡している
    expect(h.overpassCalls[0].options.parse).toBe(parseBarrierFreeResponse)
    // (#63) バリアフリー検索のみ: タイムアウト延長オプションを渡す
    expect(h.overpassCalls[0].options.perAttemptTimeout).toBe(60000)
    expect(h.overpassCalls[0].options.timeout).toBe(150000)
    // キーワード絞り込みをしないため、name の無い要素も残る
    expect(resultsPayload()).toHaveLength(2)
    const { south, west, north, east } = SMALL_BBOX
    expect(dispatched('SET_RESULTS')[0].searchArea).toEqual({
      type: 'Polygon',
      coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]],
    })
    expect(dispatched('SET_RESULT_KIND')[0].payload).toBe('barrier_free')
    expect(dispatched('SET_STATUS').at(-1).payload).toBe('success')
  })

  it('legacy経路: 自治体モード + barrier_free カテゴリ → 専用バリアフリークエリを使い、絞り込みしない', async () => {
    h.app.state = makeState({
      searchSource: 'municipality',
      municipalitySearch: { category: 'barrier_free', cuisine: '', purpose: '' }
    })
    h.overpassResults = [unnamedFootway, namedFootway]

    await runSearch({ ...SMALL_BBOX })

    expect(h.overpassCalls[0].query).toBe(buildBarrierFreeQuery(SMALL_BBOX))
    expect(h.overpassCalls[0].options.parse).toBe(parseBarrierFreeResponse)
    expect(resultsPayload()).toHaveLength(2)
    expect(dispatched('SET_RESULT_KIND')[0].payload).toBe('barrier_free')
  })

  it('legacy経路: 目的「バリアフリー」（カテゴリ未選択）でも専用バリアフリークエリを使う', async () => {
    h.app.state = makeState({
      simpleSearch: { category: '', keyword: '', cuisine: '', purpose: 'バリアフリー' }
    })
    h.overpassResults = [unnamedFootway, namedFootway]

    await runSearch({ ...SMALL_BBOX })

    expect(h.overpassCalls[0].query).toBe(buildBarrierFreeQuery(SMALL_BBOX))
    expect(h.overpassCalls[0].options.parse).toBe(parseBarrierFreeResponse)
    expect(resultsPayload()).toHaveLength(2)
    expect(dispatched('SET_RESULT_KIND')[0].payload).toBe('barrier_free')
  })

  it('criteria経路: バリアフリーの criteria（queryKind）→ 同様に絞り込みしない', async () => {
    h.app.state = makeState()
    h.overpassResults = [unnamedFootway, namedFootway]
    const criteria = {
      ok: true,
      bbox: SMALL_BBOX,
      searchSource: 'map',
      searchMode: 'simple',
      category: 'barrier_free',
      keyword: '駅前通り',
      queryKind: 'barrier_free',
      query: 'MOCK_BARRIER_FREE_QUERY'
    }

    await runSearch(criteria)

    expect(h.overpassCalls[0].query).toBe('MOCK_BARRIER_FREE_QUERY')
    expect(h.overpassCalls[0].options.parse).toBe(parseBarrierFreeResponse)
    // (#63) criteria経路でもバリアフリー検索はタイムアウト延長オプションを渡す
    expect(h.overpassCalls[0].options.perAttemptTimeout).toBe(60000)
    expect(h.overpassCalls[0].options.timeout).toBe(150000)
    expect(resultsPayload()).toHaveLength(2)
    expect(dispatched('SET_RESULT_KIND')[0].payload).toBe('barrier_free')
  })

  it('POI検索は従来どおりキーワード絞り込みを適用する（後方互換）', async () => {
    h.app.state = makeState({
      simpleSearch: { category: 'cafe', keyword: '駅前通り', cuisine: '', purpose: '' }
    })
    h.overpassResults = [unnamedFootway, namedFootway]

    await runSearch({ ...SMALL_BBOX })

    // parseオプションなし（既定の parseOverpassResponse）
    expect(h.overpassCalls[0].options.parse).toBeUndefined()
    // (#63) バリアフリー以外（POI）の検索では延長オプションを渡さない（config の既定を使う）
    expect(h.overpassCalls[0].options.perAttemptTimeout).toBeUndefined()
    expect(h.overpassCalls[0].options.timeout).toBeUndefined()
    // name の無い要素は絞り込みで除外される
    expect(resultsPayload()).toHaveLength(1)
    expect(resultsPayload()[0].osmId).toBe('way/101')
    expect(dispatched('SET_RESULT_KIND')[0].payload).toBe('poi')
  })

  it('POI検索では検索範囲外の結果が落ちる（armd-01のグリッド拡張対策）', async () => {
    h.app.state = makeState({
      simpleSearch: { category: 'cafe', keyword: '', cuisine: '', purpose: '' }
    })
    const poiIn = { type: 'node', id: 401, lat: 34.71, lon: 135.51, tags: { amenity: 'cafe', name: '範囲内' }, name: '範囲内', osmId: 'node/401' }
    const poiOut = { type: 'node', id: 402, lat: 34.9, lon: 135.7, tags: { amenity: 'cafe', name: '範囲外' }, name: '範囲外', osmId: 'node/402' }
    h.overpassResults = [poiIn, poiOut]

    await runSearch({ ...SMALL_BBOX })

    expect(resultsPayload()).toHaveLength(1)
    expect(resultsPayload()[0].osmId).toBe('node/401')
  })

  it('デフォルト並び: bbox中心から近い順で格納する（sortDir未選択）', async () => {
    h.app.state = makeState({
      simpleSearch: { category: 'cafe', keyword: '', cuisine: '', purpose: '' }
    })
    // 返却順（node順）では名前のない施設が先頭に来る並び
    h.overpassResults = [
      { type: 'node', id: 1, lat: 34.719, lon: 135.519, tags: { amenity: 'cafe' } }, // 名なし・遠い
      { type: 'node', id: 2, lat: 34.71, lon: 135.51, tags: { amenity: 'cafe', name: '近いカフェ' }, name: '近いカフェ' }, // 名あり・近い
      { type: 'node', id: 3, lat: 34.718, lon: 135.518, tags: { amenity: 'cafe', name: '遠いカフェ' }, name: '遠いカフェ' }, // 名あり・遠い
      { type: 'node', id: 4, lat: 34.708, lon: 135.508, tags: { amenity: 'cafe' } } // 名なし・近い
    ]

    await runSearch({ ...SMALL_BBOX })

    // 中心からの距離順: 2（中心）→ 4 → 3 → 1。名前の有無は無関係
    expect(resultsPayload().map((r) => r.id)).toEqual([2, 4, 3, 1])
  })

  it('キーワード未入力のバリアフリー検索 → 全結果が残る', async () => {
    h.app.state = makeState({
      simpleSearch: { category: 'barrier_free', keyword: '', cuisine: '', purpose: '' }
    })
    h.overpassResults = [unnamedFootway, namedFootway]

    await runSearch({ ...SMALL_BBOX })

    expect(resultsPayload()).toHaveLength(2)
  })
})

describe('useSearch: Overpass エンドポイントの決定', () => {
  it('検索は常に "custom"（標準）が第一候補として渡される', async () => {
    h.app.state = makeState()
    h.overpassResults = []

    await runSearch({ ok: true, bbox: SMALL_BBOX, searchSource: 'map', searchMode: 'simple', keyword: '', queryKind: 'poi', query: 'MOCK_QUERY' })

    expect(h.overpassCalls).toHaveLength(1)
    expect(h.overpassCalls[0].options.endpoint).toBe('custom')
  })

  it('localStorage に旧設定キー（machi-overpass-endpoint）が残っていても影響しない', async () => {
    localStorage.setItem('machi-overpass-endpoint', 'public')
    h.app.state = makeState()
    h.overpassResults = []

    await runSearch({ ok: true, bbox: SMALL_BBOX, searchSource: 'map', searchMode: 'simple', keyword: '', queryKind: 'poi', query: 'MOCK_QUERY' })

    expect(h.overpassCalls).toHaveLength(1)
    expect(h.overpassCalls[0].options.endpoint).toBe('custom')
  })
})

describe('useSearch: 検証エラーは接続エラー（network）として扱わない', () => {
  it('BBOX未設定: errorTypeはvalidation（networkではない）でクエリは送出されない', async () => {
    h.app.state = makeState({ bbox: null })
    await runSearch({ ok: true, bbox: null, searchSource: 'map', searchMode: 'simple', keyword: '', query: 'MOCK_QUERY' })

    // クエリは送出されない
    expect(h.overpassCalls).toHaveLength(0)

    const err = dispatched('SET_ERROR')[0]
    expect(err.payload).toBe('検索範囲が設定されていません。')
    expect(err.errorType).toBe('validation')
    expect(err.errorType).not.toBe('network')
    // 案内文は「検索する」ボタンの押下を前提にしない（一般向けトップでも通用する）
    expect(err.errorSuggestion).toBe('地図を移動・拡大して検索したい範囲を表示してください。')
    expect(err.errorSuggestion).not.toContain('検索する」を押して')
    expect(dispatched('SET_STATUS').at(-1).payload).toBe('error')
  })

  it('縮退・逆順BBOX: 同様にvalidationの検証エラーになる', async () => {
    // south > north の逆順BBOX（isValidBbox で無効扱い）
    const reversed = { south: 34.72, west: 135.5, north: 34.7, east: 135.52 }
    h.app.state = makeState()
    await runSearch({ ok: true, bbox: reversed, searchSource: 'map', searchMode: 'simple', keyword: '', query: 'MOCK_QUERY' })

    expect(h.overpassCalls).toHaveLength(0)
    const err = dispatched('SET_ERROR')[0]
    expect(err.payload).toBe('検索範囲が設定されていません。')
    expect(err.errorType).toBe('validation')
    expect(err.errorType).not.toBe('network')
  })

  it('範囲が広すぎる（40000km²超）: 同様にvalidationの検証エラーになる', async () => {
    const HUGE = { south: -30, west: 100, north: 50, east: 200 }
    h.app.state = makeState()
    await runSearch({ ok: true, bbox: HUGE, searchSource: 'map', searchMode: 'simple', keyword: '', query: 'MOCK_QUERY' })

    expect(h.overpassCalls).toHaveLength(0)
    const err = dispatched('SET_ERROR')[0]
    // checkBboxSize は面積>2500km²の時点で「広すぎます」メッセージを返す（>40000km²の
    // 「大きすぎます」分岐は到達しない既存挙動）。useSearch はそのmessageをそのまま使う
    expect(err.payload).toMatch(/検索範囲が広すぎます/)
    expect(err.errorType).toBe('validation')
    expect(err.errorType).not.toBe('network')
    expect(err.errorSuggestion).toBe('地図をズームインして範囲を狭めてください。')
  })

  it('本物の通信エラー（fetch失敗）: errorTypeは従来どおりnetworkのまま', async () => {
    const { OverpassError } = await import('../../utils/overpass')
    h.app.state = makeState()
    h.overpassError = new OverpassError('Overpass APIに接続できませんでした', 'network', '時間をおいて再試行してください。')

    await runSearch({ ok: true, bbox: SMALL_BBOX, searchSource: 'map', searchMode: 'simple', keyword: '', queryKind: 'poi', query: 'MOCK_QUERY' })

    // 検索開始時に SET_ERROR(payload: null) で旧エラーをクリアするため、
    // 実際のエラーは最後の SET_ERROR dispatch
    const err = dispatched('SET_ERROR').at(-1)
    expect(err.payload).toBe('Overpass APIに接続できませんでした')
    expect(err.errorType).toBe('network')
    expect(err.errorSuggestion).toBe('時間をおいて再試行してください。')
    expect(dispatched('SET_STATUS').at(-1).payload).toBe('error')
  })
})

// ---------- around 検索（自治体以外の場所指定）と 2段階検索 ----------
describe('useSearch: around 検索と 1.0km→2.0km の2段階検索', () => {
  const AROUND_CENTER = { lat: 34.71, lon: 135.51 }
  const AROUND_BBOX = aroundSearchArea(AROUND_CENTER)

  /** 中心から約0.7km（半径1.0km円の内側） */
  const nearCafe = {
    type: 'node', id: 9001, lat: 34.715, lon: 135.515,
    tags: { amenity: 'cafe', name: 'テストカフェ' }, osmId: 'node/9001'
  }
  /** 中心から約1.5km（半径1.0km円の外側・半径2.0km円の内側） */
  const farCafe = {
    type: 'node', id: 9002, lat: 34.719, lon: 135.525,
    tags: { amenity: 'cafe', name: '遠いカフェ' }, osmId: 'node/9002'
  }

  function aroundCriteria(overrides = {}) {
    return {
      ok: true, bbox: AROUND_BBOX, searchSource: 'geocode', searchMode: 'simple',
      keyword: '', queryKind: 'poi',
      query: buildSimpleQuery(AROUND_BBOX, 'cafe', '').query,
      rebuildQuery: (area) => buildSimpleQuery(area, 'cafe', '').query,
      ...overrides
    }
  }

  it('around クエリは around:1000,lat,lon 形式で生成され、bbox 形式の範囲指定は使わない', async () => {
    h.app.state = makeState()
    h.overpassResults = [nearCafe, farCafe]

    await runSearch(aroundCriteria())

    expect(h.overpassCalls[0].query).toContain('around:1000,34.710000,135.510000')
    expect(h.overpassCalls[0].query).not.toContain('34.700000')
  })

  it('2kmで10件以下なら5kmまで再検索する', async () => {
    h.app.state = makeState()
    // 両queryで同じリストが返る（モック）: 1回目=1.0km円フィルタで1件、2回目=2.0km円で2件
    h.overpassResults = [nearCafe, farCafe]

    await runSearch(aroundCriteria({ searchArea: searchAreaGeometry(AROUND_BBOX) }))

    // 2段階検索: 2回目のqueryは around:2000
    expect(h.overpassCalls).toHaveLength(3)
    expect(h.overpassCalls[1].query).toContain('around:2000,34.710000,135.510000')
    expect(h.overpassCalls[2].query).toContain('around:5000,34.710000,135.510000')
    // 最終結果は3回目（半径2.0km）のクリップ結果
    expect(resultsPayload()).toHaveLength(2)
    // 地図の検索エリアは円（64点+閉じ）。クエリ半径は2.0kmだが、円は
    // データ取得半径（中心から結果点までの最大距離）に合わせる
    const area = dispatched('SET_RESULTS')[0].searchArea
    expect(area.type).toBe('Polygon')
    expect(area.coordinates[0]).toHaveLength(65)
    // 確定範囲が広げた半径（2.0km）に更新される（クエリは変えない）
    const bboxPays = dispatched('SET_BBOX')
    expect(bboxPays).toHaveLength(2)
    expect(bboxPays[1].payload.around.radiusM).toBe(5000)
    const drawRadius = dataRadiusM(AROUND_CENTER, resultsPayload(), 5000)
    // farCafe（中心から約1.7km）までデータがある → 2.0km円より小さいが全域ではない
    expect(drawRadius).toBeLessThan(2000)
    expect(drawRadius).toBeGreaterThan(1000)
    expect(area).toEqual(searchAreaGeometry(bboxPays[1].payload, { ...AROUND_CENTER, radius: drawRadius }))
    expect(dispatched('SET_STATUS').at(-1).payload).toBe('success')
  })

  it('結果が1000件を超えたら広げず、1.0kmの検索1回のみ', async () => {
    h.app.state = makeState()
    // 半径1.0km円内（中心）に1001件の要素
    h.overpassResults = Array.from({ length: 1001 }, (_, i) => ({
      type: 'node', id: 20000 + i, lat: AROUND_CENTER.lat, lon: AROUND_CENTER.lon,
      tags: { amenity: 'cafe', name: `店${i}` }, osmId: `node/${20000 + i}`
    }))

    await runSearch(aroundCriteria())

    expect(h.overpassCalls).toHaveLength(1)
    expect(h.overpassCalls[0].query).toContain('around:1000')
    expect(resultsPayload()).toHaveLength(1001)
    expect(dispatched('SET_BBOX')).toHaveLength(1)
  })

  it('追加検索（2.0km）が失敗しても 1.0km の結果を保持し、成功扱い', async () => {
    h.app.state = makeState()
    h.overpassResults = [nearCafe, farCafe]

    await runSearch(aroundCriteria({ rebuildQuery: () => { throw new Error('mock expand failure') } }))

    // 2回目のOverpass問い合わせは発生しない（rebuildQuery が失敗）
    expect(h.overpassCalls).toHaveLength(1)
    // 1回目（半径1.0km円フィルタ）の結果がそのまま
    expect(resultsPayload()).toHaveLength(1)
    expect(resultsPayload()[0].osmId).toBe('node/9001')
    // 確定範囲は更新されない（SET_BBOX は検索開始時の1回のみ）
    expect(dispatched('SET_BBOX')).toHaveLength(1)
    expect(dispatched('SET_STATUS').at(-1).payload).toBe('success')
  })

  it('bbox のみ（自治体・地図範囲指定）は around 形式にならず、従来どおり1回の検索', async () => {
    h.app.state = makeState()
    h.overpassResults = [
      { type: 'node', id: 9100, lat: 34.705, lon: 135.505, tags: { amenity: 'cafe', name: 'カフェ' }, osmId: 'node/9100' }
    ]

    await runSearch({
      ok: true, bbox: SMALL_BBOX, searchSource: 'municipality', searchMode: 'simple',
      keyword: '', queryKind: 'poi', query: 'MOCK_BBOX_QUERY',
      rebuildQuery: () => 'SHOULD_NOT_BE_CALLED'
    })

    // クエリはそのまま、範囲指定はbbox形式のまま（再検索なし）
    expect(h.overpassCalls).toHaveLength(1)
    expect(h.overpassCalls[0].query).toBe('MOCK_BBOX_QUERY')
    expect(resultsPayload()).toHaveLength(1)
    // bbox は更新されない（SET_BBOX は検索開始時の1回のみ）
    expect(dispatched('SET_BBOX')).toHaveLength(1)
    // 地図の検索エリアは矩形（5点）
    expect(dispatched('SET_RESULTS')[0].searchArea.coordinates[0]).toHaveLength(5)
  })

  it('結果が中心付近にしか無いとき、円はデータ取得半径まで縮む（クエリ・確定範囲は従来どおり）', async () => {
    h.app.state = makeState()
    // 中心の北約300mの1店舗だけ（データが中心付近にしか及ばない）
    h.overpassResults = [{
      type: 'node', id: 9200, lat: 34.7127, lon: 135.51,
      tags: { amenity: 'cafe', name: '近いカフェ' }, osmId: 'node/9200'
    }]

    await runSearch(aroundCriteria())

    // クエリ（検索範囲そのもの）は従来どおり: 1.0km→2.0kmの2段階で広げる
    expect(h.overpassCalls[0].query).toContain('around:1000,34.710000,135.510000')
    expect(h.overpassCalls[1].query).toContain('around:2000,34.710000,135.510000')
    // 確定範囲も従来どおりクエリの半径（2.0km）
    const bboxPays = dispatched('SET_BBOX')
    expect(bboxPays[1].payload.around.radiusM).toBe(5000)
    // 描画される円だけデータ取得半径（中心から最大距離・約300m）に縮む
    const drawRadius = dataRadiusM(AROUND_CENTER, resultsPayload(), 5000)
    expect(drawRadius).toBeGreaterThan(250)
    expect(drawRadius).toBeLessThan(350)
    const area = dispatched('SET_RESULTS')[0].searchArea
    expect(area).toEqual(searchAreaGeometry(bboxPays[1].payload, { ...AROUND_CENTER, radius: drawRadius }))
  })

  it('バリアフリー検索も同じ: 円はデータ取得半径まで縮む（クエリは従来どおり）', async () => {
    h.app.state = makeState()
    // 中心の北約300mの点1つ
    h.overpassResults = [
      { type: 'node', id: 9300, lat: 34.7127, lon: 135.51, tags: { highway: 'crossing' }, osmId: 'node/9300' }
    ]

    await runSearch(aroundCriteria({
      queryKind: 'barrier_free',
      query: 'MOCK_BF_QUERY',
      rebuildQuery: (area) => `MOCK_BF_QUERY:${area.around.radiusM}`
    }))

    // クエリは従来どおり（検索範囲は変えない）
    expect(h.overpassCalls[0].query).toBe('MOCK_BF_QUERY')
    expect(h.overpassCalls[1].query).toBe('MOCK_BF_QUERY:2000')
    const bboxPays = dispatched('SET_BBOX')
    expect(bboxPays[1].payload.around.radiusM).toBe(5000)
    // 描画される円はデータ半径（約300m）
    const drawRadius = dataRadiusM(AROUND_CENTER, resultsPayload(), 5000)
    expect(drawRadius).toBeGreaterThan(250)
    expect(drawRadius).toBeLessThan(350)
    const area = dispatched('SET_RESULTS')[0].searchArea
    expect(area).toEqual(searchAreaGeometry(bboxPays[1].payload, { ...AROUND_CENTER, radius: drawRadius }))
  })
})

describe('useSearch: 新しい検索に置き換えられたときの status 遷移 (research-area-reload)', () => {
  // 実機バグ（2026-12-20 報告・モバイル）: 「このエリアで再検索」中にもとの画面が
  // 再読み込みされたように見えた。併発不具合の1つ目: search() が前の検索を abort する
  // とその catch が SET_STATUS('idle') をディスパッチし、開始したばかりの新しい検索の
  // loading を一瞬上書きしていた（結果マップパネルのアンマウント、タブの検索画面への
  // 差し戻しの原因）。2つ目は MobileListTab のパネル条件（researchAreaReload.test.jsx で検証）。
  it('search#2 に abort された search#1 は SET_STATUS idle をディスパッチしない', async () => {
    h.app.state = makeState()
    h.deferOverpass = true
    const { result } = renderHook(() => useSearch())

    // 1回目の検索: search#2 がるまで保留（loading 所有中）
    let p1
    await act(async () => { p1 = result.current.search({ ...SMALL_BBOX }) })
    expect(h.overpassCalls).toHaveLength(1)

    // 2回目の検索: search冒頭で1回目（controller1）を abort して交代する
    let p2
    await act(async () => { p2 = result.current.search({ ...SMALL_BBOX }) })
    expect(h.overpassCalls).toHaveLength(2)

    // search#1 の AbortError reject と catch が伝播するのを待つ
    await act(async () => { await Promise.resolve() })

    // search#1 のキャンセルは status に触れてはいけない:
    // loading の所有権は新しい search#2 側にある（修正前はここで idle が混入した）
    expect(dispatched('SET_STATUS').map((a) => a.payload)).toEqual(['loading', 'loading'])

    // search#2 が正常完了する
    await act(async () => { h.resolveOverpass() })
    await act(async () => { await p1; await p2 })

    expect(dispatched('SET_STATUS').map((a) => a.payload)).toEqual(['loading', 'loading', 'success'])
    // 置き換えられた search#1 は結果を書かない（search#2 ぶんだけ）
    expect(dispatched('SET_RESULTS')).toHaveLength(1)
  })

  it('cancel() は従来どおり status を idle に戻す', async () => {
    h.app.state = makeState()
    h.deferOverpass = true
    const { result } = renderHook(() => useSearch())

    act(() => { result.current.search({ ...SMALL_BBOX }) })
    act(() => { result.current.cancel() })
    await act(async () => { await Promise.resolve() })

    // idle は cancel() 自身のディスパッチ1回ぶん（catch 側はディスパッチしない）
    expect(dispatched('SET_STATUS').map((a) => a.payload)).toEqual(['loading', 'idle'])
  })
})

describe('自治体境界を取得できない場合', () => {
  it('矩形で検索を続け、結果に境界未取得を記録する', async () => {
    h.app.state = makeState()
    h.overpassResults = [{ type: 'node', id: 1, lat: 34.71, lon: 135.51, tags: { name: '施設' }, name: '施設' }]
    await runSearch({ bbox: { ...SMALL_BBOX, municipalityCode: '' }, query: 'test', searchSource: 'map' })
    expect(h.overpassCalls).toHaveLength(1)
    expect(h.actions.find(a => a.type === 'SET_RESULTS').payload).toHaveLength(1)
    expect(h.actions.find(a => a.type === 'SET_FETCH_META').payload.boundaryUnavailable).toBe(true)
    expect(h.actions.some(a => a.type === 'SET_STATUS' && a.payload === 'success')).toBe(true)
  })
})

describe('自治体境界を使う検索', () => {
  it('範囲外の施設を除き、境界を結果地図の検索範囲に渡す', async () => {
    const geometry = { type: 'Polygon', coordinates: [[[135.5,34.7],[135.51,34.7],[135.51,34.72],[135.5,34.72],[135.5,34.7]]] }
    const boundary = { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { code: '27301' }, geometry }] }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => boundary }))
    try {
      h.app.state = makeState()
      h.overpassResults = [
        { type: 'node', id: 1, lat: 34.71, lon: 135.505, name: '町内', tags: {} },
        { type: 'node', id: 2, lat: 34.71, lon: 135.515, name: '町外', tags: {} },
      ]
      await runSearch({ bbox: { ...SMALL_BBOX, municipalityCode: '27301' }, query: 'test', searchSource: 'map' })
      const result = h.actions.find(a => a.type === 'SET_RESULTS')
      expect(result.payload.map(item => item.id)).toEqual([1])
      expect(result.searchArea).toEqual({ type: 'MultiPolygon', coordinates: [geometry.coordinates] })
    } finally { vi.unstubAllGlobals() }
  })
})

describe('離れた区域を持つ自治体の検索', () => {
  it('区域ごとに検索し、重複を除いてポリゴン外を表示しない', async () => {
    const polygons = [
      [[[135, 20], [135.2, 20], [135.2, 20.2], [135, 20.2], [135, 20]]],
      [[[154, 27], [154.2, 27], [154.2, 27.2], [154, 27.2], [154, 27]]],
    ]
    const boundary = { features: [{ properties: { code: '13421' }, geometry: { type: 'MultiPolygon', coordinates: polygons } }] }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => boundary }))
    try {
      h.app.state = makeState()
      h.overpassResults = [
        { type: 'node', id: 1, lat: 20.1, lon: 135.1, name: '島1', tags: {} },
        { type: 'node', id: 2, lat: 27.1, lon: 154.1, name: '島2', tags: {} },
        { type: 'node', id: 3, lat: 24, lon: 145, name: '範囲外', tags: {} },
      ]
      await runSearch({ bbox: { south: 20, west: 135, north: 27.2, east: 154.2, municipalityCode: '13421' }, query: 'large', searchSource: 'map', rebuildQuery: area => `area:${area.west}` })
      expect(h.overpassCalls.map(call => call.query)).toEqual(['area:135', 'area:154'])
      expect(h.actions.find(a => a.type === 'SET_RESULTS').payload.map(item => item.id).sort()).toEqual([1, 2])
    } finally { vi.unstubAllGlobals() }
  })
})

describe('結果が少ない範囲検索', () => {
  it('0件なら1km、2km、5kmを検索し、5kmの条件を保持する', async () => {
    h.app.state = makeState()
    h.overpassResults = []
    const bbox = aroundSearchArea({ lat: 34.71, lon: 135.51 })
    const rebuildQuery = area => `cafe:${area.around.radiusM}`
    await runSearch({ bbox, query: rebuildQuery(bbox), rebuildQuery, keyword: '', searchSource: 'map' })
    expect(h.overpassCalls.map(call => call.query)).toEqual(['cafe:1000', 'cafe:2000', 'cafe:5000'])
    const action = dispatched('SET_RESULTS')[0]
    expect(action.payload).toEqual([])
    expect(action.searchCriteria.bbox.around.radiusM).toBe(5000)
    expect(action.searchCriteria.rebuildQuery({ around: { radiusM: 10000 } })).toBe('cafe:10000')
    expect(dispatched('SET_FETCH_META')[0].payload.searchRadiusM).toBe(5000)
  })
  it('指定された10kmの再検索はその半径で1回だけ行う', async () => {
    h.app.state = makeState()
    const bbox = aroundSearchArea({ lat: 34.71, lon: 135.51 }, { radiusM: 10000 })
    const rebuildQuery = area => `cafe:${area.around.radiusM}`
    await runSearch({ bbox, query: rebuildQuery(bbox), rebuildQuery, keyword: '', searchSource: 'map' })
    expect(h.overpassCalls.map(call => call.query)).toEqual(['cafe:10000'])
    expect(dispatched('SET_FETCH_META')[0].payload.searchRadiusM).toBe(10000)
  })
})
