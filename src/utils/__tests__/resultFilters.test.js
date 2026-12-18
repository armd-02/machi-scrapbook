// @vitest-environment jsdom
/**
 * (#44) applyResultFilters / hasActiveFilters: 目的スコープ（purposeFilter）
 */
import { describe, it, expect } from 'vitest'
import {
  applyResultFilters, hasActiveFilters, cuisineFacetValues, genreFacetGroups,
  matchesKeyword, matchesWifi, matchesWiki, matchesPower, matchesWheelchair, matchesRating,
  normalizeWheelchair, initialCategoryFilterForPurpose, categoryTypeLabel, isStaleCategoryFilter,
} from '../resultFilters'

const cafe = { type: 'node', id: 1, tags: { amenity: 'cafe' } }
const park = { type: 'node', id: 2, tags: { leisure: 'park' } }
const hotel = { type: 'way', id: 3, tags: { tourism: 'hotel' } }
const conv = { type: 'node', id: 4, tags: { shop: 'convenience' } }
const vending = { type: 'node', id: 5, tags: { amenity: 'vending_machine' } }
const RESULTS = [cafe, park, hotel, conv]

const BASE = { nameFilter: '', typeFilter: 'all', catFilter: '', purposeFilter: '', sortDir: 'none' }

describe('applyResultFilters: purposeFilter（目的スコープ）', () => {
  it('遊ぶ・巡る: その目的のカテゴリに一致する要素だけが残る', () => {
    const out = applyResultFilters(RESULTS, { ...BASE, purposeFilter: '遊ぶ・巡る' })
    // park（公園・広場）と hotel（宿泊施設）は遊ぶ・巡るグループ、cafe（食べる）/conv（買う）は外れる
    expect(out.map(r => r.id)).toEqual([2, 3])
  })

  it('買う: 小売・コンビニ系だけが残る', () => {
    const out = applyResultFilters(RESULTS, { ...BASE, purposeFilter: '買う' })
    expect(out.map(r => r.id)).toEqual([4])
  })

  it('食べる: cafeだけが残る', () => {
    const out = applyResultFilters(RESULTS, { ...BASE, purposeFilter: '食べる' })
    expect(out.map(r => r.id)).toEqual([1])
  })

  it('未知の目的名はフィルタしない（全件維持）', () => {
    const out = applyResultFilters(RESULTS, { ...BASE, purposeFilter: '存在しない目的' })
    expect(out.map(r => r.id)).toEqual([1, 2, 3, 4])
  })

  it('catFilterとpurposeFilterはANDで効く', () => {
    // cafe（食べる）のラベル「喫茶店」をcatFilterで選択し、遊ぶ・巡るのpurposeFilterも設定 → 一致なし
    const out = applyResultFilters(RESULTS, { ...BASE, catFilter: '喫茶店', purposeFilter: '遊ぶ・巡る' })
    expect(out).toHaveLength(0)
  })

  it('他のフィルタ（nameFilter等）と組み合わせられる', () => {
    // Overpass正規化では tags.name → 顶层name にコピーされる（facilityNameはresult.nameを読む）
    const named = [
      { type: 'node', id: 10, name: '中央公園', tags: { leisure: 'park', name: '中央公園' } },
      { type: 'node', id: 11, name: '北公園', tags: { leisure: 'park', name: '北公園' } }
    ]
    const out = applyResultFilters(named, { ...BASE, purposeFilter: '遊ぶ・公園', nameFilter: '中央' })
    expect(out.map(r => r.id)).toEqual([10])
  })
})

describe('applyResultFilters: catFilter（施設タイプラベル）', () => {
  it('ラベルで選択するとその種別の施設だけが残る', () => {
    // cafe のラベル「喫茶店」を選べば id 1 のみ
    const out = applyResultFilters(RESULTS, { ...BASE, catFilter: '喫茶店' })
    expect(out.map(r => r.id)).toEqual([1])
  })

  it('ラベルで選択するとその種別の施設だけが残る（公園）', () => {
    const out = applyResultFilters(RESULTS, { ...BASE, catFilter: '公園' })
    expect(out.map(r => r.id)).toEqual([2])
  })

  it('旧形式のカテゴリID（現在のラベル集合にない）はフィルタしない（全件）', () => {
    // 'cafe' はカテゴリIDで、現在のラベル集合（カフェ/公園/ホテル/コンビニエンスストア）にない
    const out = applyResultFilters(RESULTS, { ...BASE, catFilter: 'cafe' })
    expect(out.map(r => r.id)).toEqual([1, 2, 3, 4])
  })

  it('選択中のラベルは他のフィルタで0件になっても適用される', () => {
    // catFilter='喫茶店'（cafe のみ）かつ nameFilter で cafe を除外 → 0件
    const named = [
      { type: 'node', id: 10, name: 'カフェA', tags: { amenity: 'cafe', name: 'カフェA' } },
      { type: 'node', id: 11, name: '公園X', tags: { leisure: 'park', name: '公園X' } }
    ]
    const out = applyResultFilters(named, { ...BASE, catFilter: '喫茶店', nameFilter: '公園' })
    expect(out).toHaveLength(0)
  })

  it('ラベル集合は他のフィルタ適用前の全体結果から導出される', () => {
    // nameFilter が cafe をすべて除外しても、'喫茶店' は全体ラベル集合にあり適用される → 0件
    const named = [
      { type: 'node', id: 10, name: 'カフェA', tags: { amenity: 'cafe', name: 'カフェA' } },
      { type: 'node', id: 11, name: 'カフェB', tags: { amenity: 'cafe', name: 'カフェB' } }
    ]
    const out = applyResultFilters(named, { ...BASE, catFilter: '喫茶店', nameFilter: '存在しない' })
    expect(out).toHaveLength(0)
  })
})

