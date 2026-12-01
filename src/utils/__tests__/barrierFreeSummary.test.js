/**
 * バリアフリー検索 — データの充実度集計（summarizeBarrierFree）のテスト
 *
 * - 歩道の tactile の yes / no / 未記録（unknown）の数え分け
 * - 延長の集計（totalLengthM / yesLengthM）
 * - roleOf によるノードの信号・縁石の数え分け
 * - 空・null・undefined 入力で全て 0
 */
import { describe, it, expect } from 'vitest'
import { summarizeBarrierFree } from '../barrierFreeSummary'

// toStandardResults（barrierFreeResults.js）の出力形状を模した標準結果の生成ヘルパ
// 既定の way は歩道（highway=footway）として扱う（#70 で歩道集計の対象は歩道・歩行者用通路のみ）
const way = (id, { tactile = null, lengthM = null, tags = { highway: 'footway' } } = {}) => ({
  id,
  type: 'way',
  tags,
  lat: 34.67,
  lon: 135.48,
  name: tags.name || null,
  osmId: `way/${id}`,
  bf: { kind: 'way', tactile, lengthM, kerb: null, hasSound: false, hasVibration: false, geometry: [] }
})

const node = (id, { tags = {}, hasSound = false, hasVibration = false } = {}) => ({
  id,
  type: 'node',
  tags,
  lat: 34.67,
  lon: 135.48,
  name: tags.name || null,
  osmId: `node/${id}`,
  bf: { kind: 'node', tactile: null, lengthM: null, kerb: null, hasSound, hasVibration, geometry: [135.48, 34.67] }
})

// (#70) 対応施設（車いす属性のある施設）の relation（geometry は center の1点）
const relation = (id, { tags = {} } = {}) => ({
  id,
  type: 'relation',
  tags,
  lat: 34.67,
  lon: 135.48,
  name: tags.name || null,
  osmId: `relation/${id}`,
  bf: { kind: 'relation', tactile: null, lengthM: null, kerb: null, hasSound: false, hasVibration: false, geometry: [135.48, 34.67] }
})

describe('summarizeBarrierFree: 歩道の tactile 数え分け', () => {
  it('yes / no / 未記録（null）を正しく分類し ways に含める', () => {
    const results = [
      way(1, { tactile: 'yes', tags: { highway: 'footway' } }),
      way(2, { tactile: 'yes', tags: { highway: 'footway' } }),
      way(3, { tactile: 'no', tags: { highway: 'footway' } }),
      way(4, { tactile: null, tags: { highway: 'footway' } }),
      way(5, { tactile: null, tags: { highway: 'path' } })
    ]
    const s = summarizeBarrierFree(results)
    expect(s.ways).toBe(5)
    expect(s.yes).toBe(2)
    expect(s.no).toBe(1)
    expect(s.unknown).toBe(2)
  })

  it('tactile が yes/no/null 以外の値でも未記録（unknown）に含める', () => {
    const results = [
      way(1, { tactile: 'maybe' }),
      way(2, { tactile: undefined }),
      way(3, { tactile: 'yes' })
    ]
    const s = summarizeBarrierFree(results)
    expect(s.ways).toBe(3)
    expect(s.yes).toBe(1)
    expect(s.no).toBe(0)
    expect(s.unknown).toBe(2)
  })

  it('node は歩道の集計に含めない', () => {
    const results = [
      way(1, { tactile: 'yes' }),
      node(2, { tags: { barrier: 'kerb' } }),
      node(3, { hasSound: true })
    ]
    const s = summarizeBarrierFree(results)
    expect(s.ways).toBe(1)
    expect(s.yes).toBe(1)
  })

  it('#70: トイレ・階段・エレベーター・駐車スペース・スロープの way は歩道の集計に入らない', () => {
    const results = [
      way(1, { tactile: 'yes', lengthM: 100, tags: { amenity: 'toilets' } }),
      way(2, { tactile: 'no', lengthM: 50, tags: { highway: 'steps' } }),
      way(3, { tactile: 'yes', lengthM: 30, tags: { highway: 'elevator' } }),
      way(4, { tactile: 'no', lengthM: 20, tags: { parking_space: 'disabled' } }),
      way(5, { tactile: 'yes', lengthM: 15, tags: { 'ramp:wheelchair': 'yes' } }),
      way(6, { tactile: 'yes', lengthM: 100, tags: { highway: 'footway' } }),
      way(7, { tactile: 'no', lengthM: 50, tags: { highway: 'path' } })
    ]
    const s = summarizeBarrierFree(results)
    // 歩道・歩行者用通路のみ: way6 (yes) + way7 (no)
    expect(s.ways).toBe(2)
    expect(s.yes).toBe(1)
    expect(s.no).toBe(1)
    expect(s.unknown).toBe(0)
    expect(s.totalLengthM).toBe(150) // 100 + 50
    expect(s.yesLengthM).toBe(100)
  })

  it('#70: highway タグがない way（車椅子属性の施設等）は歩道の集計に入らない', () => {
    const results = [way(1, { tactile: 'yes', lengthM: 100, tags: { wheelchair: 'yes' } })]
    const s = summarizeBarrierFree(results)
    expect(s.ways).toBe(0)
    expect(s.yes).toBe(0)
    expect(s.totalLengthM).toBe(0)
    expect(s.yesLengthM).toBe(0)
  })

  it('#70: path の way も従来どおり歩道の集計に入る', () => {
    const results = [
      way(1, { tactile: 'yes', lengthM: 120, tags: { highway: 'path' } }),
      way(2, { tactile: 'no', lengthM: 80, tags: { highway: 'path' } })
    ]
    const s = summarizeBarrierFree(results)
    expect(s.ways).toBe(2)
    expect(s.yes).toBe(1)
    expect(s.no).toBe(1)
    expect(s.totalLengthM).toBe(200)
    expect(s.yesLengthM).toBe(120)
  })
})

