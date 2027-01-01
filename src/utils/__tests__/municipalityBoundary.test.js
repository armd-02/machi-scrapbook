import { describe, it, expect, vi } from 'vitest'
import { pointInMunicipality, filterByMunicipality, loadMunicipalityBoundary } from '../municipalityBoundary'

const boundary = { features: [{ geometry: { type: 'MultiPolygon', coordinates: [
  [[[0,0],[4,0],[4,4],[0,4],[0,0]], [[1,1],[2,1],[2,2],[1,2],[1,1]]],
  [[[6,0],[7,0],[7,1],[6,1],[6,0]]]
] } }] }
describe('municipality boundaries', () => {
  it('includes islands and boundary points, excludes holes and outside', () => {
    expect(pointInMunicipality([0, 3], boundary)).toBe(true)
    expect(pointInMunicipality([1.5, 1.5], boundary)).toBe(false)
    expect(pointInMunicipality([6.5, 0.5], boundary)).toBe(true)
    expect(pointInMunicipality([5, 3], boundary)).toBe(false)
  })
  it('filters points and includes crossing barrier-free ways', () => {
    const rows = [{ type: 'node', lon: 3, lat: 3 }, { type: 'node', lon: 5, lat: 3 }, { type: 'way', bf: { geometry: [[-1, 3], [5, 3]] } }]
    expect(filterByMunicipality(rows, boundary)).toEqual([rows[0], rows[2]])
  })
  it('rejects missing or mismatched codes', async () => {
    await expect(loadMunicipalityBoundary('')).rejects.toThrow('コード')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ features: [{ properties: { code: '12345' }, geometry: { type: 'Polygon' } }] }) }))
    await expect(loadMunicipalityBoundary('54321')).rejects.toThrow('一致しません')
    vi.unstubAllGlobals()
  })
})