describe('initialCategoryFilterForPurpose / categoryTypeLabel (#xx)', () => {
  it('categoryTypeLabel: 代表タグから施設タイプラベルを返す', () => {
    expect(categoryTypeLabel('vending_machine')).toBe('自動販売機')
    expect(categoryTypeLabel('convenience')).toBe('コンビニエンスストア')
    expect(categoryTypeLabel('cafe')).toBe('喫茶店')
    expect(categoryTypeLabel('unknown_id')).toBeNull()
  })

  it('「買う」: 自販機が結果にあれば全ラベルから自販機だけ除く', () => {
    const out = initialCategoryFilterForPurpose('買う', [conv, vending])
    expect(out).toEqual(['コンビニエンスストア'])
  })

  it('「買う」: 自販機以外も複数ある場合、それだけ残す', () => {
    const out = initialCategoryFilterForPurpose('買う', [cafe, conv, vending])
    expect(out).toEqual(['喫茶店', 'コンビニエンスストア'])
  })

  it('「買う」: 自販機が結果に無い場合は null（フィルタ設定不要）', () => {
    expect(initialCategoryFilterForPurpose('買う', [conv, cafe])).toBeNull()
  })

  it('「買う」: 結果が空の場合は null', () => {
    expect(initialCategoryFilterForPurpose('買う', [])).toBeNull()
  })

  it('isStaleCategoryFilter: 選択ラベルが結果に1つも無ければ true', () => {
    // 別の検索の残値（例: 「買う」の残値で「移動・交通」結果に表示される状況）
    expect(isStaleCategoryFilter(['コンビニエンスストア'], [cafe, park])).toBe(true)
    // 空配列（明示的な選択なし＝実際に0件）は stale ではない
    expect(isStaleCategoryFilter([], [cafe, park])).toBe(false)
    // null（未設定＝すべて）は stale ではない
    expect(isStaleCategoryFilter(null, [cafe, park])).toBe(false)
    // 結果が空の場合は stale ではない（ミラー再導出対象外の方針と同じ）
    expect(isStaleCategoryFilter(['喫茶店'], [])).toBe(false)
    // 1つでも一致すれば stale ではない（部分的な絞り込みは表示と一致している）
    expect(isStaleCategoryFilter(['喫茶店', 'コンビニエンスストア'], [cafe, park])).toBe(false)
    // 文字列値も正規化して判定される
    expect(isStaleCategoryFilter('カフェ', [cafe, park])).toBe(true)
  })

  it('再検索での残値catFilterはapplyResultFiltersでは全件表示になる（旧互換）→ isStaleCategoryFilterで検出できる', () => {
    // ユーザー報告（2026-12-19）: 別の検索の残値で全件表示なのに
    // 「種別: 選択なし」と表示される矛盾の再現。
    // 残値catFilter（結果に存在しないラベル）では絞り込みされず全件表示になる
    const results = [
      { type: 'node', id: 10, tags: { railway: 'station' } },
      { type: 'way', id: 11, tags: { amenity: 'parking', access: 'private' } },
    ]
    const out = applyResultFilters(results, { ...BASE, catFilter: ['コンビニエンスストア'] })
    expect(out.map((r) => r.id)).toEqual([10, 11])
    // この状態を isStaleCategoryFilter が true と判定すれば、状態側でリセットして
    // 表示と実際の絞り込みを一致させられる
    expect(isStaleCategoryFilter(['コンビニエンスストア'], results)).toBe(true)
  })

  it('他目的（食べる・遊ぶ・巡る）は null（除外なし）', () => {
    expect(initialCategoryFilterForPurpose('食べる', [cafe, vending])).toBeNull()
    expect(initialCategoryFilterForPurpose('遊ぶ・巡る', [park, vending])).toBeNull()
  })

  it('目的名が空・無効の場合は null', () => {
    expect(initialCategoryFilterForPurpose('', [conv, vending])).toBeNull()
    expect(initialCategoryFilterForPurpose('存在しない', [conv, vending])).toBeNull()
  })

  it('初期フィルタのcatFilterをapplyResultFiltersに渡すと自販機だけが非表示になる', () => {
    const results = [cafe, conv, vending]
    const initialCatFilter = initialCategoryFilterForPurpose('買う', results)
    expect(initialCatFilter).toEqual(['喫茶店', 'コンビニエンスストア'])
    const out = applyResultFilters(results, { ...BASE, catFilter: initialCatFilter })
    // vending（id 5、自販機）は除外。cafe（1）/conv（4）は残る
    expect(out.map(r => r.id)).toEqual([1, 4])
    // ユーザーが自販機にチェックを入れる（catFilterに追加）と表示される
    const withVending = applyResultFilters(results, { ...BASE, catFilter: [...initialCatFilter, '自動販売機'] })
    expect(withVending.map(r => r.id)).toEqual([1, 4, 5])
  })
})

describe('hasActiveFilters', () => {
  it('purposeFilterのみでもtrue', () => {
    expect(hasActiveFilters({ ...BASE, purposeFilter: '遊ぶ・公園' })).toBe(true)
    expect(hasActiveFilters(BASE)).toBe(false)
  })

  it('cuisine（料理ジャンル）が空以外ならtrue', () => {
    expect(hasActiveFilters({ ...BASE, cuisine: 'ramen' })).toBe(true)
    expect(hasActiveFilters({ ...BASE, cuisine: '' })).toBe(false)
    expect(hasActiveFilters(BASE)).toBe(false)
  })

  it('kerbHeight（縁石の高さ）が any 以外ならtrue', () => {
    expect(hasActiveFilters({ ...BASE, kerbHeight: 'flat' })).toBe(true)
    expect(hasActiveFilters({ ...BASE, kerbHeight: 'unknown' })).toBe(true)
    expect(hasActiveFilters({ ...BASE, kerbHeight: 'any' })).toBe(false)
    expect(hasActiveFilters(BASE)).toBe(false)
  })

  it('wheelchairState（車椅子の4状態）が all 以外ならtrue', () => {
    expect(hasActiveFilters({ ...BASE, wheelchairState: 'yes' })).toBe(true)
    expect(hasActiveFilters({ ...BASE, wheelchairState: 'unknown' })).toBe(true)
    expect(hasActiveFilters({ ...BASE, wheelchairState: 'all' })).toBe(false)
    expect(hasActiveFilters(BASE)).toBe(false)
  })
})

// ===== 料理ジャンルファセット（cuisine） =====

describe('cuisineFacetValues', () => {
  const r = (id, cuisine) => ({ type: 'node', id, tags: { amenity: 'restaurant', ...(cuisine ? { cuisine } : {}) } })

  it("tags.cuisine（';' 区切り）を集計し [{ value, label, count }] を返す", () => {
    const out = cuisineFacetValues([
      r(1, 'ramen'),
      r(2, 'ramen'),
      r(3, 'ramen;sushi'),
      r(4, 'sushi'),
      r(5, 'italian')
    ])
    expect(out).toEqual([
      { value: 'ramen', label: 'ラーメン', count: 3 },
      { value: 'sushi', label: '寿司', count: 2 },
      { value: 'italian', label: 'イタリアン', count: 1 }
    ])
  })

  it('値を小文字に正規化する（Ramen / ramen は同一値として集計）', () => {
    const out = cuisineFacetValues([r(1, 'Ramen'), r(2, 'ramen'), r(3, 'RAMEN')])
    expect(out).toEqual([{ value: 'ramen', label: 'ラーメン', count: 3 }])
  })

  it('半角スペース・空区切りは無視される', () => {
    const out = cuisineFacetValues([r(1, ' ramen ; sushi ;')])
    expect(out).toEqual([
      { value: 'ramen', label: 'ラーメン', count: 1 },
      { value: 'sushi', label: '寿司', count: 1 }
    ])
  })

  it('limit で返す件数を制限できる', () => {
    const out = cuisineFacetValues([r(1, 'ramen'), r(2, 'sushi'), r(3, 'udon')], 2)
    expect(out.map((f) => f.value)).toEqual(['ramen', 'sushi'])
  })

  it('cuisineタグが無い結果・空配列は空配列を返す', () => {
    expect(cuisineFacetValues([r(1, null), { type: 'node', id: 2, tags: { amenity: 'cafe' } }])).toEqual([])
    expect(cuisineFacetValues([])).toEqual([])
    expect(cuisineFacetValues(undefined)).toEqual([])
  })
})

