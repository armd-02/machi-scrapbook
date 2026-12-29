/**
 * stationCandidates.js のユニットテスト
 *
 * - loadStationFile: stations.json の読み込み（BASE_URL 付き）・モジュール
 *   キャッシュ（二重取得防止・失敗時もキャッシュされる）・失敗・形式不正時の
 *   Error reject（呼び出し側が通信エラーとして表示）
 * - stationFileToCandidates: [名前, 緯度, 経度, 種別, 事業者] → 候補変換
 *   （種別ラベル・operator フィールド・不正行の除外）
 * - matchStationCandidates: 部分一致・「駅」なし入力で駅名に一致・
 *   路面電車・ケーブルカーの部分一致・1文字入力は完全一致のみ
 * - combineSuggestCandidates: 駅候補＋周辺候補の結合（位置があれば距離順・
 *   なければ駅→周辺の順・上限8件）
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

// 駅ファイルのフィクスチャ行（[名前, 緯度, 経度, 種別]。種別: 0=駅・
// 1=路面電車・2=ケーブルカー）
const FIXTURE_ROWS = [
  ['大阪駅', 34.70001, 135.49501, 0],
  ['摂津富田駅', 34.718, 135.52, 0],
  ['東京駅', 35.688, 139.766, 0],
  ['西長田ゆりの里', 34.702, 135.49, 1],
  ['美智駅', 34.29, 135.29, 2],
]

/** 指定の行を返す fetch モックをインストールする */
function mockFetchOk(rows) {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => rows,
  })
}

describe('loadStationFile', () => {
  beforeEach(async () => {
    vi.resetModules()
    vi.restoreAllMocks()
  })

  it('stations.json を読み込み、行の配列を返す（BASE_URL 付きURL）', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => FIXTURE_ROWS,
    })
    const { loadStationFile } = await import('../stationCandidates')
    const rows = await loadStationFile()
    expect(rows).toEqual(FIXTURE_ROWS)
    // import.meta.env.BASE_URL 付きで data/stations.json を叩く
    expect(fetchMock.mock.calls[0][0]).toBe(`${import.meta.env.BASE_URL}data/stations.json`)
  })

  it('モジュールキャッシュで再呼び出し時に再取得しない', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => FIXTURE_ROWS,
    })
    const { loadStationFile } = await import('../stationCandidates')
    await loadStationFile()
    await loadStationFile()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('読み込み失敗（404）時は Error で reject する（呼び出し側が通信エラーとして表示）', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: false,
      status: 404,
      json: async () => ({}),
    })
    const { loadStationFile } = await import('../stationCandidates')
    await expect(loadStationFile()).rejects.toThrow('stations.json の取得に失敗しました')
  })

  it('fetch 自体が例外を送出しても Error で reject する', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('network down'))
    const { loadStationFile } = await import('../stationCandidates')
    await expect(loadStationFile()).rejects.toThrow()
  })

  it('形式不正（配列でない）応答は Error で reject する', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ stations: FIXTURE_ROWS }),
    })
    const { loadStationFile } = await import('../stationCandidates')
    await expect(loadStationFile()).rejects.toThrow('stations.json の形式が不正です')
  })

  it('失敗時もキャッシュされるため再呼び出しで再 fetch しない（再試行はページ再読み込みのみ）', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('network down'))
    const { loadStationFile } = await import('../stationCandidates')
    await expect(loadStationFile()).rejects.toThrow()
    await expect(loadStationFile()).rejects.toThrow()
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })
})

