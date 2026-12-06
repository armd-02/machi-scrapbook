// @vitest-environment jsdom
/**
 * (#44) appReducer: データ取得後の目的選択による絞り込みミラー
 *
 * 検索結果がロード済みのとき、アクティブな検索フォームの purpose を
 * resultFilters.purposeFilter にミラーする（再検索せずにクライアント側で
 * 表示結果を絞り込む）。カテゴリ > 目的 の優先度を保つ。
 * catFilter は検索フォームのカテゴリをミラーしない（表示フィルタとして
 * カードに現れる施設タイプラベルを直接保持する）。
 */
import { describe, it, expect } from 'vitest'
import { appReducer, createInitialState, activeSearchOf } from '../appReducer'

const cafeResult = { type: 'node', id: 1, tags: { amenity: 'cafe' } }
const parkResult = { type: 'node', id: 2, tags: { leisure: 'park' } }
const RESULTS = [cafeResult, parkResult]

// 結果をロード済み状態にする
function withResults(state, results = RESULTS) {
  return appReducer(state, { type: 'SET_RESULTS', payload: results })
}

// (#xx) 既定の searchSource は 'map'（地図表示範囲ベースの検索が既定）。
// mapモードの状態が必要なテストでは初期状態のまま使える。
function mapState() {
  return createInitialState()
}

describe('createInitialState', () => {
  it('resultFilters に purposeFilter が含まれる', () => {
    const s = createInitialState()
    expect(s.resultFilters.purposeFilter).toBe('')
    expect(s.simpleSearch.purpose).toBe('')
    expect(s.municipalitySearch.purpose).toBe('')
  })

  it('resultFilters に cuisine（料理ジャンル）の初期値空文字と kerbHeight（縁石の高さ）の初期値 any が入る', () => {
    const rf = createInitialState().resultFilters
    expect(rf.cuisine).toBe('')
    expect(rf.kerbHeight).toBe('any')
  })

  it('#xx: 初期の searchSource は map（フォームは常に地図モード）', () => {
    expect(createInitialState().searchSource).toBe('map')
  })

  it('(#80) 初期の screen は top', () => {
    expect(createInitialState().screen).toBe('top')
  })

})

describe('activeSearchOf', () => {
  it('searchSource が map のとき simpleSearch を返す', () => {
    const s = mapState()
    s.simpleSearch.category = 'cafe'
    expect(activeSearchOf(s)).toBe(s.simpleSearch)
  })
  it('searchSource が municipality のとき municipalitySearch を返す', () => {
    const s = appReducer(createInitialState(), { type: 'SET_SEARCH_SOURCE', payload: 'municipality' })
    s.municipalitySearch.category = 'park'
    expect(activeSearchOf(s)).toBe(s.municipalitySearch)
  })
})