describe('applyResultFilters: cuisine（料理ジャンル）', () => {
  const ramenA = { type: 'node', id: 110, tags: { amenity: 'restaurant', cuisine: 'ramen' } }
  const ramenB = { type: 'node', id: 111, tags: { amenity: 'restaurant', cuisine: 'ramen;sushi' } }
  const sushiC = { type: 'node', id: 112, tags: { amenity: 'restaurant', cuisine: 'sushi' } }
  const italianD = { type: 'node', id: 113, tags: { amenity: 'restaurant', cuisine: 'italian' } }
  const plainE = { type: 'node', id: 114, tags: { amenity: 'restaurant' } }
  const C = [ramenA, ramenB, sushiC, italianD, plainE]

  it("'ramen' なら cuisine に ramen を含む結果だけ残る（';' 区切りのうち含むもの）", () => {
    expect(applyResultFilters(C, { ...BASE, cuisine: 'ramen' }).map((r) => r.id)).toEqual([110, 111])
  })

  it('大小文字は無視する（フィルタ値・タグ値の両方）', () => {
    expect(applyResultFilters(C, { ...BASE, cuisine: 'RAMEN' }).map((r) => r.id)).toEqual([110, 111])
    const upper = { type: 'node', id: 115, tags: { amenity: 'restaurant', cuisine: 'Ramen' } }
    expect(applyResultFilters([upper], { ...BASE, cuisine: 'ramen' })).toHaveLength(1)
  })

  it("';' 区切りの値の部分一致で絞る", () => {
    // 'su' → 'sushi' の部分一致（sushiC と ramenB）
    expect(applyResultFilters(C, { ...BASE, cuisine: 'su' }).map((r) => r.id)).toEqual([111, 112])
  })

  it('フィルタ設定時は cuisine タグが無い結果は除外される', () => {
    expect(applyResultFilters(C, { ...BASE, cuisine: 'ramen' }).map((r) => r.id)).not.toContain(114)
  })

  it('cuisine 未設定（空文字・キーなし）なら全件維持', () => {
    expect(applyResultFilters(C, { ...BASE, cuisine: '' })).toHaveLength(5)
    expect(applyResultFilters(C, BASE)).toHaveLength(5)
  })

  it('nameFilter と組み合わせられる（AND）', () => {
    const namedRamen = { type: 'node', id: 116, name: 'ラーメン屋A', tags: { amenity: 'restaurant', name: 'ラーメン屋A', cuisine: 'ramen' } }
    const namedSushi = { type: 'node', id: 117, name: '寿司屋B', tags: { amenity: 'restaurant', name: '寿司屋B', cuisine: 'ramen' } }
    const out = applyResultFilters([namedRamen, namedSushi], { ...BASE, cuisine: 'ramen', nameFilter: 'ラーメン' })
    expect(out.map((r) => r.id)).toEqual([116])
  })
})

// ===== 縁石の高さ（kerbHeight） =====

describe('applyResultFilters: kerbHeight（縁石の高さ）', () => {
  // bf を持つバリアフリー結果（縁石要素）と、縁石でない要素・bf 無いPOI
  const kerbFlush = { type: 'node', id: 120, tags: { barrier: 'kerb', kerb: 'flush' }, bf: { kind: 'node', kerb: 'flush' } }
  const kerbLowered = { type: 'node', id: 121, tags: { barrier: 'kerb', kerb: 'lowered' }, bf: { kind: 'node', kerb: 'lowered' } }
  const kerbRaised = { type: 'node', id: 122, tags: { barrier: 'kerb', kerb: 'raised' }, bf: { kind: 'node', kerb: 'raised' } }
  const kerbHeightLow = { type: 'node', id: 123, tags: { barrier: 'kerb', 'kerb:height': '0.02' }, bf: { kind: 'node', kerb: null } }
  const kerbUnknown = { type: 'node', id: 124, tags: { barrier: 'kerb' }, bf: { kind: 'node', kerb: null } }
  const footwayW = { type: 'way', id: 125, tags: { highway: 'footway', tactile_paving: 'yes' }, bf: { kind: 'way', tactile: 'yes', kerb: null } }
  const poiNoBf = { type: 'node', id: 126, tags: { amenity: 'cafe' } }
  const K = [kerbFlush, kerbLowered, kerbRaised, kerbHeightLow, kerbUnknown, footwayW, poiNoBf]

  it('flat: 段差なしの縁石だけ残る（flush）', () => {
    expect(applyResultFilters(K, { ...BASE, kerbHeight: 'flat' }).map((r) => r.id)).toEqual([120])
  })

  it('low: 低めの縁石だけ残る（lowered / kerb:height 0超〜0.03以下）', () => {
    expect(applyResultFilters(K, { ...BASE, kerbHeight: 'low' }).map((r) => r.id)).toEqual([121, 123])
  })

  it('high: 高めの縁石だけ残る（raised / kerb:height 0.03超）', () => {
    const kerbHeightHigh = { type: 'node', id: 127, tags: { barrier: 'kerb', 'kerb:height': '0.05' }, bf: { kind: 'node', kerb: null } }
    const out = applyResultFilters([...K, kerbHeightHigh], { ...BASE, kerbHeight: 'high' })
    expect(out.map((r) => r.id)).toEqual([122, 127])
  })

  it('unknown: 縁石要素だが高さもkerb値も未記録のものだけ残る', () => {
    expect(applyResultFilters(K, { ...BASE, kerbHeight: 'unknown' }).map((r) => r.id)).toEqual([124])
  })

  it('縁石でない bf 要素（歩道等）はどのクラスでも除外される', () => {
    for (const cls of ['flat', 'low', 'high', 'unknown']) {
      expect(applyResultFilters(K, { ...BASE, kerbHeight: cls }).map((r) => r.id)).not.toContain(125)
    }
  })

  it('bf を持たない結果（POI）は除外される', () => {
    for (const cls of ['flat', 'low', 'high', 'unknown']) {
      expect(applyResultFilters(K, { ...BASE, kerbHeight: cls }).map((r) => r.id)).not.toContain(126)
    }
  })

  it("'any'（または未設定）なら全件維持", () => {
    expect(applyResultFilters(K, { ...BASE, kerbHeight: 'any' })).toHaveLength(7)
    expect(applyResultFilters(K, BASE)).toHaveLength(7)
  })

  it('nameFilter と組み合わせられる（AND）', () => {
    const namedFlush = { type: 'node', id: 128, name: '駅前縁石', tags: { barrier: 'kerb', name: '駅前縁石', kerb: 'flush' }, bf: { kind: 'node', kerb: 'flush' } }
    const namedLowered = { type: 'node', id: 129, name: '公園縁石', tags: { barrier: 'kerb', name: '公園縁石', kerb: 'lowered' }, bf: { kind: 'node', kerb: 'lowered' } }
    const out = applyResultFilters([namedFlush, namedLowered], { ...BASE, kerbHeight: 'flat', nameFilter: '駅前' })
    expect(out.map((r) => r.id)).toEqual([128])
  })
})

