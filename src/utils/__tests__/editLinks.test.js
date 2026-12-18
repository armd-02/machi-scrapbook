import { describe, it, expect } from 'vitest'
import { buildOsmElementUrl, buildOsmViewportUrl } from '../editLinks'

describe('buildOsmElementUrl', () => {
  it('buildOsmElementUrl は要素ページURL', () => {
    expect(buildOsmElementUrl({ type: 'node', id: 1001 })).toBe(
      'https://www.openstreetmap.org/node/1001'
    )
  })
})

describe('buildOsmViewportUrl', () => {
  it.each([
    [null, '/'],
    ['node/50', '/node/50'],
    ['way/51', '/way/51'],
  ])('中心座標とズームを保持し、選択 %s をURLに含める', (key, path) => {
    expect(buildOsmViewportUrl({ lat: 34.85, lon: 135.5, zoom: 16.8 }, key))
      .toBe(`https://www.openstreetmap.org${path}#map=17/34.8500000/135.5000000`)
  })
})