describe('データ取得後の目的ミラー (#44)', () => {
  it('mapモード+結果ロード済み: カテゴリ選択はcatFilterにミラーされない（フォームのみ更新）', () => {
    let s = withResults(mapState())
    s = appReducer(s, { type: 'SET_SIMPLE_SEARCH', payload: { category: 'cafe' } })
    expect(s.resultFilters.catFilter).toEqual(null)
    expect(s.simpleSearch.category).toBe('cafe')
  })

  it('結果が未ロードのときはミラーしない', () => {
    const s = appReducer(mapState(), { type: 'SET_SIMPLE_SEARCH', payload: { purpose: '遊ぶ・巡る' } })
    expect(s.resultFilters.purposeFilter).toBe('')
  })

  it('municipalityモードではSET_SIMPLE_SEARCHがミラーしない（非アクティブフォーム）', () => {
    let s = withResults(appReducer(createInitialState(), { type: 'SET_SEARCH_SOURCE', payload: 'municipality' }))
    s = appReducer(s, { type: 'SET_SIMPLE_SEARCH', payload: { purpose: '遊ぶ・巡る' } })
    expect(s.resultFilters.purposeFilter).toBe('')
    expect(s.simpleSearch.purpose).toBe('遊ぶ・巡る') // state自体は更新される
  })

  it('municipalityモード: SET_MUNICIPALITY_SEARCHでpurposeFilterがミラーされる', () => {
    let s = withResults(appReducer(createInitialState(), { type: 'SET_SEARCH_SOURCE', payload: 'municipality' }))
    s = appReducer(s, { type: 'SET_MUNICIPALITY_SEARCH', payload: { purpose: '遊ぶ・巡る' } })
    expect(s.resultFilters.purposeFilter).toBe('遊ぶ・巡る')
    expect(s.resultFilters.catFilter).toEqual(null)
  })

  it('目的のみ選択: purposeFilterがミラーされる（catFilterは空）', () => {
    let s = withResults(mapState())
    s = appReducer(s, { type: 'SET_SIMPLE_SEARCH', payload: { purpose: '遊ぶ・巡る' } })
    expect(s.resultFilters.purposeFilter).toBe('遊ぶ・巡る')
    expect(s.resultFilters.catFilter).toEqual(null)
  })

  it('カテゴリ優先: 目的を設定してからカテゴリを選ぶとpurposeFilterは空になる', () => {
    let s = withResults(mapState())
    s = appReducer(s, { type: 'SET_SIMPLE_SEARCH', payload: { purpose: '遊ぶ・巡る' } })
    expect(s.resultFilters.purposeFilter).toBe('遊ぶ・巡る')
    s = appReducer(s, { type: 'SET_SIMPLE_SEARCH', payload: { category: 'park', purpose: '' } })
    expect(s.resultFilters.catFilter).toEqual(null)
    expect(s.resultFilters.purposeFilter).toBe('')
  })

  it('目的を解除するとpurposeFilterも消える', () => {
    let s = withResults(mapState())
    s = appReducer(s, { type: 'SET_SIMPLE_SEARCH', payload: { purpose: '遊ぶ・巡る' } })
    s = appReducer(s, { type: 'SET_SIMPLE_SEARCH', payload: { purpose: '' } })
    expect(s.resultFilters.purposeFilter).toBe('')
  })

  it('SET_RESULTSで現在のフォームの目的からミラーを再導出する', () => {
    // 1) 目的なしで検索 → 結果到着（ミラーは空）
    let s = withResults(mapState())
    expect(s.resultFilters.purposeFilter).toBe('')

    // 2) 結果ロード済みの状態で目的選択（ライブ絞り込み）
    s = appReducer(s, { type: 'SET_SIMPLE_SEARCH', payload: { purpose: '遊ぶ・巡る' } })
    expect(s.resultFilters.purposeFilter).toBe('遊ぶ・巡る')

    // 3) 目的を外して再検索 → 新結果到着でミラーが空に戻る
    s = appReducer(s, { type: 'SET_SIMPLE_SEARCH', payload: { purpose: '' } })
    s = withResults(s, [cafeResult])
    expect(s.resultFilters.purposeFilter).toBe('')
  })

  it('モード切替でカテゴリを引き継いだあとミラーを再導出する', () => {
    // mapモードで目的を設定 → 結果ロード
    let s = mapState()
    s = appReducer(s, { type: 'SET_SIMPLE_SEARCH', payload: { purpose: '遊ぶ・巡る' } })
    s = withResults(s)
    expect(s.resultFilters.purposeFilter).toBe('遊ぶ・巡る')

    // municipalityモードへ切替（目的を引き継ぐ）→ ミラーも追随
    s = appReducer(s, { type: 'SET_SEARCH_SOURCE', payload: 'municipality' })
    expect(s.municipalitySearch.purpose).toBe('遊ぶ・巡る')
    expect(s.resultFilters.purposeFilter).toBe('遊ぶ・巡る')

    // 逆にmapへ切替
    s = appReducer(s, { type: 'SET_SEARCH_SOURCE', payload: 'map' })
    expect(s.simpleSearch.purpose).toBe('遊ぶ・巡る')
    expect(s.resultFilters.purposeFilter).toBe('遊ぶ・巡る')
  })

  it('高度モード切替でカテゴリ系フィルタを解除する', () => {
    let s = withResults(mapState())
    // ユーザーが種別フィルタ（catFilter）をセット
    s = appReducer(s, { type: 'SET_RESULT_FILTERS', payload: { catFilter: 'カフェ' } })
    expect(s.resultFilters.catFilter).toEqual(['カフェ'])
    s = appReducer(s, { type: 'SET_SEARCH_MODE', payload: 'advanced' })
    expect(s.resultFilters.catFilter).toEqual(null)
    expect(s.resultFilters.purposeFilter).toBe('')
  })

  it('CLEAR_RESULTS後はミラーの再導出対象外（catFilterは変更されない）', () => {
    let s = withResults(mapState())
    s = appReducer(s, { type: 'SET_RESULT_FILTERS', payload: { catFilter: 'カフェ' } })
    expect(s.resultFilters.catFilter).toEqual(['カフェ'])
    s = appReducer(s, { type: 'CLEAR_RESULTS' })
    // 結果が空の間はミラーの再導出対象外（catFilterは古い値のまま）
    expect(s.resultFilters.catFilter).toEqual(['カフェ'])
  })
})