describe('stationFileToCandidates', () => {
  it('行を候補に変換する（種別コード→ラベル・displayName 付与）', async () => {
    const { stationFileToCandidates } = await import('../stationCandidates')
    const cands = stationFileToCandidates(FIXTURE_ROWS)
    expect(cands).toHaveLength(5)
    expect(cands[0]).toEqual({
      name: '大阪駅',
      lat: 34.70001,
      lon: 135.49501,
      kind: '駅',
      operator: '',
      displayName: '大阪駅',
      prefecture: '',
      city: '',
    })
    expect(cands[3].kind).toBe('路面電車')
    expect(cands[4].kind).toBe('ケーブルカー')
  })

  it('形式不正な行は除外する', async () => {
    const { stationFileToCandidates } = await import('../stationCandidates')
    const rows = [
      ['大阪駅', 34.7, 135.5, 0],
      ['ア', 34.7, 135.5, 0], // 名前が1文字（実データに呉・津などがあるため採用）
      [null, 34.7, 135.5, 0], // 名前が文字列でない
      ['駅X', '34.7', 135.5, 0], // 緯度が数値でない
      ['駅Y', 34.7, 135.5, 9], // 未知の種別
      ['駅Z', 34.7, 135.5], // 要素不足
    ]
    const cands = stationFileToCandidates(rows)
    expect(cands.map((c) => c.name)).toEqual(['大阪駅', 'ア'])
  })

  it('5要素目の事業者名を operator フィールドに持つ（4要素行は空文字）', async () => {
    const { stationFileToCandidates } = await import('../stationCandidates')
    const cands = stationFileToCandidates([
      ['大阪梅田', 34.7024, 135.4981, 0, '阪急電鉄'],
      ['大阪梅田', 34.7003, 135.4955, 0, '阪神電気鉄道'],
      ['大阪駅', 34.7025, 135.4959, 0], // operator 省略の旧4要素形式
      ['御堂筋線', 34.7, 135.5, 0, 42], // 事業者が文字列でない場合も空文字
    ])
    expect(cands.map((c) => c.operator)).toEqual(['阪急電鉄', '阪神電気鉄道', '', ''])
    expect(cands.map((c) => c.name)).toEqual(['大阪梅田', '大阪梅田', '大阪駅', '御堂筋線'])
  })

  it('null・空配列は空配列を返す', async () => {
    const { stationFileToCandidates } = await import('../stationCandidates')
    expect(stationFileToCandidates(null)).toEqual([])
    expect(stationFileToCandidates([])).toEqual([])
  })
})

describe('matchStationCandidates', () => {
  async function candidates() {
    const { stationFileToCandidates } = await import('../stationCandidates')
    return stationFileToCandidates(FIXTURE_ROWS)
  }

  it('遠方の駅が名前の一部で候補に出る（「東京」で東京駅）', async () => {
    const { matchStationCandidates } = await import('../stationCandidates')
    const matched = matchStationCandidates(await candidates(), '東京')
    expect(matched.map((c) => c.name)).toEqual(['東京駅'])
  })

  it('「駅」を付けなくても駅名に一致する（「大阪」で大阪駅）', async () => {
    const { matchStationCandidates } = await import('../stationCandidates')
    const matched = matchStationCandidates(await candidates(), '大阪')
    expect(matched.map((c) => c.name)).toEqual(['大阪駅'])
  })

  it('駅名の「駅」を外した入力でも駅に当たる（「摂津富田」で摂津富田駅）', async () => {
    const { matchStationCandidates } = await import('../stationCandidates')
    const matched = matchStationCandidates(await candidates(), '摂津富田')
    expect(matched.map((c) => c.name)).toEqual(['摂津富田駅'])
  })

  it('路面電車の停留所（名前に「駅」が付かない）が部分一致で出る', async () => {
    const { matchStationCandidates } = await import('../stationCandidates')
    const matched = matchStationCandidates(await candidates(), 'ゆりの里')
    expect(matched.map((c) => c.name)).toEqual(['西長田ゆりの里'])
    expect(matched[0].kind).toBe('路面電車')
  })

  it('ケーブルカーの駅が部分一致で出る', async () => {
    const { matchStationCandidates } = await import('../stationCandidates')
    const matched = matchStationCandidates(await candidates(), '美智')
    expect(matched.map((c) => c.name)).toEqual(['美智駅'])
    expect(matched[0].kind).toBe('ケーブルカー')
  })

  it('入力が候補名を含む逆方向は一致させない（「島本町」で「本町」が出ない）', async () => {
    const { stationFileToCandidates, matchStationCandidates } = await import('../stationCandidates')
    const cands = stationFileToCandidates([
      ['本町', 34.68, 135.5, 0],
      ['島本', 34.88, 135.66, 0],
    ])
    // 「島本町」には「島本」駅も「本町」駅も出ない（候補名が入力を含む
    // 方向のみ一致させる。2026-12-07）
    expect(matchStationCandidates(cands, '島本町')).toEqual([])
    // 逆に「本町」で検索すれば「本町」は当然出る
    expect(matchStationCandidates(cands, '本町').map((c) => c.name)).toEqual(['本町'])
  })

  it('1文字の駅名（実データに呉・津などがある）は候補に出ない', async () => {
    const { stationFileToCandidates, matchStationCandidates } = await import('../stationCandidates')
    const cands = stationFileToCandidates([['呉', 34.37, 132.45, 0]])
    expect(cands.map((c) => c.name)).toEqual(['呉'])
    // 1文字の名前は2文字以上の入力を含むことができないため、逆方向の
    // 包含を廃止した以上サジェストには出ない（地名検索では到達できる）
    expect(matchStationCandidates(cands, '呉市')).toEqual([])
  })

  it('空入力は空配列を返す', async () => {
    const { matchStationCandidates } = await import('../stationCandidates')
    expect(matchStationCandidates(await candidates(), '')).toEqual([])
  })

  // (one-char-suggest) 1文字入力は完全一致のみ（駅は「駅」を除いた名前との
  // 完全一致を含む）。1文字の部分一致を全部出すと候補が多すぎるため
  it('1文字の入力は完全一致のみ当たる（「呉」→ 呉・呉駅。呉町は出ない）', async () => {
    const { stationFileToCandidates, matchStationCandidates } = await import('../stationCandidates')
    const cands = stationFileToCandidates([
      ['呉駅', 34.37, 132.45, 0],
      ['呉', 34.37, 132.45, 0],
      ['呉町', 34.37, 132.45, 0],
      ['大阪駅', 34.7, 135.5, 0],
    ])
    expect(matchStationCandidates(cands, '呉').map((c) => c.name)).toEqual(['呉駅', '呉'])
    // 部分一致なら当たる「大」は1文字では出ない（大阪駅は完全一致しない）
    expect(matchStationCandidates(await candidates(), '大')).toEqual([])
    expect(matchStationCandidates(await candidates(), '東')).toEqual([])
  })
})