// ===== (#70) 車椅子の4状態（wheelchairState）: 対応施設グループのみを絞り =====

describe('applyResultFilters: wheelchairState (#70)', () => {
  // facilityグループ（トイレ系）: wheelchair タグで4状態
  const toYes = { type: 'node', id: 1, tags: { amenity: 'toilets', wheelchair: 'yes' }, bf: { kind: 'node' } }
  const toLimited = { type: 'node', id: 2, tags: { amenity: 'toilets', wheelchair: 'limited' }, bf: { kind: 'node' } }
  const toNo = { type: 'node', id: 3, tags: { amenity: 'toilets', wheelchair: 'no' }, bf: { kind: 'node' } }
  const toUnknown = { type: 'node', id: 4, tags: { amenity: 'toilets' }, bf: { kind: 'node' } }
  const toDesignated = { type: 'node', id: 5, tags: { amenity: 'toilets', wheelchair: 'designated' }, bf: { kind: 'node' } }
  // equipmentグループ: エレベーター / 駐車スペース / スロープ
  const elevator = { type: 'way', id: 10, tags: { highway: 'elevator' }, bf: { kind: 'way' } }
  const parking = { type: 'node', id: 11, tags: { parking_space: 'disabled' }, bf: { kind: 'node' } }
  const ramp = { type: 'way', id: 12, tags: { 'ramp:wheelchair': 'yes' }, bf: { kind: 'way' } }
  // referenceグループ: 歩道 / 縁石 / 階段 / 横断歩道
  const footway = { type: 'way', id: 20, tags: { highway: 'footway' }, bf: { kind: 'way' } }
  const kerb = { type: 'node', id: 21, tags: { barrier: 'kerb' }, bf: { kind: 'node' } }
  const steps = { type: 'way', id: 22, tags: { highway: 'steps' }, bf: { kind: 'way' } }
  const crossing = { type: 'node', id: 23, tags: { highway: 'crossing' }, bf: { kind: 'node' } }
  // bf なし POI
  const poi = { type: 'node', id: 30, tags: { amenity: 'cafe' } }
  const all = [toYes, toLimited, toNo, toUnknown, toDesignated, elevator, parking, ramp, footway, kerb, steps, crossing, poi]
  const nonFacilityIds = [10, 11, 12, 20, 21, 22, 23, 30]

  it('all / 未設定なら全件維持', () => {
    expect(applyResultFilters(all, { ...BASE, wheelchairState: 'all' })).toHaveLength(13)
    expect(applyResultFilters(all, BASE)).toHaveLength(13)
  })

  it.each([
    ['yes', [1, 5]],
    ['limited', [2]],
    ['no', [3]],
    ['unknown', [4]]
  ])('facility の %s だけ残る（designated は yes に帰結）', (state, facilityIds) => {
    const out = applyResultFilters(all, { ...BASE, wheelchairState: state }).map((r) => r.id)
    // facility グループの該当のみが残り、非 facility は常に残る
    for (const id of facilityIds) expect(out).toContain(id)
    for (const id of [1, 2, 3, 4, 5]) if (!facilityIds.includes(id)) expect(out).not.toContain(id)
    for (const id of nonFacilityIds) expect(out).toContain(id)
  })

  it('非 facility グループ（equipment/reference）と bf なし POI はどの状態でも残る', () => {
    for (const s of ['yes', 'limited', 'no', 'unknown']) {
      const out = applyResultFilters(all, { ...BASE, wheelchairState: s }).map((r) => r.id)
      for (const id of nonFacilityIds) expect(out).toContain(id)
    }
  })

  it('nameFilter と組み合わせられる（AND・facility のみ）', () => {
    const namedYes = { type: 'node', id: 40, name: '駅トイレ', tags: { amenity: 'toilets', name: '駅トイレ', wheelchair: 'yes' }, bf: { kind: 'node' } }
    const namedNo = { type: 'node', id: 41, name: '公園トイレ', tags: { amenity: 'toilets', name: '公園トイレ', wheelchair: 'no' }, bf: { kind: 'node' } }
    const out = applyResultFilters([namedYes, namedNo], { ...BASE, wheelchairState: 'yes', nameFilter: '駅' })
    expect(out.map((r) => r.id)).toEqual([40])
  })
})

// ===== (共通フィルタバー) 両画面共通の判定関数 =====

const mItem = (over = {}) => ({
  type: 'node', id: 1, name: 'テスト店', tags: { name: 'テスト店' }, memo: '', rating: 0, ...over,
})

describe('matchesKeyword（名前・name:ja・メモ本文の部分一致）', () => {
  it('名前が部分一致すれば true（大小文字無視）', () => {
    const it1 = mItem({ name: 'Cafe Latte' })
    expect(matchesKeyword(it1, 'CAFE')).toBe(true)
    expect(matchesKeyword(it1, 'ramen')).toBe(false)
  })

  it('name:ja タグも対象になる', () => {
    const it1 = mItem({ name: 'Test Shop', tags: { name: 'Test Shop', 'name:ja': 'テスト喫茶' } })
    expect(matchesKeyword(it1, '喫茶')).toBe(true)
  })

  it('メモ本文も対象になる（メモ帳アイテム）', () => {
    const it1 = mItem({ memo: '静かでWiFiが速い' })
    expect(matchesKeyword(it1, '静か')).toBe(true)
    expect(matchesKeyword(it1, 'WIFI')).toBe(true)
  })

  it('検索結果アイテム（memo フィールドなし）でも例外にならない', () => {
    const it1 = { type: 'node', id: 1, name: 'Cafe', tags: { name: 'Cafe' } }
    expect(matchesKeyword(it1, 'cafe')).toBe(true)
    expect(matchesKeyword(it1, 'メモ')).toBe(false)
  })

  it('空・空白だけのキーワードは全件一致。item が null なら空キーワードで true・それ以外 false', () => {
    expect(matchesKeyword(mItem(), '')).toBe(true)
    expect(matchesKeyword(mItem(), '   ')).toBe(true)
    expect(matchesKeyword(null, 'abc')).toBe(false)
    expect(matchesKeyword(null, '')).toBe(true)
  })
})

