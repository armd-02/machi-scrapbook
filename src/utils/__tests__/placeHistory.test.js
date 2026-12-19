// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { loadPlaceHistory, rememberPlace, removePlaceHistory, historyEntryToBbox, PLACE_HISTORY_KEY } from '../placeHistory'
import { AROUND_INITIAL_RADIUS_M, AROUND_EXPANDED_RADIUS_M } from '../geo'

/**
 * 地名履歴: 範囲を保存しない＋復元時の範囲作り直しテスト
 *
 * 背景: 円検索導入前に保存された地名履歴は四角範囲（bbox）のまま復元され、
 * 自治体以外でも四角検索・四角表示になる（摂津富田で発生、2026-12-19 調査）。
 * ユーザー決定（2026-12-19）: 履歴には検索範囲を保存しない。名前と座標
 * （と自治体かどうか）だけ保存し、復元時に範囲を作り直す。
 * 旧履歴（bbox付き）は読み込み時に座標へ変換して移行する。
 *
 * 復元時の範囲:
 * - 非自治体: 保存座標からの around 半径1.0km
 * - 自治体: municipalities.json を名前で引き直してbboxを復元。引けない場合は
 *   代表点中心の around 半径1.0km にフォールバック
 */

// 旧形式（円検索導入前）のエントリ: 四角bbox・around無し・source付き
const OLD_ENTRY = {
  query: '摂津富田',
  displayName: '摂津富田駅',
  bbox: { south: 34.79, north: 34.81, west: 135.44, east: 135.46, source: 'geocode' }
}

// municipalities.json の1自治体（代表点 center 付き）
const MUNI = {
  name: '高槻市',
  prefecture: '大阪府',
  bbox: { south: 34.73, west: 135.55, north: 34.92, east: 135.71 },
  center: { lat: 34.8463, lon: 135.6166 }
}

beforeEach(() => {
  localStorage.clear()
})

describe('loadPlaceHistory: 旧履歴（bbox付き）の座標への移行', () => {
  it('旧bboxエントリは center＋municipality フラグの新形式へ変換される', () => {
    localStorage.setItem(PLACE_HISTORY_KEY, JSON.stringify([OLD_ENTRY]))
    const [migrated] = loadPlaceHistory()
    expect(migrated.query).toBe('摂津富田')
    expect(migrated.displayName).toBe('摂津富田駅')
    // bboxは保存されない
    expect(migrated.bbox).toBeUndefined()
    // 座標は旧bboxの中心（centerを持たない旧データは中央値にフォールバック）
    expect(migrated.center.lat).toBeCloseTo((OLD_ENTRY.bbox.south + OLD_ENTRY.bbox.north) / 2)
    expect(migrated.center.lon).toBeCloseTo((OLD_ENTRY.bbox.west + OLD_ENTRY.bbox.east) / 2)
    // geocode由来 → municipality: false
    expect(migrated.municipality).toBe(false)
  })

  it('旧bboxにcenter（自治体の代表点）がある場合は代表点を座標にする', () => {
    const e = {
      query: '高槻市',
      displayName: '高槻市',
      bbox: { ...MUNI.bbox, source: 'municipality', center: MUNI.center }
    }
    localStorage.setItem(PLACE_HISTORY_KEY, JSON.stringify([e]))
    const [migrated] = loadPlaceHistory()
    expect(migrated.center).toEqual(MUNI.center)
    // 自治体由来 → municipality: true
    expect(migrated.municipality).toBe(true)
  })

  it('移行結果は保存し直され、履歴も更新される', () => {
    localStorage.setItem(PLACE_HISTORY_KEY, JSON.stringify([OLD_ENTRY]))
    const first = loadPlaceHistory()
    expect(JSON.parse(localStorage.getItem(PLACE_HISTORY_KEY))).toEqual(first)
    // 2回目の読み込みでは新形式のまま（再変換・書き直ししない）
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    setItem.mockClear()
    const second = loadPlaceHistory()
    expect(second).toEqual(first)
    expect(setItem).not.toHaveBeenCalled()
  })

  it('新形式エントリはそのまま（書き直さない）', () => {
    const e = { query: '梅田', displayName: '梅田', center: { lat: 34.7, lon: 135.5 }, municipality: false }
    localStorage.setItem(PLACE_HISTORY_KEY, JSON.stringify([e]))
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    setItem.mockClear()
    const loaded = loadPlaceHistory()
    expect(loaded).toEqual([e])
    expect(setItem).not.toHaveBeenCalled()
  })

  it('不正なエントリは従来どおり除外される（座標・フラグ欠落も除外）', () => {
    localStorage.setItem(PLACE_HISTORY_KEY, JSON.stringify([
      { query: '', displayName: '空クエリ', center: { lat: 34.7, lon: 135.5 }, municipality: false },
      { query: '座標なし', displayName: '座標なし', municipality: false },
      { query: 'フラグなし', displayName: 'フラグなし', center: { lat: 34.7, lon: 135.5 } },
      OLD_ENTRY
    ]))
    const loaded = loadPlaceHistory()
    expect(loaded).toHaveLength(1)
    expect(loaded[0].query).toBe('摂津富田')
  })

  it('localStorage保存が拒否されても変換後の一覧を返す', () => {
    localStorage.setItem(PLACE_HISTORY_KEY, JSON.stringify([OLD_ENTRY]))
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota')
    })
    const loaded = loadPlaceHistory()
    expect(loaded).toHaveLength(1)
    expect(loaded[0].center).toBeDefined()
    setItem.mockRestore()
  })
})