describe('matchStationCandidatesExact', () => {
  // 完全一致用フィクスチャ（高槻・上野・大阪）
  const EXACT_ROWS = [
    ['高槻駅', 34.85162, 135.61767, 0],
    ['上野駅', 35.7140191, 139.7739291, 0],
    ['大阪駅', 34.70001, 135.49501, 0],
  ]

  async function candidates() {
    const { stationFileToCandidates } = await import('../stationCandidates')
    return stationFileToCandidates(EXACT_ROWS)
  }

  it('「高槻駅」で高槻に当たる', async () => {
    const { matchStationCandidatesExact } = await import('../stationCandidates')
    const matched = matchStationCandidatesExact(await candidates(), '高槻駅')
    expect(matched.map((c) => c.name)).toEqual(['高槻駅'])
  })

  it('「JR高槻駅周辺」で高槻に当たる', async () => {
    const { matchStationCandidatesExact } = await import('../stationCandidates')
    const matched = matchStationCandidatesExact(await candidates(), 'JR高槻駅周辺')
    expect(matched.map((c) => c.name)).toEqual(['高槻駅'])
  })

  it('「上野」で上野駅に当たる', async () => {
    const { matchStationCandidatesExact } = await import('../stationCandidates')
    const matched = matchStationCandidatesExact(await candidates(), '上野')
    expect(matched.map((c) => c.name)).toEqual(['上野駅'])
  })

  it('「上野公園」は上野駅と完全一致しないため当たらない', async () => {
    const { matchStationCandidatesExact } = await import('../stationCandidates')
    const matched = matchStationCandidatesExact(await candidates(), '上野公園')
    expect(matched).toEqual([])
  })

  it('同名の駅が複数あれば全部返す', async () => {
    const { stationFileToCandidates, matchStationCandidatesExact } = await import('../stationCandidates')
    const cands = stationFileToCandidates([
      ['高槻駅', 34.85162, 135.61767, 0],
      ['高槻', 34.85163, 135.61768, 0],
    ])
    const matched = matchStationCandidatesExact(cands, '高槻')
    expect(matched.map((c) => c.name)).toEqual(['高槻駅', '高槻'])
  })

  it('空・欠落の入力は空配列を返す', async () => {
    const { matchStationCandidatesExact } = await import('../stationCandidates')
    expect(matchStationCandidatesExact(await candidates(), '')).toEqual([])
    expect(matchStationCandidatesExact(await candidates(), null)).toEqual([])
  })
})