describe('matchesWifi（wifiStatus の3状態判定）', () => {
  const withAccess = (v) => mItem({ tags: { internet_access: v } })

  it("'all' は全件一致", () => {
    expect(matchesWifi(mItem(), 'all')).toBe(true)
    expect(matchesWifi(withAccess('no'), 'all')).toBe(true)
  })

  it("'yes'（あり）: 設定されていて 'no' でない値。未設定・空文字は一致しない", () => {
    for (const v of ['wireless', 'wired', 'proprietary', 'yes', 'pay']) {
      expect(matchesWifi(withAccess(v), 'yes')).toBe(true)
    }
    expect(matchesWifi(withAccess('no'), 'yes')).toBe(false)
    expect(matchesWifi(mItem(), 'yes')).toBe(false)
    expect(matchesWifi(withAccess(''), 'yes')).toBe(false)
  })

  it("'no'（なし）: 'no' の場合のみ。未登録（unknown）は「なし」に含まない", () => {
    expect(matchesWifi(withAccess('no'), 'no')).toBe(true)
    expect(matchesWifi(mItem(), 'no')).toBe(false)
    expect(matchesWifi(withAccess(''), 'no')).toBe(false)
    expect(matchesWifi(withAccess('wireless'), 'no')).toBe(false)
  })

  it('数値など文字列でない値は未登録として扱う', () => {
    expect(matchesWifi(mItem({ tags: { internet_access: 2 } }), 'yes')).toBe(false)
    expect(matchesWifi(mItem({ tags: { internet_access: 2 } }), 'no')).toBe(false)
  })
})

describe('matchesPower（powerStatus の3状態判定・「あり」の絞り込みのみ）', () => {
  const withTag = (tags) => mItem({ tags })

  it("'all' は全件一致", () => {
    expect(matchesPower(mItem(), 'all')).toBe(true)
    expect(matchesPower(withTag({ power_supply: 'no' }), 'all')).toBe(true)
  })

  it("'yes'（あり）: power_supply='yes'、または socket 系キーが 'no' 以外で設定済み", () => {
    expect(matchesPower(withTag({ power_supply: 'yes' }), 'yes')).toBe(true)
    expect(matchesPower(withTag({ socket: 'yes' }), 'yes')).toBe(true)
    expect(matchesPower(withTag({ 'socket:indoor': 'yes' }), 'yes')).toBe(true)
    expect(matchesPower(withTag({ 'socket:outdoor': 'pay' }), 'yes')).toBe(true)
  })

  it("'yes': power_supply='no' / socket='no' / 未登録・空文字は一致しない", () => {
    expect(matchesPower(withTag({ power_supply: 'no' }), 'yes')).toBe(false)
    expect(matchesPower(withTag({ socket: 'no' }), 'yes')).toBe(false)
    expect(matchesPower(withTag({ power_supply: 'no', socket: 'no' }), 'yes')).toBe(false)
    expect(matchesPower(mItem(), 'yes')).toBe(false)
    expect(matchesPower(withTag({ socket: '' }), 'yes')).toBe(false)
  })

  it("'no' などの不明なモードは一致しない（選択肢は all|yes のみ）", () => {
    expect(matchesPower(withTag({ power_supply: 'no' }), 'no')).toBe(false)
  })
})

describe('applyResultFilters: wheelchair（車椅子 しきい値型の単一選択）', () => {
  const a = { type: 'node', id: 1, tags: { name: 'A', amenity: 'cafe', wheelchair: 'yes' } }
  const b = { type: 'node', id: 2, tags: { name: 'B', amenity: 'cafe', wheelchair: 'limited' } }
  const c = { type: 'node', id: 3, tags: { name: 'C', amenity: 'cafe', wheelchair: 'no' } }
  const d = { type: 'node', id: 4, tags: { name: 'D', amenity: 'cafe' } }
  const e = { type: 'node', id: 5, tags: { name: 'E', amenity: 'cafe', wheelchair: 'designated' } }

  const names = (out) => out.map((r) => r.tags.name)

  it("'all'（すべて）は絞り込みなし＝全件", () => {
    expect(names(applyResultFilters([a, b, c, d, e], { ...BASE, wheelchair: 'all' }))).toEqual(['A', 'B', 'C', 'D', 'E'])
  })

  it("'gte_partial'（一部対応以上）: yes / designated / limited が残る（no・未登録は除外）", () => {
    expect(names(applyResultFilters([a, b, c, d, e], { ...BASE, wheelchair: 'gte_partial' }))).toEqual(['A', 'B', 'E'])
  })

  it("'gte_yes'（対応可のみ）: yes / designated のみ（limited・no・未登録は除外）", () => {
    expect(names(applyResultFilters([a, b, c, d, e], { ...BASE, wheelchair: 'gte_yes' }))).toEqual(['A', 'E'])
  })

  it('旧形式の値も後方互換で新しいしきい値に変換される', () => {
    // 旧単一値: 'yes' → gte_yes（対応可のみ）
    expect(names(applyResultFilters([a, b, c, d, e], { ...BASE, wheelchair: 'yes' }))).toEqual(['A', 'E'])
    // 旧単一値: 'partial' → gte_partial（一部対応以上）
    expect(names(applyResultFilters([a, b, c, d, e], { ...BASE, wheelchair: 'partial' }))).toEqual(['A', 'B', 'E'])
    // 旧配列: 'partial' を含む → gte_partial、'yes' のみ → gte_yes
    expect(names(applyResultFilters([a, b, c, d, e], { ...BASE, wheelchair: ['yes', 'partial'] }))).toEqual(['A', 'B', 'E'])
    expect(names(applyResultFilters([a, b, c, d, e], { ...BASE, wheelchair: ['yes'] }))).toEqual(['A', 'E'])
    // 旧配列: 'no' のみ・空配列 → all（絞り込みなし）
    expect(names(applyResultFilters([a, b, c, d, e], { ...BASE, wheelchair: ['no'] }))).toEqual(['A', 'B', 'C', 'D', 'E'])
    expect(names(applyResultFilters([a, b, c, d, e], { ...BASE, wheelchair: [] }))).toEqual(['A', 'B', 'C', 'D', 'E'])
  })
})