describe('summarizeBarrierFree: 延長の集計', () => {
  it('lengthM が数値の歩道のみ totalLengthM に合計する', () => {
    const results = [
      way(1, { tactile: 'yes', lengthM: 100 }),
      way(2, { tactile: 'no', lengthM: 50 }),
      way(3, { tactile: null, lengthM: 20 }),
      way(4, { tactile: 'yes', lengthM: null })  // 数値で無いので合計しない
    ]
    const s = summarizeBarrierFree(results)
    expect(s.totalLengthM).toBe(170)  // 100 + 50 + 20
    expect(s.yesLengthM).toBe(100)    // tactile 'yes' かつ数値: 100 のみ
  })

  it('tactile が yes の歩道の延長のみ yesLengthM に合計する', () => {
    const results = [
      way(1, { tactile: 'yes', lengthM: 120 }),
      way(2, { tactile: 'yes', lengthM: 80 }),
      way(3, { tactile: 'no', lengthM: 200 }),
      way(4, { tactile: null, lengthM: 300 })
    ]
    const s = summarizeBarrierFree(results)
    expect(s.totalLengthM).toBe(700)   // 120 + 80 + 200 + 300
    expect(s.yesLengthM).toBe(200)     // 120 + 80
  })

  it('lengthM が数値の歩道が無ければ延長は 0', () => {
    const results = [way(1, { tactile: 'yes', lengthM: null })]
    const s = summarizeBarrierFree(results)
    expect(s.totalLengthM).toBe(0)
    expect(s.yesLengthM).toBe(0)
  })
})

describe('summarizeBarrierFree: ノードの信号・縁石（roleOf による内訳）', () => {
  it('signal / kerb+signal を信号に、kerb / kerb+signal を縁石に数える', () => {
    const results = [
      node(1, { hasSound: true }),                                  // signal
      node(2, { hasVibration: true }),                              // signal
      node(3, { tags: { barrier: 'kerb' } }),                       // kerb
      node(4, { tags: { barrier: 'kerb' }, hasSound: true }),       // kerb+signal → 信号・縁石の両方
      node(5, { tags: { traffic_signals: 'yes' } })                 // other → どちらにも含まない
    ]
    const s = summarizeBarrierFree(results)
    expect(s.signals).toBe(3)   // node1(signal) + node2(signal) + node4(kerb+signal)
    expect(s.kerbs).toBe(2)     // node3(kerb) + node4(kerb+signal)
  })

  it('way はノードの信号・縁石の集計に含めない', () => {
    const results = [
      way(1, { tactile: 'yes' }),
      node(2, { hasSound: true })
    ]
    const s = summarizeBarrierFree(results)
    expect(s.signals).toBe(1)
    expect(s.kerbs).toBe(0)
  })
})

