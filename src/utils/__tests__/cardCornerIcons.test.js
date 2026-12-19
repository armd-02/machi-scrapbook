import { describe, it, expect } from 'vitest'
import { cornerAmenityIcons, cornerAmenityChipIcons } from '../cardCornerIcons'

/**
 * (card-corner-icons) 施設カード右下の設備アイコン判定（純粋関数）
 * - 車椅子: yes/designated → 対応 / limited → 区別表示（一部）
 *   no・未登録（unknown）は出さない（design-p3: 「あり」だけを出す方針）
 * - Wi-Fi（internet_access）・電源（power_supply / socket 系）は「あり」のみ表示
 * - 各チップは色だけに頼らない意味文字（text）を持つ
 * - 並び順: 車椅子 → Wi-Fi → 電源
 */
describe('cornerAmenityIcons', () => {
  it('wheelchair=yes は車椅子アイコン（対応トーン・文字「対応」）を返す', () => {
    expect(cornerAmenityIcons({ wheelchair: 'yes' })).toEqual([
      { key: 'wheelchair', icon: '♿', label: '車椅子対応', text: '対応', tone: 'yes' },
    ])
  })

  it('wheelchair=designated も「対応」として same トーンで返す', () => {
    expect(cornerAmenityIcons({ wheelchair: 'designated' })).toEqual([
      { key: 'wheelchair', icon: '♿', label: '車椅子対応', text: '対応', tone: 'yes' },
    ])
  })

  it('wheelchair=limited は区別できるトーン（limited・文字「一部」）で返す', () => {
    expect(cornerAmenityIcons({ wheelchair: 'limited' })).toEqual([
      { key: 'wheelchair', icon: '♿', label: '車椅子一部対応（条件付き）', text: '一部', tone: 'limited' },
    ])
  })

  it('wheelchair=no は出さない（design-p3: 設備チップは「あり」だけを出す）', () => {
    expect(cornerAmenityIcons({ wheelchair: 'no' })).toEqual([])
  })

  it.each([
    ['未登録', {}],
    ['null タグ', null],
    ['undefined タグ', undefined],
    ['不明な値', { wheelchair: 'maybe' }],
  ])('車椅子の%sはアイコンを出さない（「不明」は出さない既存方針）', (_label, tags) => {
    expect(cornerAmenityIcons(tags)).toEqual([])
  })

  it('internet_access=wlan は Wi-Fi アイコンを返す（空文字は未登録扱い）', () => {
    expect(cornerAmenityIcons({ internet_access: 'wlan' })).toEqual([
      { key: 'wifi', icon: '📶', label: 'Wi-Fi対応', text: 'あり', tone: 'yes' },
    ])
    expect(cornerAmenityIcons({ internet_access: '' })).toEqual([])
    expect(cornerAmenityIcons({ internet_access: 'no' })).toEqual([])
    expect(cornerAmenityIcons({})).toEqual([])
  })

  it('power_supply=yes は電源アイコンを返す', () => {
    expect(cornerAmenityIcons({ power_supply: 'yes' })).toEqual([
      { key: 'power', icon: '⚡', label: '電源あり', text: 'あり', tone: 'yes' },
    ])
    expect(cornerAmenityIcons({ power_supply: 'no' })).toEqual([])
    expect(cornerAmenityIcons({})).toEqual([])
  })

  it('socket 系キー（no でない値）も電源ありとして判定する（powerWifi.js と同じ）', () => {
    const icons = cornerAmenityIcons({ 'socket:outlet': 'yes' })
    expect(icons).toContainEqual({ key: 'power', icon: '⚡', label: '電源あり', text: 'あり', tone: 'yes' })
  })

  it('並び順は 車椅子 → Wi-Fi → 電源', () => {
    const icons = cornerAmenityIcons({
      wheelchair: 'yes', internet_access: 'wlan', power_supply: 'yes',
    })
    expect(icons.map((it) => it.key)).toEqual(['wheelchair', 'wifi', 'power'])
  })
})

describe('cornerAmenityChipIcons（card-compact / design-fix-power-chip: 右下に ⚡＋📶＋♿ を並べる）', () => {
  it('車椅子＋Wi-Fi ありなら 📶（意味文字なし）を左隣に置き、右下の Wi-Fi チップは除く', () => {
    const icons = cornerAmenityIcons({ wheelchair: 'yes', internet_access: 'wlan' })
    const chips = cornerAmenityChipIcons(icons)
    expect(chips.map((it) => it.key)).toEqual(['wifi', 'wheelchair'])
    expect(chips[0]).toEqual({ key: 'wifi', icon: '📶', label: 'Wi-Fi対応', text: '', tone: 'yes' })
    // 車椅子チップは従来どおり（意味文字付き）
    expect(chips[1].text).toBe('対応')
  })

  it('車椅子がない場合は電源の右に Wi-Fi を置く', () => {
    const chips = cornerAmenityChipIcons(cornerAmenityIcons({ internet_access: 'wlan', power_supply: 'yes' }))
    expect(chips.map(it => it.key)).toEqual(['power', 'wifi'])
    expect(chips[1].text).toBe('')
  })

  it.each([undefined, 'no'])('Wi-Fi が %s の場合は表示しない', (internet_access) => {
    const icons = cornerAmenityIcons({ wheelchair: 'yes', internet_access })
    expect(cornerAmenityChipIcons(icons).map(it => it.key)).toEqual(['wheelchair'])
  })

  it('電源は Wi-Fi と車椅子の左に置く', () => {
    const icons = cornerAmenityIcons({ wheelchair: 'yes', internet_access: 'wlan', power_supply: 'yes' })
    expect(cornerAmenityChipIcons(icons).map(it => it.key)).toEqual(['power', 'wifi', 'wheelchair'])
  })
})