describe('matchesWheelchair（tags.wheelchair の値でしきい値判定）', () => {
  const withWc = (v) => mItem({ tags: { wheelchair: v } })

  it("'all' は全件一致（未登録も含む）", () => {
    expect(matchesWheelchair(mItem(), 'all')).toBe(true)
    expect(matchesWheelchair(withWc('designated'), 'all')).toBe(true)
    expect(matchesWheelchair(withWc('no'), 'all')).toBe(true)
  })

  it("'gte_partial'（一部対応以上）: yes / designated / limited が一致。no・未登録は一致しない", () => {
    expect(matchesWheelchair(withWc('yes'), 'gte_partial')).toBe(true)
    expect(matchesWheelchair(withWc('designated'), 'gte_partial')).toBe(true)
    expect(matchesWheelchair(withWc('limited'), 'gte_partial')).toBe(true)
    expect(matchesWheelchair(withWc('no'), 'gte_partial')).toBe(false)
    expect(matchesWheelchair(mItem(), 'gte_partial')).toBe(false)
  })

  it("'gte_yes'（対応可のみ）: yes / designated のみ。limited・no・未登録は一致しない", () => {
    expect(matchesWheelchair(withWc('yes'), 'gte_yes')).toBe(true)
    expect(matchesWheelchair(withWc('designated'), 'gte_yes')).toBe(true)
    expect(matchesWheelchair(withWc('limited'), 'gte_yes')).toBe(false)
    expect(matchesWheelchair(withWc('no'), 'gte_yes')).toBe(false)
    expect(matchesWheelchair(mItem(), 'gte_yes')).toBe(false)
  })

  it('旧形式の値も後方互換で新しいしきい値に変換されて判定される', () => {
    expect(matchesWheelchair(withWc('yes'), 'yes')).toBe(true)       // → gte_yes
    expect(matchesWheelchair(withWc('limited'), 'yes')).toBe(false)  // → gte_yes
    expect(matchesWheelchair(withWc('limited'), 'partial')).toBe(true)   // → gte_partial
    expect(matchesWheelchair(withWc('yes'), 'partial')).toBe(true)      // → gte_partial
    expect(matchesWheelchair(withWc('no'), 'partial')).toBe(false)
    expect(matchesWheelchair(withWc('no'), 'no')).toBe(true)            // → all（全件一致）
    expect(matchesWheelchair(withWc('no'), [])).toBe(true)              // 空配列 → all
  })
})

describe('matchesRating（rating フィールド。0＝未評価）', () => {
  const withRating = (v) => mItem({ rating: v })

  it("'all' は全件一致（未評価も含まれる）", () => {
    expect(matchesRating(withRating(0), 'all')).toBe(true)
    expect(matchesRating(withRating(5), 'all')).toBe(true)
  })

  it("'gteN': rating >= N（gte1〜gte4）。未評価（0）は一致しない", () => {
    expect(matchesRating(withRating(1), 'gte1')).toBe(true)
    expect(matchesRating(withRating(4), 'gte4')).toBe(true)
    expect(matchesRating(withRating(3), 'gte4')).toBe(false)
    expect(matchesRating(withRating(0), 'gte1')).toBe(false)
    expect(matchesRating(mItem({}), 'gte1')).toBe(false) // rating 未設定（旧データ）も 0 扱い
  })

  it("'eq5': rating === 5 のみ", () => {
    expect(matchesRating(withRating(5), 'eq5')).toBe(true)
    expect(matchesRating(withRating(4), 'eq5')).toBe(false)
    expect(matchesRating(withRating(0), 'eq5')).toBe(false)
  })

  it('整数でない rating は 0（未評価）として扱う', () => {
    expect(matchesRating(withRating(3.5), 'gte1')).toBe(false)
    expect(matchesRating(withRating('5'), 'eq5')).toBe(false)
  })

  it('不明なモードは一致しない', () => {
    expect(matchesRating(withRating(5), 'gte9')).toBe(false)
    expect(matchesRating(withRating(5), 'xyz')).toBe(false)
  })
})

describe('hasActiveFilters（共通キー拡張）', () => {
  const base = { nameFilter: '', typeFilter: 'all', catFilter: '', purposeFilter: '', sortDir: 'none', cuisine: '', wifi: 'all', power: 'all', wheelchair: 'all', rating: 'all', kerbHeight: 'any' }

  it('初期値・空オブジェクトは false', () => {
    expect(hasActiveFilters(base)).toBe(false)
    expect(hasActiveFilters({})).toBe(false)
    expect(hasActiveFilters(undefined)).toBe(false)
  })

  it('共通キーが初期値から外れると true', () => {
    expect(hasActiveFilters({ ...base, nameFilter: 'カフェ' })).toBe(true)
    expect(hasActiveFilters({ ...base, catFilter: '喫茶店' })).toBe(true)
    expect(hasActiveFilters({ ...base, cuisine: 'ramen' })).toBe(true)
    expect(hasActiveFilters({ ...base, wifi: 'yes' })).toBe(true)
    expect(hasActiveFilters({ ...base, wifi: 'no' })).toBe(true)
    expect(hasActiveFilters({ ...base, power: 'yes' })).toBe(true)
    expect(hasActiveFilters({ ...base, wheelchair: 'gte_partial' })).toBe(true)
    expect(hasActiveFilters({ ...base, wheelchair: 'gte_yes' })).toBe(true)
    expect(hasActiveFilters({ ...base, rating: 'gte1' })).toBe(true)
    expect(hasActiveFilters({ ...base, rating: 'eq5' })).toBe(true)
  })

  it('nameFilter が空白だけなら絞り込み中ではない', () => {
    expect(hasActiveFilters({ ...base, nameFilter: '   ' })).toBe(false)
  })

  it('wheelchair（しきい値の単一値）: all 以外なら true', () => {
    expect(hasActiveFilters({ ...base, wheelchair: 'gte_partial' })).toBe(true)
    expect(hasActiveFilters({ ...base, wheelchair: 'gte_yes' })).toBe(true)
    expect(hasActiveFilters({ ...base, wheelchair: 'all' })).toBe(false)
  })
})

describe('normalizeWheelchair（後方互換: 旧形式を新しいしきい値値に正規化）', () => {
  it('新しい形式の値はそのまま', () => {
    expect(normalizeWheelchair('all')).toBe('all')
    expect(normalizeWheelchair('gte_partial')).toBe('gte_partial')
    expect(normalizeWheelchair('gte_yes')).toBe('gte_yes')
  })

  it('旧単一値を新しいしきい値に移行', () => {
    expect(normalizeWheelchair('yes')).toBe('gte_yes')
    expect(normalizeWheelchair('partial')).toBe('gte_partial')
    // 'no' 絞り込みは新仕様には無いので「絞り込みなし」に
    expect(normalizeWheelchair('no')).toBe('all')
  })

  it('旧配列（複数選択）を最も近いしきい値に移行', () => {
    // 'partial' を含む → gte_partial（最も広いしきい値）
    expect(normalizeWheelchair(['yes', 'partial'])).toBe('gte_partial')
    expect(normalizeWheelchair(['partial', 'no'])).toBe('gte_partial')
    // 'partial' を含まず 'yes' を含む → gte_yes
    expect(normalizeWheelchair(['yes'])).toBe('gte_yes')
    expect(normalizeWheelchair(['yes', 'no'])).toBe('gte_yes')
    // 'no' のみ・空配列 → all（絞り込みなし）
    expect(normalizeWheelchair(['no'])).toBe('all')
    expect(normalizeWheelchair([])).toBe('all')
  })

  it('不明な値・undefined・null は「絞り込みなし」（all）に', () => {
    expect(normalizeWheelchair('invalid')).toBe('all')
    expect(normalizeWheelchair(undefined)).toBe('all')
    expect(normalizeWheelchair(null)).toBe('all')
  })
})