describe('rememberPlace: 範囲を保存しない新形式での記録', () => {
  it('bboxから座標と自治体フラグを導出して保存する（bboxは保存されない）', () => {
    const bbox = {
      south: 34.69, north: 34.71, west: 135.49, east: 135.51,
      source: 'geocode',
      around: { radiusM: 1000, maxRadiusM: 2000, lat: 34.7, lon: 135.5 }
    }
    const next = rememberPlace([], { query: '梅田', displayName: '梅田', bbox })
    expect(next).toHaveLength(1)
    expect(next[0]).toEqual({
      query: '梅田',
      displayName: '梅田',
      center: { lat: 34.7, lon: 135.5 },
      municipality: false
    })
    const stored = JSON.parse(localStorage.getItem(PLACE_HISTORY_KEY))
    expect(stored).toEqual(next)
    expect(stored[0].bbox).toBeUndefined()
  })

  it('自治体由来のbboxは municipality: true・代表点を座標として保存する', () => {
    const bbox = { ...MUNI.bbox, source: 'municipality', center: MUNI.center }
    const next = rememberPlace([], { query: '高槻市', displayName: '高槻市', bbox })
    expect(next[0].municipality).toBe(true)
    expect(next[0].center).toEqual(MUNI.center)
  })

  it('同一 displayName・同一座標は重複とみなして置き換える', () => {
    const bbox = { south: 34.69, north: 34.71, west: 135.49, east: 135.51, source: 'geocode' }
    const first = rememberPlace([], { query: '梅田', displayName: '梅田', bbox })
    const other = { south: 34.8, north: 34.82, west: 135.4, east: 135.42, source: 'geocode' }
    const second = rememberPlace(first, { query: '高槻市', displayName: '高槻市', bbox: other })
    // 同じ場所を再確定すると先頭に入れ替わる（件数は増えない）
    const again = rememberPlace(second, { query: '梅田', displayName: '梅田', bbox })
    expect(again).toHaveLength(2)
    expect(again[0].displayName).toBe('梅田')
  })

  it('座標を導出できないエントリは記録されない', () => {
    const history = rememberPlace([], { query: '梅田', displayName: '梅田', bbox: { south: 34.7, north: 34.7, west: 135.5, east: 135.5 } })
    expect(history).toHaveLength(0)
  })

  it('kind（種別表示）が指定されれば保存し、無ければフィールド自体が出ない', () => {
    const bbox = { south: 34.81, north: 34.82, west: 135.49, east: 135.5, source: 'geocode' }
    const withKind = rememberPlace([], { query: '摂津富田', displayName: '摂津富田', bbox, kind: '駅' })
    expect(withKind[0].kind).toBe('駅')
    // 空白のみの kind は保存しない
    const blank = rememberPlace([], { query: '梅田', displayName: '梅田', bbox, kind: '   ' })
    expect('kind' in blank[0]).toBe(false)
    // 未指定なら従来どおり（kind フィールドなし）
    const none = rememberPlace([], { query: '梅田', displayName: '梅田', bbox })
    expect('kind' in none[0]).toBe(false)
  })
})

