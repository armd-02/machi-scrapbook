import { describe, it, expect } from 'vitest'
import { parseAccessibility, wheelchairBadge, toneOf, pickLocalized, parseBarrierFreeMeasurements, wheelchairState, wheelchairStateLabel, WHEELCHAIR_STATE_CLASSES } from '../accessibility'

/**
 * (#61) バリアフリータグ解釈のテスト
 * wheelchair（yes/no/limited/designated/生値）+ 補足説明の地域言語優先 +
 * トイレ・駐車・エレベーター・点字ブロック・ヒアリングループ・ベビーカー
 */

describe('toneOf', () => {
  it.each([
    ['yes', 'yes'], ['full', 'yes'],
    ['no', 'no'], ['none', 'no'],
    ['limited', 'limited'], ['partial', 'limited'],
    ['designated', 'designated'],
    ['weird-value', 'unknown']
  ])('%s → %s', (value, expected) => {
    expect(toneOf(value)).toBe(expected)
  })
})

describe('pickLocalized', () => {
  it(':ja が最優先', () => {
    expect(pickLocalized({ 'wheelchair:description': '3 rooms', 'wheelchair:description:ja': '車椅子対応3室' }, 'wheelchair:description'))
      .toBe('車椅子対応3室')
  })
  it(':ja がなければ本体キー', () => {
    expect(pickLocalized({ 'wheelchair:description': '3 rooms' }, 'wheelchair:description'))
      .toBe('3 rooms')
  })
  it('本体がなければ :en', () => {
    expect(pickLocalized({ 'wheelchair:description:en': '3 rooms' }, 'wheelchair:description'))
      .toBe('3 rooms')
  })
  it('何もなければ空文字', () => {
    expect(pickLocalized({}, 'wheelchair:description')).toBe('')
    expect(pickLocalized(null, 'wheelchair:description')).toBe('')
  })
})

describe('parseAccessibility', () => {
  it('タグがなければ空配列', () => {
    expect(parseAccessibility(null)).toEqual([])
    expect(parseAccessibility({})).toEqual([])
  })

  it('未定義の生値はそのまま表示（unknownトーン）', () => {
    const [wc] = parseAccessibility({ wheelchair: 'permissive' })
    expect(wc.status).toBe('permissive')
    expect(wc.tone).toBe('unknown')
  })

  it('wheelchair:description は :ja 優先でnoteに入る', () => {
    const [wc] = parseAccessibility({
      wheelchair: 'limited',
      'wheelchair:description': 'there are steps, but ramp available on request',
      'wheelchair:description:ja': '階段があるが、段差坂を事前連絡で用意可'
    })
    expect(wc.note).toBe('階段があるが、段差坂を事前連絡で用意可')
  })

})

describe('wheelchairBadge', () => {
  it('wheelchairタグがなければnull', () => {
    expect(wheelchairBadge(null)).toBeNull()
    expect(wheelchairBadge({})).toBeNull()
    expect(wheelchairBadge({ amenity: 'cafe' })).toBeNull()
  })

  it.each([
    ['yes', '車椅子対応', 'emerald'],
    ['no', '車椅子非対応', 'rose'],
    ['limited', '車椅子一部対応', 'amber'],
    ['designated', '車椅子専用スペースあり', 'sky']
  ])('wheelchair=%s → %s', (value, text, color) => {
    const badge = wheelchairBadge({ wheelchair: value })
    expect(badge.text).toBe(text)
    expect(badge.cls).toContain(color)
  })

  it('未定義値は生値をそのまま使う', () => {
    const badge = wheelchairBadge({ wheelchair: 'permissive' })
    expect(badge.text).toBe('♿ permissive')
  })
})

describe('wheelchairState (#70)', () => {
  it.each([
    ['yes', 'yes'],
    ['designated', 'yes'],
    ['limited', 'limited'],
    ['no', 'no'],
    [null, 'unknown'],
    [undefined, 'unknown'],
    ['weird-value', 'unknown']
  ])('tags=%s → %s', (value, expected) => {
    expect(wheelchairState({ wheelchair: value })).toBe(expected)
  })

  it('タグがなければ unknown', () => {
    expect(wheelchairState(null)).toBe('unknown')
    expect(wheelchairState({})).toBe('unknown')
    expect(wheelchairState({ amenity: 'cafe' })).toBe('unknown')
  })

  it.each([
    ['yes', '対応（登録情報）'],
    ['limited', '条件付き'],
    ['no', '非対応（登録情報）'],
    ['unknown', '不明']
  ])('wheelchairState=%s → %s', (state, label) => {
    expect(wheelchairStateLabel({ wheelchair: state === 'unknown' ? null : state })).toBe(label)
  })

  it('WHEELCHAIR_STATE_CLASSES は各状態に色付きクラスを持つ', () => {
    expect(Object.keys(WHEELCHAIR_STATE_CLASSES).sort()).toEqual(['limited', 'no', 'unknown', 'yes'])
    expect(WHEELCHAIR_STATE_CLASSES.yes).toContain('emerald')
    expect(WHEELCHAIR_STATE_CLASSES.limited).toContain('amber')
    expect(WHEELCHAIR_STATE_CLASSES.no).toContain('rose')
    expect(WHEELCHAIR_STATE_CLASSES.unknown).toContain('slate')
  })
})

describe('parseBarrierFreeMeasurements', () => {
  it('数値タグがなければ空配列', () => {
    expect(parseBarrierFreeMeasurements(null)).toEqual([])
    expect(parseBarrierFreeMeasurements({})).toEqual([])
    expect(parseBarrierFreeMeasurements({ amenity: 'cafe' })).toEqual([])
  })

  it('幅（width）は m を付けて数値表示', () => {
    expect(parseBarrierFreeMeasurements({ width: '3' })).toEqual([
      { key: 'width', label: '幅', value: '3 m' }
    ])
  })

  it('幅が数値らしくない値はそのまま表示', () => {
    expect(parseBarrierFreeMeasurements({ width: 'wide' })).toEqual([
      { key: 'width', label: '幅', value: 'wide' }
    ])
  })

  it('勾配・平滑度・路面はそれぞれ表示', () => {
    expect(parseBarrierFreeMeasurements({ incline: '1:20', smoothness: 'smooth', surface: 'concrete' })).toEqual([
      { key: 'incline', label: '勾配', value: '1:20' },
      { key: 'smoothness', label: '平滑度', value: 'smooth' },
      { key: 'surface', label: '路面', value: 'concrete' }
    ])
  })

  it('登録済み項目のみ（未登録は含まない・順序は幅→勾配→平滑度→路面）', () => {
    expect(parseBarrierFreeMeasurements({ surface: 'asphalt' })).toEqual([
      { key: 'surface', label: '路面', value: 'asphalt' }
    ])
    expect(parseBarrierFreeMeasurements({ width: '2.5', incline: '1:10' })).toEqual([
      { key: 'width', label: '幅', value: '2.5 m' },
      { key: 'incline', label: '勾配', value: '1:10' }
    ])
  })

  it('空文字のタグは含めない', () => {
    expect(parseBarrierFreeMeasurements({ width: '', incline: '', smoothness: '', surface: '' })).toEqual([])
  })
})
