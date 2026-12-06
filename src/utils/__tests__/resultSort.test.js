/**
 * resultSort.js のユニットテスト
 *
 * sortResultsDefault（検索結果のデフォルト並び「距離の近い順」）:
 * - 名前の有無に関係なく、bbox 中心から近い順に並べる
 * - 座標を持たない結果は最後に置く
 * - bbox が無い・不正なら元の順を保持
 * - 元配列を変更しない（新しい配列を返す）
 */
import { describe, it, expect } from 'vitest'
import { sortResultsDefault } from '../resultSort'

const BBOX = { south: 34.7, west: 135.5, north: 34.72, east: 135.52 }
// bbox 中心 = (34.71, 135.51)

const named = (id, name, lat, lon) => ({
  type: 'node',
  id,
  lat,
  lon,
  name,
  tags: { amenity: 'cafe', name }
})
const unnamed = (id, lat, lon) => ({
  type: 'way',
  id,
  lat,
  lon,
  tags: { highway: 'footway' }
})

describe('sortResultsDefault', () => {
  it('名前のない施設でも、近ければ名前のある施設より先に来る（距離のみで判定）', () => {
    const results = [
      named(2, '安満遺跡公園', 34.718, 135.515), // 約1.0km
      unnamed(1, 34.71, 135.51), // 中心（0km）だが名前のない施設
      unnamed(3, 34.719, 135.516) // 約1.14km
    ]
    const out = sortResultsDefault(results, BBOX)
    expect(out.map((r) => r.id)).toEqual([1, 2, 3])
  })

  it('名前あり同士では bbox 中心に近い方が先に来る', () => {
    const results = [
      named(1, '遠いカフェ', 34.719, 135.519), // 中心から遠い
      named(2, '近いカフェ', 34.71, 135.51) // 中心に近い
    ]
    const out = sortResultsDefault(results, BBOX)
    expect(out.map((r) => r.id)).toEqual([2, 1])
  })

  it('名前のない同士でも中心に近い方が先に来る', () => {
    const results = [
      unnamed(1, 34.719, 135.519), // 遠い
      unnamed(2, 34.71, 135.51) // 近い
    ]
    const out = sortResultsDefault(results, BBOX)
    expect(out.map((r) => r.id)).toEqual([2, 1])
  })

  it('座標を持たない結果は最後に置く', () => {
    const noCoordNamed = { type: 'relation', id: 1, lat: null, lon: null, name: '名前ありだが座標なし', tags: { name: '名前ありだが座標なし' } }
    const results = [
      noCoordNamed,
      named(2, '近いカフェ', 34.71, 135.51),
      named(3, '遠いカフェ', 34.719, 135.519)
    ]
    const out = sortResultsDefault(results, BBOX)
    expect(out.map((r) => r.id)).toEqual([2, 3, 1])
  })

  it('座標なし同士は元の順を維持する（安定ソート）', () => {
    const mk = (id, name) => ({ type: 'node', id, lat: null, lon: null, name, tags: { name } })
    const out = sortResultsDefault([mk(1, 'A'), mk(2, 'B')], BBOX)
    expect(out.map((r) => r.id)).toEqual([1, 2])
  })

  it('name:ja のみの施設も距離だけで判定する', () => {
    const jaOnly = { type: 'node', id: 1, lat: 34.71, lon: 135.51, tags: { amenity: 'cafe', 'name:ja': '日本語名' } }
    const results = [unnamed(2, 34.719, 135.519), jaOnly]
    const out = sortResultsDefault(results, BBOX)
    expect(out.map((r) => r.id)).toEqual([1, 2])
  })

  it('データ側のセンチネル（名称なし）の施設も距離だけで判定する', () => {
    const sentinel = { type: 'node', id: 1, lat: 34.71, lon: 135.51, name: '名称なし', tags: { amenity: 'cafe', name: '名称なし' } }
    const results = [sentinel, named(2, 'カフェ', 34.719, 135.519)]
    const out = sortResultsDefault(results, BBOX)
    // センチネルは中心（0km）にあるので、名前のある遠いカフェより先に来る
    expect(out.map((r) => r.id)).toEqual([1, 2])
  })

  it('種別名で表示される名前のない施設も距離だけで判定する', () => {
    // 名前の無いカフェは表示上「カフェ」（種別名）になるが、並びは距離のみ
    const unnamedCafe = { type: 'node', id: 1, lat: 34.71, lon: 135.51, tags: { amenity: 'cafe' } }
    const results = [unnamedCafe, named(2, '遠いカフェ', 34.719, 135.519)]
    const out = sortResultsDefault(results, BBOX)
    expect(out.map((r) => r.id)).toEqual([1, 2])
  })

  it('bbox が無い・不正な場合は元の順を保持する', () => {
    const results = [unnamed(1, 34.719, 135.519), named(2, 'カフェ', 34.71, 135.51)]
    expect(sortResultsDefault(results, null).map((r) => r.id)).toEqual([1, 2])
    expect(sortResultsDefault(results, { south: 'x' }).map((r) => r.id)).toEqual([1, 2])
  })

  it('空配列・単一要素・非配列はそのまま返す', () => {
    expect(sortResultsDefault([], BBOX)).toEqual([])
    const single = [named(1, 'カフェ', 34.71, 135.51)]
    expect(sortResultsDefault(single, BBOX)).toEqual(single)
    expect(sortResultsDefault(null, BBOX)).toEqual([])
  })

  it('元配列を変更しない（新しい配列を返す）', () => {
    const results = [unnamed(1, 34.719, 135.519), named(2, 'カフェ', 34.71, 135.51)]
    const before = results.map((r) => r.id)
    sortResultsDefault(results, BBOX)
    expect(results.map((r) => r.id)).toEqual(before)
  })

  it('center（自治体の代表点）がある場合は中心点から近い順に並べる（bbox中心より優先）', () => {
    // bbox中心は (34.71, 135.51) だが、center は (34.719, 135.519)（別点）
    const bbox = { ...BBOX, center: { lat: 34.719, lon: 135.519 } }
    const results = [
      named(1, 'centerに近いカフェ', 34.719, 135.519), // center に一致（0km）
      named(2, 'bbox中心に近いカフェ', 34.71, 135.51) // bbox中心に一致
    ]
    const out = sortResultsDefault(results, bbox)
    // center を優先するので id 1（centerに近し）が先。bbox中心を優先なら [2, 1]
    expect(out.map((r) => r.id)).toEqual([1, 2])
  })
})