describe('種別の複数選択', () => {
  it('OR条件、空配列、旧文字列、未知ラベルの互換規則', () => {
    expect(applyResultFilters(RESULTS, { catFilter: ['喫茶店', '公園'] })).toEqual([cafe, park])
    // 空配列 = 明示的な空選択（0件）
    expect(applyResultFilters(RESULTS, { catFilter: [] })).toEqual([])
    // null = 未設定（絞り込みなし・全件）
    expect(applyResultFilters(RESULTS, { catFilter: null })).toEqual(RESULTS)
    expect(hasActiveFilters({ catFilter: [] })).toBe(true)
    expect(hasActiveFilters({ catFilter: null })).toBe(false)
    expect(hasActiveFilters({ catFilter: ['喫茶店'] })).toBe(true)
    expect(applyResultFilters(RESULTS, { catFilter: '喫茶店' })).toEqual([cafe])
    expect(applyResultFilters(RESULTS, { catFilter: ['未知', '喫茶店'] })).toEqual([cafe])
    expect(applyResultFilters(RESULTS, { catFilter: ['未知', '不存在'] })).toEqual(RESULTS)
  })
})

// ===== バリアフリー要素があるものだけ（bfOnly）/ 点字ブロック（tactile） =====

describe('applyResultFilters: bfOnly（バリアフリー要素があるものだけ）', () => {
  const tactileWay = { type: 'way', id: 1, tags: { highway: 'footway', tactile_paving: 'yes' }, bf: { kind: 'way', tactile: 'yes' } }
  const tactileSeparate = { type: 'way', id: 2, tags: { highway: 'footway', tactile_paving: 'separate' }, bf: { kind: 'way', tactile: null } }
  const kerbWay = { type: 'node', id: 3, tags: { barrier: 'kerb' }, bf: { kind: 'node', kerb: null } }
  const soundNode = { type: 'node', id: 4, tags: { 'traffic_signals:sound': 'yes' }, bf: { kind: 'node', hasSound: true } }
  const vibrationNode = { type: 'node', id: 5, tags: { 'traffic_signals:vibration': 'yes' }, bf: { kind: 'node', hasVibration: true } }
  const elevator = { type: 'way', id: 6, tags: { highway: 'elevator' }, bf: { kind: 'way' } }
  const ramp = { type: 'way', id: 7, tags: { 'ramp:wheelchair': 'yes' }, bf: { kind: 'way' } }
  const wheelchairYes = { type: 'node', id: 8, tags: { amenity: 'cafe', wheelchair: 'yes' }, bf: { kind: 'node' } }
  const wheelchairLimited = { type: 'node', id: 9, tags: { amenity: 'cafe', wheelchair: 'limited' }, bf: { kind: 'node' } }
  const wheelchairDesignated = { type: 'node', id: 10, tags: { amenity: 'cafe', wheelchair: 'designated' }, bf: { kind: 'node' } }
  const toiletsWheelchair = { type: 'node', id: 11, tags: { amenity: 'toilets', 'toilets:wheelchair': 'yes' }, bf: { kind: 'node' } }
  // 除外対象: 単なる歩道・階段・未記録
  const plainFootway = { type: 'way', id: 20, tags: { highway: 'footway' }, bf: { kind: 'way' } }
  const stairs = { type: 'node', id: 21, tags: { highway: 'steps' }, bf: { kind: 'node' } }
  const tactileNo = { type: 'way', id: 22, tags: { highway: 'footway', tactile_paving: 'no' }, bf: { kind: 'way', tactile: 'no' } }
  const wheelchairNo = { type: 'node', id: 23, tags: { amenity: 'cafe', wheelchair: 'no' }, bf: { kind: 'node' } }
  const rampNo = { type: 'way', id: 24, tags: { 'ramp:wheelchair': 'no' }, bf: { kind: 'way' } }
  const signalNo = { type: 'node', id: 25, tags: { 'traffic_signals:sound': 'no' }, bf: { kind: 'node', hasSound: false } }
  const toiletsWheelchairNo = { type: 'node', id: 26, tags: { amenity: 'toilets', 'toilets:wheelchair': 'no' }, bf: { kind: 'node' } }
  const ALL = [tactileWay, tactileSeparate, kerbWay, soundNode, vibrationNode, elevator, ramp, wheelchairYes, wheelchairLimited, wheelchairDesignated, toiletsWheelchair, plainFootway, stairs, tactileNo, wheelchairNo, rampNo, signalNo, toiletsWheelchairNo]

  it('ON 時、各バリアフリー要素を持つものだけ残る（11件）', () => {
    const out = applyResultFilters(ALL, { ...BASE, bfOnly: true })
    expect(out.map((r) => r.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])
  })

  it('ON 時、単なる歩道・階段・未記録・no 値は除外される', () => {
    const out = applyResultFilters(ALL, { ...BASE, bfOnly: true })
    for (const id of [20, 21, 22, 23, 24, 25, 26]) {
      expect(out.map((r) => r.id)).not.toContain(id)
    }
  })

  it('OFF（false / 未設定）なら全件維持', () => {
    expect(applyResultFilters(ALL, { ...BASE, bfOnly: false })).toHaveLength(18)
    expect(applyResultFilters(ALL, BASE)).toHaveLength(18)
  })

  it('bf を持たない結果（施設一覧のPOI）でもタグで判定される', () => {
    const poi = { type: 'node', id: 30, tags: { amenity: 'cafe', wheelchair: 'yes' } }
    const plainPoi = { type: 'node', id: 31, tags: { amenity: 'cafe' } }
    const out = applyResultFilters([poi, plainPoi], { ...BASE, bfOnly: true })
    expect(out.map((r) => r.id)).toEqual([30])
  })

  it('nameFilter と組み合わせられる（AND）', () => {
    const named = { type: 'node', id: 40, name: '駅前縁石', tags: { barrier: 'kerb', name: '駅前縁石' }, bf: { kind: 'node' } }
    const other = { type: 'node', id: 41, name: '公園缘石', tags: { barrier: 'kerb', name: '公園縁石' }, bf: { kind: 'node' } }
    const out = applyResultFilters([named, other], { ...BASE, bfOnly: true, nameFilter: '駅前' })
    expect(out.map((r) => r.id)).toEqual([40])
  })
})