describe('SET_RESULTS: 目的ごとの初期種別フィルタ（#xx「買う」は自販機を除く）', () => {
  it('「買う」の検索完了で、自販機を除いた初期catFilterが設定される', () => {
    const results = [
      { type: 'node', id: 1, tags: { shop: 'convenience' } },
      { type: 'node', id: 2, tags: { amenity: 'vending_machine' } }
    ]
    let s = mapState()
    s = appReducer(s, { type: 'SET_SIMPLE_SEARCH', payload: { purpose: '買う' } })
    s = appReducer(s, { type: 'SET_RESULTS', payload: results })
    expect(s.resultFilters.purposeFilter).toBe('買う')
    expect(s.resultFilters.catFilter).toEqual(['コンビニエンスストア'])
  })

  it('「買う」で自販機が結果に無い場合は初期catFilterは設定されない', () => {
    const results = [{ type: 'node', id: 1, tags: { shop: 'convenience' } }]
    let s = mapState()
    s = appReducer(s, { type: 'SET_SIMPLE_SEARCH', payload: { purpose: '買う' } })
    s = appReducer(s, { type: 'SET_RESULTS', payload: results })
    expect(s.resultFilters.catFilter).toEqual(null)
  })

  it('他目的（食べる）では初期catFilterは設定されない（自販機が結果にあっても）', () => {
    const results = [
      { type: 'node', id: 1, tags: { amenity: 'cafe' } },
      { type: 'node', id: 2, tags: { amenity: 'vending_machine' } }
    ]
    let s = mapState()
    s = appReducer(s, { type: 'SET_SIMPLE_SEARCH', payload: { purpose: '食べる' } })
    s = appReducer(s, { type: 'SET_RESULTS', payload: results })
    expect(s.resultFilters.catFilter).toEqual(null)
  })
})

// (A2) 共有URL復元時のフィルタ適用
describe('SET_RESULT_FILTERS (A2)', () => {
  it('部分オブジェクトで既存フィルタをマージする', () => {
    let s = withResults(createInitialState())
    s = appReducer(s, { type: 'SET_RESULT_FILTERS', payload: { nameFilter: 'coffee', sortDir: 'desc' } })
    expect(s.resultFilters.nameFilter).toBe('coffee')
    expect(s.resultFilters.sortDir).toBe('desc')
    // 指定のないキーは維持
    expect(s.resultFilters.typeFilter).toBe('all')
  })

  it('検索フォームのミラー導出（syncCategoryFilters）より後に適用するとフィルタ値が維持される', () => {
    let s = mapState()
    s = appReducer(s, { type: 'SET_SIMPLE_SEARCH', payload: { category: 'cafe', keyword: '', location: '', cuisine: '', purpose: '' } })
    // (URL復元順: 検索state → フィルタ) 結果がまだ空のためミラー導出はno-op
    s = appReducer(s, { type: 'SET_RESULT_FILTERS', payload: { nameFilter: 'コーヒー' } })
    s = withResults(s)
    // SET_RESULTSのミラー導出は purposeFilter のみ書き換える（catFilterはミラーしない）
    expect(s.resultFilters.catFilter).toEqual(null)
    expect(s.resultFilters.nameFilter).toBe('コーヒー')
  })
})

