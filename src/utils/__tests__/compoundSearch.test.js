import { describe, expect, it } from 'vitest'
import { compoundCriteria, splitCompoundSearch, shouldResolveCompoundPlaceFirst } from '../compoundSearch'
import { buildNameSearchQuery } from '../geo'
import { haversineKm } from '../nearbyCandidates'

const stations = [
  { name: '高槻', lat: 34.85162, lon: 135.61767 },
  { name: '高槻市', lat: 34.84986, lon: 135.62325 },
  { name: '日本橋', lat: 34.66, lon: 135.5 },
  { name: '日本橋', lat: 35.68, lon: 139.77 },
  { name: '日本橋', lat: 35.681, lon: 139.771 }
]
const cities = [{ name: '高槻市', osmId: 357873, bbox: { south: 34.78, north: 34.97, west: 135.55, east: 135.67 } }]
const split = input => splitCompoundSearch(input, stations, cities)
const query = input => compoundCriteria(split(input)[0]).query

describe('場所と施設の複合検索', () => {
  it('駅の前後どちらでも全角空白や英字の表記ゆれを吸収する', () => {
    const expected = query('東横イン 高槻駅')
    expect(expected).toContain('東横INN|東横イン')
    expect(query('JR高槻駅　東横ｉｎｎ')).toBe(expected)
    expect(query('Toyoko Inn 高槻駅')).toBe(expected)
    expect(buildNameSearchQuery('東横INN')).toContain('東横イン')
  })
  it('自治体と同名の駅を区別し、種類と料理条件を使う', () => {
    expect(query('高槻市 図書館')).toContain('area:3600357873')
    expect(query('高槻市 図書館')).toContain('library')
    expect(query('高槻市駅 カフェ')).toContain('around:500,34.84986')
    expect(query('高槻 ラーメン')).toContain('cuisine=ramen')
    expect(query('コンビニ 高槻駅')).toContain('convenience')
  })
  it('駅の範囲は検索半径の円で保持し、OSM areaには矩形を付けない', () => {
    const target = split('高槻市駅 カフェ')[0]
    const { searchArea } = compoundCriteria(target)
    const [ring] = searchArea.coordinates
    expect(ring.at(-1)).toEqual(ring[0])
    for (const [lon, lat] of ring) {
      expect(haversineKm(target.lat, target.lon, lat, lon) * 1000).toBeCloseTo(target.radius)
    }
    expect(compoundCriteria(split('高槻市 図書館')[0]).searchArea).toBeNull()
  })

  it('駅のbboxに around メタデータを付与する（オーバーレイが円で描画される）', () => {
    // 検索タブのオーバーレイ（bboxToOverlayGeoJSON）が矩形ではなく半径の円を
    // 描くための情報。maxRadiusM は付けない（useSearchの2段階拡張を発火させない）
    const target = split('高槻市駅 カフェ')[0]
    const { bbox } = compoundCriteria(target)
    expect(bbox.around).toEqual({ radiusM: 500, lat: target.lat, lon: target.lon })
    // 半径変更（1kmに広げる）でも radiusM が追従する
    const widened = compoundCriteria({ ...target, radius: 1000 })
    expect(widened.bbox.around).toEqual({ radiusM: 1000, lat: target.lat, lon: target.lon })
    // 自治体は around なし（従来どおり矩形）
    const muni = compoundCriteria(split('高槻市 図書館')[0])
    expect(muni.bbox.around).toBeUndefined()
  })

  it('同名駅の候補に検索語を保持し、単語だけなら通常検索に戻す', () => {
    expect(split('日本橋 スタバ').map(item => item.term)).toEqual(['スタバ', 'スタバ'])
    expect(split('高槻駅')).toBeNull()
    expect(split('Side Trip')).toBeNull()
  })
  it('自治体に続く不明な語は先に地名として調べ、既知の種別や駅の複合検索は維持する', () => {
    expect(shouldResolveCompoundPlaceFirst(split('高槻市 母島'))).toBe(true)
    expect(shouldResolveCompoundPlaceFirst(split('高槻市 図書館'))).toBe(false)
    expect(shouldResolveCompoundPlaceFirst(split('高槻駅 スタバ'))).toBe(false)
  })
})