describe('applyResultFilters: tactile（点字ブロック）', () => {
  const yes = { type: 'way', id: 1, tags: { highway: 'footway', tactile_paving: 'yes' }, bf: { kind: 'way', tactile: 'yes' } }
  const separate = { type: 'way', id: 2, tags: { highway: 'footway', tactile_paving: 'separate' }, bf: { kind: 'way', tactile: null } }
  const no = { type: 'way', id: 3, tags: { highway: 'footway', tactile_paving: 'no' }, bf: { kind: 'way', tactile: 'no' } }
  const unrecorded = { type: 'way', id: 4, tags: { highway: 'footway' }, bf: { kind: 'way' } }
  const otherValue = { type: 'way', id: 5, tags: { highway: 'footway', tactile_paving: 'unknown' }, bf: { kind: 'way', tactile: null } }
  const K = [yes, separate, no, unrecorded, otherValue]

  it("'yes': tactile_paving = yes / separate だけ残る", () => {
    expect(applyResultFilters(K, { ...BASE, tactile: 'yes' }).map((r) => r.id)).toEqual([1, 2])
  })

  it("'no': tactile_paving = no だけ残る", () => {
    expect(applyResultFilters(K, { ...BASE, tactile: 'no' }).map((r) => r.id)).toEqual([3])
  })

  it("'unknown': tactile_paving タグが無いものだけ残る", () => {
    expect(applyResultFilters(K, { ...BASE, tactile: 'unknown' }).map((r) => r.id)).toEqual([4])
  })

  it("'all'（または未設定）なら全件維持", () => {
    expect(applyResultFilters(K, { ...BASE, tactile: 'all' })).toHaveLength(5)
    expect(applyResultFilters(K, BASE)).toHaveLength(5)
  })

  it('bf を持たない結果（施設一覧のPOI）でも tags で判定される', () => {
    const poiYes = { type: 'node', id: 10, tags: { amenity: 'cafe', tactile_paving: 'yes' } }
    const poiNone = { type: 'node', id: 11, tags: { amenity: 'cafe' } }
    expect(applyResultFilters([poiYes, poiNone], { ...BASE, tactile: 'yes' }).map((r) => r.id)).toEqual([10])
    expect(applyResultFilters([poiYes, poiNone], { ...BASE, tactile: 'unknown' }).map((r) => r.id)).toEqual([11])
  })

  it('bfOnly と組み合わせられる（AND）', () => {
    // tactile=no の歩道は tactile 'no' には残るが bfOnly では除外される
    const out = applyResultFilters(K, { ...BASE, bfOnly: true, tactile: 'yes' })
    expect(out.map((r) => r.id)).toEqual([1, 2])
  })
})

describe('hasActiveFilters: bfOnly / tactile（バリアフリー一覧）', () => {
  it('bfOnly: true が有効条件として判定される', () => {
    expect(hasActiveFilters({ ...BASE, bfOnly: false })).toBe(false)
    expect(hasActiveFilters({ ...BASE, bfOnly: true })).toBe(true)
  })

  it('tactile: all 以外は有効条件として判定される', () => {
    expect(hasActiveFilters({ ...BASE, tactile: 'all' })).toBe(false)
    expect(hasActiveFilters({ ...BASE, tactile: 'yes' })).toBe(true)
    expect(hasActiveFilters({ ...BASE, tactile: 'no' })).toBe(true)
    expect(hasActiveFilters({ ...BASE, tactile: 'unknown' })).toBe(true)
  })
})

it('宗派を日本語で集計し、選択した宗派の施設を絞り込める', () => {
  const temple = { id: 10, tags: { amenity: 'place_of_worship', religion: 'buddhist', denomination: 'shingon_shu;shingon_shu' } }
  const otherTemple = { id: 11, tags: { building: 'temple', denomination: 'unlisted_sect' } }
  const church = { id: 12, tags: { building: 'church', denomination: 'catholic' } }
  const unrelated = { ...park, tags: { ...park.tags, denomination: 'shingon_shu' } }
  const items = [temple, otherTemple, church, unrelated]
  expect(genreFacetGroups([church, unrelated])).toEqual([])
  const group = genreFacetGroups(items).find(({ key }) => key === 'denomination')

  expect(group.label).toBe('宗派')
  expect(group.facets).toHaveLength(2)
  expect(group.facets).toEqual(expect.arrayContaining([
    { value: 'denomination:shingon_shu', count: 1, label: '真言宗' },
    { value: 'denomination:unlisted_sect', count: 1, label: 'unlisted_sect' },
  ]))
  expect(applyResultFilters(items, { ...BASE, genres: ['denomination:shingon_shu'] })).toEqual([temple])
})

it('別名だけで施設を絞り込める', () => {
  expect(matchesKeyword({ name: '呉市海事歴史科学館', tags: { alt_name: '大和ミュージアム' } }, '大和ミュージアム')).toBe(true)
})

describe('matchesWiki（Wikipedia記事の有無）', () => {
  const withTag = (tags) => ({ type: 'node', id: 10, tags })
  it('all は常にtrue', () => {
    expect(matchesWiki(withTag({ wikipedia: 'ja:大阪城' }), 'all')).toBe(true)
    expect(matchesWiki(withTag({}), 'all')).toBe(true)
  })

  it('wikipedia タグがあれば yes に一致する（言語コードあり・なし）', () => {
    expect(matchesWiki(withTag({ wikipedia: 'ja:大阪城' }), 'yes')).toBe(true)
    expect(matchesWiki(withTag({ wikipedia: 'en:Osaka_Castle' }), 'yes')).toBe(true)
    expect(matchesWiki(withTag({ wikipedia: '大阪城' }), 'yes')).toBe(true)
  })

  it('wikidata タグのみは対象外（Wikipedia記事の有無が主旨）', () => {
    expect(matchesWiki(withTag({ wikidata: 'Q193758' }), 'yes')).toBe(false)
    expect(matchesWiki(withTag({ 'brand:wikidata': 'Q123' }), 'yes')).toBe(false)
  })

  it('wikipedia タグが無い・空は対象外', () => {
    expect(matchesWiki(withTag({}), 'yes')).toBe(false)
    expect(matchesWiki(withTag({ wikipedia: '' }), 'yes')).toBe(false)
    expect(matchesWiki(withTag({ wikipedia: '   ' }), 'yes')).toBe(false)
    expect(matchesWiki({ type: 'node', id: 11 }, 'yes')).toBe(false)
  })

  it('applyResultFilters: wiki=yes で wikipedia タグのあるものだけ残す', () => {
    const castle = { type: 'way', id: 20, tags: { tourism: 'attraction', wikipedia: 'ja:大阪城' } }
    const onlyWikidata = { type: 'way', id: 21, tags: { tourism: 'attraction', wikidata: 'Q193758' } }
    const plain = { type: 'node', id: 22, tags: { amenity: 'cafe' } }
    const filtered = applyResultFilters([castle, onlyWikidata, plain], { ...BASE, wiki: 'yes' })
    expect(filtered).toEqual([castle])
    expect(applyResultFilters([castle, onlyWikidata, plain], { ...BASE })).toHaveLength(3)
  })

  it('hasActiveFilters: wiki=yes ならtrue、all/未設定はfalse', () => {
    expect(hasActiveFilters({ ...BASE, wiki: 'yes' })).toBe(true)
    expect(hasActiveFilters({ ...BASE, wiki: 'all' })).toBe(false)
    expect(hasActiveFilters(BASE)).toBe(false)
  })
})