describe('summarizeBarrierFree: 空入力・不正入力', () => {
  it('空配列は全て 0 を返す', () => {
    const s = summarizeBarrierFree([])
    expect(s).toEqual({ ways: 0, yes: 0, no: 0, unknown: 0, totalLengthM: 0, yesLengthM: 0, signals: 0, kerbs: 0, facilityTotal: 0, facilityYes: 0, facilityLimited: 0, facilityNo: 0, facilityUnknown: 0 })
  })

  it('null / undefined は全て 0 を返す（エラーにならない）', () => {
    const expected = { ways: 0, yes: 0, no: 0, unknown: 0, totalLengthM: 0, yesLengthM: 0, signals: 0, kerbs: 0, facilityTotal: 0, facilityYes: 0, facilityLimited: 0, facilityNo: 0, facilityUnknown: 0 }
    expect(summarizeBarrierFree(null)).toEqual(expected)
    expect(summarizeBarrierFree(undefined)).toEqual(expected)
  })

  it('配列で無い値（文字列等）は全て 0 を返す', () => {
    const expected = { ways: 0, yes: 0, no: 0, unknown: 0, totalLengthM: 0, yesLengthM: 0, signals: 0, kerbs: 0, facilityTotal: 0, facilityYes: 0, facilityLimited: 0, facilityNo: 0, facilityUnknown: 0 }
    expect(summarizeBarrierFree('oops')).toEqual(expected)
  })

  it('bf フィールドが無い・null の要素は安全にスキップされる', () => {
    const results = [
      { id: 1, type: 'node', tags: { amenity: 'cafe' } },  // bf なし
      { id: 2, type: 'way', tags: {}, bf: null },
      way(3, { tactile: 'yes', lengthM: 40 })
    ]
    const s = summarizeBarrierFree(results)
    expect(s.ways).toBe(1)
    expect(s.yes).toBe(1)
    expect(s.totalLengthM).toBe(40)
  })
})

describe('summarizeBarrierFree: 対応施設の wheelchair 登録状況 (#70)', () => {
  const facility = (id, wheelchair) =>
    node(id, { tags: wheelchair != null ? { amenity: 'toilets', wheelchair } : { amenity: 'toilets' } })

  it('対応施設グループの wheelchair 状態を対応/条件付き/非対応/未登録で集計する', () => {
    const results = [
      facility(1, 'yes'),
      facility(2, 'yes'),
      facility(3, 'limited'),
      facility(4, 'no'),
      facility(5)
    ]
    const s = summarizeBarrierFree(results)
    expect(s.facilityTotal).toBe(5)
    expect(s.facilityYes).toBe(2)
    expect(s.facilityLimited).toBe(1)
    expect(s.facilityNo).toBe(1)
    expect(s.facilityUnknown).toBe(1)
  })

  it('designated は yes に帰結する', () => {
    const s = summarizeBarrierFree([facility(1, 'designated')])
    expect(s.facilityYes).toBe(1)
    expect(s.facilityUnknown).toBe(0)
  })

  it('設備・参考の要素は対応施設の集計に含めない', () => {
    const results = [
      node(1, { tags: { highway: 'elevator' } }), // 設備
      node(2, { tags: { highway: 'footway' } }),  // 参考
      node(3, { tags: { barrier: 'kerb' } }),     // 参考
      node(4, { tags: { amenity: 'toilets', wheelchair: 'yes' } }) // 対応施設
    ]
    const s = summarizeBarrierFree(results)
    expect(s.facilityTotal).toBe(1)
    expect(s.facilityYes).toBe(1)
  })

  it('bf なし（POI）の要素は対応施設の集計に含めない', () => {
    const s = summarizeBarrierFree([{ id: 1, type: 'node', tags: { amenity: 'cafe', wheelchair: 'yes' } }])
    expect(s.facilityTotal).toBe(0)
  })

  it('(#70) 車いす属性のある施設 relation も対応施設の集計に入る', () => {
    const results = [
      relation(1, { tags: { name: '駅前ビル', wheelchair: 'yes' } }),
      relation(2, { tags: { name: '商店街', wheelchair: 'no' } }),
      relation(3, { tags: { name: 'ビル' } })
    ]
    const s = summarizeBarrierFree(results)
    expect(s.facilityTotal).toBe(3)
    expect(s.facilityYes).toBe(1)
    expect(s.facilityNo).toBe(1)
    expect(s.facilityUnknown).toBe(1)
  })
})