describe('historyEntryToBbox: 復元時の範囲の作り直し', () => {
  it('非自治体は保存座標からの around 半径1.0km で復元する', () => {
    const entry = { query: '摂津富田', displayName: '摂津富田駅', center: { lat: 34.8, lon: 135.45 }, municipality: false }
    const bbox = historyEntryToBbox(entry, [])
    expect(bbox.source).toBe('geocode')
    expect(bbox.around).toBeDefined()
    expect(bbox.around.radiusM).toBe(AROUND_INITIAL_RADIUS_M)
    expect(bbox.around.maxRadiusM).toBe(AROUND_EXPANDED_RADIUS_M)
    expect(bbox.around.lat).toBe(34.8)
    expect(bbox.around.lon).toBe(135.45)
    // bboxは半径×2（直径）の一辺の正方形
    expect((bbox.north + bbox.south) / 2).toBeCloseTo(34.8)
    expect((bbox.east + bbox.west) / 2).toBeCloseTo(135.45)
  })

  it('自治体は municipalities.json を名前で引き直してbboxを復元する', () => {
    const entry = { query: '高槻市', displayName: '高槻市', center: MUNI.center, municipality: true }
    const bbox = historyEntryToBbox(entry, [MUNI])
    expect(bbox.source).toBe('municipality')
    expect(bbox.around).toBeUndefined()
    // municipalities.json の自治体bbox（1km²以上ならそのまま使われる）
    expect(bbox.south).toBe(MUNI.bbox.south)
    expect(bbox.north).toBe(MUNI.bbox.north)
    expect(bbox.west).toBe(MUNI.bbox.west)
    expect(bbox.east).toBe(MUNI.bbox.east)
    // 代表点 center も付与される（距離計算の中心）
    expect(bbox.center).toEqual(MUNI.center)
  })

  it('query で引けない場合は displayName で引き直す', () => {
    const entry = { query: '高槻', displayName: '高槻市', center: MUNI.center, municipality: true }
    const bbox = historyEntryToBbox(entry, [MUNI])
    expect(bbox.source).toBe('municipality')
    expect(bbox.south).toBe(MUNI.bbox.south)
  })

  it('自治体を引けない場合は代表点中心の around 半径1.0km にフォールバックする', () => {
    const entry = { query: '高槻市', displayName: '高槻市', center: MUNI.center, municipality: true }
    // municipalities.json 未読込（空配列）
    const bbox = historyEntryToBbox(entry, [])
    expect(bbox.source).toBe('geocode')
    expect(bbox.around.radiusM).toBe(AROUND_INITIAL_RADIUS_M)
    expect(bbox.around.lat).toBe(MUNI.center.lat)
    expect(bbox.around.lon).toBe(MUNI.center.lon)
  })

  it('同名自治体が複数ある場合は保存座標に近いものを選ぶ', () => {
    const dateA = { name: '伊達市', prefecture: '北海道', bbox: { south: 42.4, west: 140.8, north: 42.6, east: 141.1 }, center: { lat: 42.5, lon: 140.9 } }
    const dateB = { name: '伊達市', prefecture: '福島県', bbox: { south: 37.4, west: 140.4, north: 37.7, east: 140.9 }, center: { lat: 37.5, lon: 140.6 } }
    const entry = { query: '伊達市', displayName: '伊達市', center: { lat: 37.55, lon: 140.65 }, municipality: true }
    const bbox = historyEntryToBbox(entry, [dateA, dateB])
    expect(bbox.source).toBe('municipality')
    // 福島県側のbboxが選ばれる
    expect(bbox.south).toBe(37.4)
    expect(bbox.center).toEqual(dateB.center)
  })

  it('座標が無効なエントリは null（範囲を作れない）', () => {
    expect(historyEntryToBbox({ query: 'x', displayName: 'x', center: null, municipality: false }, [])).toBeNull()
    expect(historyEntryToBbox({ query: 'x', displayName: 'x', center: { lat: NaN, lon: 135 }, municipality: false }, [])).toBeNull()
  })
})
describe('removePlaceHistory: 最近使った地名の×ボタンによる履歴削除', () => {
  const A = { query: '梅田', displayName: '梅田駅', center: { lat: 34.7, lon: 135.5 }, municipality: false }
  const B = { query: '高槻市', displayName: '高槻市', center: MUNI.center, municipality: true }

  it('displayName＋座標が一致するエントリだけを削除し、localStorage にも反映する', () => {
    const history = [A, B]
    // unifiedSuggest 側は {...entry, label} のコピーなので別オブジェクトでも一致する
    const copy = { ...A, label: '梅田（梅田駅）', removable: true }
    const next = removePlaceHistory(history, copy)
    expect(next).toEqual([B])
    expect(history).toHaveLength(2) // 元の配列は変更しない
    expect(JSON.parse(localStorage.getItem(PLACE_HISTORY_KEY))).toEqual([B])
  })

  it('削除対象が無い場合は同じ配列を返し、保存しない', () => {
    const history = [A, B]
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    setItem.mockClear()
    const next = removePlaceHistory(history, { displayName: 'ない', center: { lat: 0, lon: 0 } })
    expect(next).toBe(history)
    expect(setItem).not.toHaveBeenCalled()
  })

  it('displayName が同じでも座標が違えば削除しない', () => {
    const next = removePlaceHistory([A], { ...A, center: { lat: 35, lon: 136 } })
    expect(next).toHaveLength(1)
  })

  it('target が null/未定義でも安全（削除されず同じ配列）', () => {
    const history = [A, B]
    expect(removePlaceHistory(history, null)).toBe(history)
    expect(removePlaceHistory(history, undefined)).toBe(history)
  })

  it('rememberPlace した履歴から特定の1件を削除できる（往復）', () => {
    let h = rememberPlace([], { query: '梅田', displayName: '梅田駅', bbox: { south: 34.6, north: 34.8, west: 135.4, east: 135.6, source: 'geocode' } })
    h = rememberPlace(h, { query: '高槻市', displayName: '高槻市', bbox: { ...MUNI.bbox, source: 'municipality', center: MUNI.center } })
    expect(h).toHaveLength(2)
    // 先頭は最後に記録した高槻市。古い方（梅田）を削除する
    expect(h[0].displayName).toBe('高槻市')
    const next = removePlaceHistory(h, h[1])
    expect(next).toHaveLength(1)
    expect(next[0].displayName).toBe('高槻市')
    expect(loadPlaceHistory()).toEqual([B])
  })
})
