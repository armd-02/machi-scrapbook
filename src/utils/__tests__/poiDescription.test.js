import { describe, it, expect } from 'vitest'
import { buildPoiDescription } from '../poiDescription'

// ===== 施設POI =====

describe('buildPoiDescription — 施設POI', () => {
  it('未登録項目は省く', () => {
    const poi = {
      type: 'node', id: 456,
      name: '名前のない公園',
      tags: { leisure: 'park', name: '名前のない公園' },
      lat: 34.7, lon: 135.6
    }
    const desc = buildPoiDescription(poi)
    // 住所・営業時間・電話・Web・バリアフリー いずれもない
    expect(desc.items).toEqual([])
    expect(desc.name).toBe('名前のない公園')
  })

  it('contact:phone にも対応する', () => {
    const poi = {
      type: 'node', id: 1,
      tags: { amenity: 'cafe', 'contact:phone': '090-1234-5678' },
      lat: 34.6, lon: 135.5
    }
    const desc = buildPoiDescription(poi)
    const phone = desc.items.find((it) => it.icon === '📞')
    expect(phone).toEqual({ icon: '📞', text: '090-1234-5678' })
  })

  it('非http(s)のwebsiteは含まれない', () => {
    const poi = {
      type: 'node', id: 2,
      tags: { amenity: 'cafe', website: 'ftp://example.com' },
      lat: 34.6, lon: 135.5
    }
    const desc = buildPoiDescription(poi)
    const web = desc.items.find((it) => it.icon === '🔗')
    expect(web).toBeUndefined()
  })
})

// ===== バリアフリーPOI =====

describe('buildPoiDescription — バリアフリーPOI', () => {
  it('点字ブロック未登録（null）は出力しない', () => {
    const poi = {
      type: 'way', id: 102,
      name: null,
      tags: { highway: 'footway' },
      lat: 34.6, lon: 135.5,
      bf: { kind: 'way', tactile: null, lengthM: null, kerb: null, hasSound: false, hasVibration: false }
    }
    const desc = buildPoiDescription(poi)
    // items が空（点字ブロックも長さも無し）
    expect(desc.items).toEqual([])
  })
})

// ===== 共通 =====

describe('buildPoiDescription — 共通', () => {
  it('null を渡すと null を返す', () => {
    expect(buildPoiDescription(null)).toBeNull()
  })

  it('OSMリンクが常に含まれる', () => {
    const poi = { type: 'node', id: 42, tags: { amenity: 'toilets' }, lat: 34.6, lon: 135.5 }
    const desc = buildPoiDescription(poi)
    expect(desc.osmUrl).toBe('https://www.openstreetmap.org/node/42')
  })
})
