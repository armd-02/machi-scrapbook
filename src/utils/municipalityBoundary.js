/** Load the OSM municipality boundary corresponding to a five-digit code. */
export async function loadMunicipalityBoundary(code, signal) {
  if (!/^\d{5}$/.test(code)) throw new Error('この自治体の境界データに対応する自治体コードがありません。')
  const response = await fetch(`${import.meta.env.BASE_URL}data/boundaries/${code}.geojson`, { signal })
  if (!response.ok) throw new Error(`自治体コード ${code} の境界データを取得できませんでした。`)
  const data = await response.json()
  if (!Array.isArray(data.features) || !data.features.length || data.features.some(f => f.properties?.code !== code || !['Polygon', 'MultiPolygon'].includes(f.geometry?.type))) {
    throw new Error(`自治体コード ${code} の境界データが不正または一致しません。`)
  }
  return data
}

export function municipalityBoundaryGeometry(boundary) {
  const polygons = boundary.features.flatMap(({ geometry }) =>
    geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates
  )
  return { type: 'MultiPolygon', coordinates: polygons }
}

/** 離れた区域ごとの取得範囲。穴は外周の範囲に含まれる。 */
export function municipalityBoundaryBboxes(boundary) {
  return municipalityBoundaryGeometry(boundary).coordinates.map(rings => {
    let south = Infinity, west = Infinity, north = -Infinity, east = -Infinity
    for (const [lon, lat] of rings[0]) {
      west = Math.min(west, lon); east = Math.max(east, lon)
      south = Math.min(south, lat); north = Math.max(north, lat)
    }
    return { south, west, north, east }
  })
}

function pointOnSegment(p, a, b) {
  const cross = (p[0] - a[0]) * (b[1] - a[1]) - (p[1] - a[1]) * (b[0] - a[0])
  return Math.abs(cross) < 1e-12 && p[0] >= Math.min(a[0], b[0]) - 1e-12 && p[0] <= Math.max(a[0], b[0]) + 1e-12 && p[1] >= Math.min(a[1], b[1]) - 1e-12 && p[1] <= Math.max(a[1], b[1]) + 1e-12
}
function ringContains(p, ring) {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[j], b = ring[i]
    if (pointOnSegment(p, a, b)) return 2
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside
  }
  return inside ? 1 : 0
}
function polygonContains(point, rings) {
  const outer = ringContains(point, rings[0])
  if (!outer) return false
  if (outer === 2) return true
  return !rings.slice(1).some(ring => ringContains(point, ring) === 1)
}
export function pointInMunicipality(point, boundary) {
  return boundary.features.some(({ geometry }) => {
    const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates
    return polygons.some(rings => polygonContains(point, rings))
  })
}
function intersects(a, b, c, d) {
  const cross = (p, q, r) => (q[0]-p[0])*(r[1]-p[1])-(q[1]-p[1])*(r[0]-p[0])
  const x = cross(a,b,c), y = cross(a,b,d), z = cross(c,d,a), w = cross(c,d,b)
  return (x === 0 && pointOnSegment(c,a,b)) || (y === 0 && pointOnSegment(d,a,b)) || (z === 0 && pointOnSegment(a,c,d)) || (w === 0 && pointOnSegment(b,c,d)) || ((x > 0) !== (y > 0) && (z > 0) !== (w > 0))
}
export function filterByMunicipality(results, boundary) {
  return results.filter(r => {
    const line = r.bf?.geometry
    if (r.type !== 'relation' && Array.isArray(line) && line.length) {
      if (line.some(p => pointInMunicipality(p, boundary))) return true
      for (const { geometry } of boundary.features) {
        const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates
        for (const rings of polygons) for (const ring of rings) for (let j = 1; j < ring.length; j++) for (let i = 1; i < line.length; i++) {
          if (intersects(line[i-1], line[i], ring[j-1], ring[j])) return true
        }
      }
      return false
    }
    return Number.isFinite(r.lon) && Number.isFinite(r.lat) && pointInMunicipality([r.lon, r.lat], boundary)
  })
}
