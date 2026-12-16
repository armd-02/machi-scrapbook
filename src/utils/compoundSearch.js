import { haversineKm } from './nearbyCandidates'
import { CATEGORIES, CUISINES } from '../data/categories'
import { exactMatchMunicipalities, municipalityToCandidate } from './municipalities'
import { matchStationCandidatesExact } from './stationCandidates'
import { squareBboxAround, namePattern, searchAreaGeometry } from './geo'
import { buildScopedPoiBody } from './overpass'

export function splitCompoundSearch(input, stations, municipalities) {
  const words = input.trim().split(/\s+/)
  if (words.length < 2) return null

  // 明示された駅名・自治体名を、駅名と同じ読みの店名より優先する。
  const ends = [0, words.length - 1]
  const explicit = index => /[駅市区町村]$/.test(words[index])
  if (explicit(ends[1]) && !explicit(0)) ends.reverse()
  for (const index of ends) {
    const place = words[index]
    const term = words.filter((_, i) => i !== index).join(' ')
    const cities = exactMatchMunicipalities(municipalities, place)
    if (cities.length) {
      return cities.map(city => ({
        ...municipalityToCandidate(city), term, areaId: city.osmId, place
      }))
    }
    // 乗換駅など、近接する同名の駅ノードは一つの候補として扱う。
    const matches = []
    for (const station of matchStationCandidatesExact(stations, place)) {
      const nearby = matches.some(other =>
        haversineKm(station.lat, station.lon, other.lat, other.lon) <= 0.5)
      if (!nearby) matches.push(station)
    }
    if (!matches.length) continue
    return matches.map(station => {
      const name = station.name.replace(/駅$/, '') + '駅'
      // 駅ファイルには住所がないため、同名の場合のみ自治体の範囲で補う。
      const city = matches.length > 1 && municipalities.find(({ bbox }) => bbox &&
        station.lat >= bbox.south && station.lat <= bbox.north &&
        station.lon >= bbox.west && station.lon <= bbox.east)
      const region = city ? city.prefecture + city.name : ''
      const detail = matches.length > 1 ? region || [station.lat, station.lon].join(', ') : ''
      return {
        ...station, term, place: name, radius: 500,
        label: detail ? name + '（' + detail + '）' : name
      }
    })
  }
  return null
}

export function compoundCriteria(target) {
  const { lat, lon, radius, term, areaId } = target
  // (around 検索) 駅の半径指定は around メタデータを付与する。
  // 検索タブのオーバーレイ（MapView の bboxToOverlayGeoJSON）が矩形ではなく
  // 半径の円を描くための情報。maxRadiusM を付けないことで useSearch の
  // 2段階拡張は発火しない（複合検索は半径内の単一クエリのため）。
  const bbox = radius
    ? {
        ...squareBboxAround(target, 2 * radius / 1000),
        around: { radiusM: radius, lat, lon },
        source: 'geocode'
      }
    : { ...target.boundingbox, center: { lat, lon }, source: 'municipality' }
  const bounds = [bbox.south, bbox.west, bbox.north, bbox.east].join(',')
  const scope = radius ? `around:${radius},${lat},${lon}`
    : Number.isSafeInteger(areaId) && areaId > 0 ? `area:${3600000000 + areaId}` : bounds

  const category = CATEGORIES.find(item => item.label === term)
  const cuisine = CUISINES.find(item => item.label === term)
  let body
  if (term === 'コンビニ') {
    body = `nwr["shop"="convenience"](${scope});`
  } else if (category || cuisine) {
    body = buildScopedPoiBody(scope, category?.id ?? 'food_drink', cuisine?.value)
  } else {
    const pattern = namePattern(term)
    body = `nwr[~"^(name|name:ja|brand|brand:ja|brand:en|alt_name)$"~"${pattern}",i](${scope});`
  }
  const searchArea = scope.startsWith('area:') ? null : searchAreaGeometry(bbox, radius ? target : null)
  return { bbox, compound: target, searchArea, query: `[out:json][timeout:25];(\n${body}\n);out body bb center;` }
}