describe('SET_BBOX / bboxSource (Task 2)', () => {
  it('素のBBOX（検索由来）は bboxSource="search" として記録される', () => {
    let s = createInitialState()
    s = appReducer(s, { type: 'SET_BBOX', payload: { south: 34.7, west: 135.48, north: 34.71, east: 135.49 } })
    expect(s.bbox).toEqual({ south: 34.7, west: 135.48, north: 34.71, east: 135.49 })
    expect(s.bboxSource).toBe('search')
  })

  it('source="url" のpayloadは bbox本体からsourceを切り離し bboxSource="url" として記録される', () => {
    let s = createInitialState()
    s = appReducer(s, { type: 'SET_BBOX', payload: { south: 35.68, west: 139.75, north: 35.7, east: 139.78, source: 'url' } })
    expect(s.bbox).toEqual({ south: 35.68, west: 139.75, north: 35.7, east: 139.78 })
    expect(s.bbox).not.toHaveProperty('source')
    expect(s.bboxSource).toBe('url')
  })

  it('null payloadで bbox/bboxSource がクリアされる', () => {
    let s = createInitialState()
    s = appReducer(s, { type: 'SET_BBOX', payload: { south: 34.7, west: 135.48, north: 34.71, east: 135.49, source: 'url' } })
    s = appReducer(s, { type: 'SET_BBOX', payload: null })
    expect(s.bbox).toBeNull()
    expect(s.bboxSource).toBeNull()
  })

  it('初期stateでは bbox/bboxSource がnull', () => {
    const s = createInitialState()
    expect(s.bbox).toBeNull()
    expect(s.bboxSource).toBeNull()
  })
})

describe('SET_RESULT_KIND (#62)', () => {
  it('createInitialState では resultKind は null', () => {
    expect(createInitialState().resultKind).toBeNull()
  })

  it('SET_RESULT_KIND で結果種別を設定する', () => {
    let s = createInitialState()
    s = appReducer(s, { type: 'SET_RESULT_KIND', payload: 'barrier_free' })
    expect(s.resultKind).toBe('barrier_free')
    s = appReducer(s, { type: 'SET_RESULT_KIND', payload: 'poi' })
    expect(s.resultKind).toBe('poi')
  })

  it('CLEAR_RESULTS で resultKind が null にリセットされる', () => {
    let s = createInitialState()
    s = appReducer(s, { type: 'SET_RESULTS', payload: [{ type: 'way', id: 1, bf: {} }] })
    s = appReducer(s, { type: 'SET_RESULT_KIND', payload: 'barrier_free' })
    s = appReducer(s, { type: 'CLEAR_RESULTS' })
    expect(s.results).toEqual([])
    expect(s.resultKind).toBeNull()
  })
})

describe('SET_SCREEN (#80)', () => {
  it('有効な画面名を設定できる', () => {
    for (const s of ['top', 'list', 'memo', 'other']) {
      const state = appReducer(createInitialState(), { type: 'SET_SCREEN', payload: s })
      expect(state.screen).toBe(s)
    }
  })

  it('無効な値は無視される（状態は不変）', () => {
    const base = createInitialState()
    for (const bad of [undefined, null, '', 'xyz', 'form', 'FORM', 1]) {
      const state = appReducer(base, { type: 'SET_SCREEN', payload: bad })
      expect(state).toBe(base)
    }
  })

  it('他のフィールドには影響しない', () => {
    let s = createInitialState()
    s = appReducer(s, { type: 'SET_SIMPLE_SEARCH', payload: { category: 'cafe' } })
    s = appReducer(s, { type: 'SET_SCREEN', payload: 'memo' })
    expect(s.screen).toBe('memo')
    expect(s.simpleSearch.category).toBe('cafe')
    expect(s.resultFilters).toEqual(createInitialState().resultFilters)
  })
})