describe('combineSuggestCandidates', () => {
  const station = (name, lat, lon, kind = '駅') => ({
    name, lat, lon, kind, displayName: name, prefecture: '', city: ''
  })
  const area = (name, lat, lon) => ({
    name, lat, lon, kind: '地区', displayName: name, prefecture: '', city: '', distanceKm: 0
  })

  it('現在地がある場合: 駅候補にも距離を付けて距離順に結合する', async () => {
    const { combineSuggestCandidates } = await import('../stationCandidates')
    const center = { lat: 34.7, lon: 135.5 }
    const stations = [station('東京駅', 35.688, 139.766)]
    const nearby = [area('近い町', 34.701, 135.501)]
    const merged = combineSuggestCandidates(stations, nearby, center)
    // 近い町（約150m）が東京駅（約400km）より先になる
    expect(merged.map((c) => c.name)).toEqual(['近い町', '東京駅'])
    expect(merged[1].distanceKm).toBeGreaterThan(300)
  })

  it('現在地がない場合: 駅候補→周辺候補の順に結合する', async () => {
    const { combineSuggestCandidates } = await import('../stationCandidates')
    const merged = combineSuggestCandidates(
      [station('大阪駅', 34.7, 135.49)],
      [area('某町', 34.701, 135.5)],
      null
    )
    expect(merged.map((c) => c.name)).toEqual(['大阪駅', '某町'])
  })

  it('片方（または両方）が空でも結合できる', async () => {
    const { combineSuggestCandidates } = await import('../stationCandidates')
    expect(combineSuggestCandidates([], [area('某町', 34.7, 135.5)], null).map((c) => c.name))
      .toEqual(['某町'])
    expect(combineSuggestCandidates([station('大阪駅', 34.7, 135.49)], [], null).map((c) => c.name))
      .toEqual(['大阪駅'])
    expect(combineSuggestCandidates([], [], null)).toEqual([])
  })
})

describe('unifySuggestCandidates', () => {
  // 自治体候補（bbox 中心の lat/lon・distanceKm なし）
  const muni = (name, lat, lon, prefecture = '') => ({
    name, lat, lon, kind: '自治体', displayName: name, prefecture, city: ''
  })
  const station = (name, lat, lon, kind = '駅') => ({
    name, lat, lon, kind, displayName: name, prefecture: '', city: ''
  })
  const area = (name, lat, lon) => ({
    name, lat, lon, kind: '地区', displayName: name, prefecture: '', city: '', distanceKm: 0
  })

  it('現在地がある場合: 自治体は距離より優先して先に来る（近い駅より前）', async () => {
    const { unifySuggestCandidates } = await import('../stationCandidates')
    const center = { lat: 34.7, lon: 135.5 }
    const muniMatches = [muni('遠市', 34.6, 135.4)] // 現在地から約14km
    const otherMatches = [station('近い駅', 34.701, 135.501)] // 約150m
    const merged = unifySuggestCandidates(muniMatches, otherMatches, center)
    expect(merged.map((c) => c.name)).toEqual(['遠市', '近い駅'])
    // 距離は現在地から候補の lat/lon（自治体は bbox 中心）まで測る
    expect(merged[0].distanceKm).toBeGreaterThan(10)
    expect(merged[1].distanceKm).toBeLessThan(1)
  })

  it('現在地がある場合: 完全一致の候補が自治体より先に来る（query 指定時）', async () => {
    const { unifySuggestCandidates } = await import('../stationCandidates')
    const center = { lat: 34.7, lon: 135.5 }
    const muniMatches = [muni('桑名市', 34.6, 136.45)] // 部分一致（前方一致）
    const otherMatches = [station('桑名駅', 34.701, 135.501)] // 名前が検索語と完全一致
    const merged = unifySuggestCandidates(muniMatches, otherMatches, center, '桑名駅')
    expect(merged.map((c) => c.name)).toEqual(['桑名駅', '桑名市'])
  })

  it('現在地がある場合: 自治体が地区より先に来る（島本町ケース）', async () => {
    const { unifySuggestCandidates } = await import('../stationCandidates')
    const center = { lat: 34.7, lon: 135.5 }
    const muniMatches = [muni('島本町', 34.72, 135.55)] // 約5km
    const otherMatches = [
      area('本町', 34.701, 135.501), // 約150m の地区
      station('島本', 34.71, 135.52) // 約2km の駅
    ]
    const merged = unifySuggestCandidates(muniMatches, otherMatches, center)
    expect(merged.map((c) => c.name)).toEqual(['島本町', '本町', '島本'])
  })

  it('現在地がある場合: 駅・周辺・自治体を合せて距離順に並び替える', async () => {
    const { unifySuggestCandidates } = await import('../stationCandidates')
    const center = { lat: 34.7, lon: 135.5 }
    const muniMatches = [muni('中町市', 34.71, 135.52)] // 約2.8km
    const otherMatches = [
      station('東京駅', 35.688, 139.766), // 約400km
      area('近い町', 34.701, 135.501) // 約150m
    ]
    const merged = unifySuggestCandidates(muniMatches, otherMatches, center)
    // 自治体が先頭、その後は距離順（地区→遠方の駅）
    expect(merged.map((c) => c.name)).toEqual(['中町市', '近い町', '東京駅'])
  })

  it('座標を持たない候補は末尾に置く', async () => {
    const { unifySuggestCandidates } = await import('../stationCandidates')
    const center = { lat: 34.7, lon: 135.5 }
    const noCoord = { name: '謎町', lat: null, lon: null, kind: '地区', displayName: '謎町' }
    const merged = unifySuggestCandidates([noCoord], [station('近い駅', 34.701, 135.501)], center)
    expect(merged.map((c) => c.name)).toEqual(['近い駅', '謎町'])
    // 座標なし候補には distanceKm を付与しない（ラベルの距離表示を汚さない）
    expect(merged[1].distanceKm).toBeUndefined()
  })

  it('現在地がない場合: 現行の並び（自治体→駅・周辺）を維持する', async () => {
    const { unifySuggestCandidates } = await import('../stationCandidates')
    const muniMatches = [muni('遠市', 34.6, 135.4)]
    const otherMatches = [station('近い駅', 34.701, 135.501)]
    const merged = unifySuggestCandidates(muniMatches, otherMatches, null)
    expect(merged.map((c) => c.name)).toEqual(['遠市', '近い駅'])
    // 並び替えしないため distanceKm も付与しない
    expect(merged[0].distanceKm).toBeUndefined()
  })

  it('入力が空・欠落でも安全に結合できる', async () => {
    const { unifySuggestCandidates } = await import('../stationCandidates')
    expect(unifySuggestCandidates([], [], { lat: 34.7, lon: 135.5 })).toEqual([])
    expect(unifySuggestCandidates(null, [station('大阪駅', 34.7, 135.49)], null).map((c) => c.name))
      .toEqual(['大阪駅'])
    expect(unifySuggestCandidates([muni('宇治市', 34.9, 135.5)], null, null).map((c) => c.name))
      .toEqual(['宇治市'])
  })
})


describe('駅候補の所在地', () => {
  it('確認済みの富田駅を高槻市とし、重なる範囲から市名を推測しない', async () => {
    const { withStationRegion } = await import('../stationCandidates')
    const cities = [
      { name: '茨木市', prefecture: '大阪府', bbox: { south: 34.77663, north: 34.9288, west: 135.4959, east: 135.60626 } },
      { name: '高槻市', prefecture: '大阪府', bbox: { south: 34.78051, north: 34.97667, west: 135.55719, east: 135.67264 } },
    ]
    const station = { name: '富田', kind: '駅', lat: 34.83512, lon: 135.5926 }
    expect(withStationRegion(station, cities)).toMatchObject({ prefecture: '大阪府', city: '高槻市' })
    expect(withStationRegion({ ...station, name: '別の駅' }, cities)).toMatchObject({ prefecture: '大阪府' })
    expect(withStationRegion({ ...station, name: '別の駅' }, cities).city).toBeUndefined()
  })
})
