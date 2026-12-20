import { describe, it, expect } from 'vitest'
import { cornerAmenityIcons, cornerAmenityChipIcons, cornerWikiChip, cornerSiteChip } from '../cardCornerIcons'

/**
 * (card-corner-icons) 施設カード右下の設備アイコン判定（純粋関数）
 * - 車椅子: yes/designated → 対応 / limited → 区別表示（一部）
 *   no・未登録（unknown）は出さない（design-p3: 「あり」だけを出す方針）
 * - Wi-Fi（internet_access）: あり→「有」（yes トーン）／なし→「無」（no トーン）。
 *   未登録（unknown）は出さない（design-fix-chip-labels）
 * - 電源（power_supply / socket 系）は「あり」のみ表示
 * - Wi-Fi の icon は null（design-fix-wifi-icon: 表示側が SVG マークを描く）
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

  it('internet_access=wlan は Wi-Fi アイコン（文字「有」）を返す（空文字は未登録扱い）', () => {
    // design-fix-wifi-icon: icon は null（表示側が Wi-Fi の定番マーク SVG を描く）
    // design-fix-chip-labels: ありの文字は「有」
    expect(cornerAmenityIcons({ internet_access: 'wlan' })).toEqual([
      { key: 'wifi', icon: null, label: 'Wi-Fi対応', text: '有', tone: 'yes' },
    ])
    expect(cornerAmenityIcons({ internet_access: '' })).toEqual([])
    expect(cornerAmenityIcons({})).toEqual([])
  })

  it('internet_access=no は Wi-Fi アイコン（文字「無」・no トーン）を返す（design-fix-chip-labels）', () => {
    expect(cornerAmenityIcons({ internet_access: 'no' })).toEqual([
      { key: 'wifi', icon: null, label: 'Wi-Fiなし', text: '無', tone: 'no' },
    ])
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

describe('cornerAmenityChipIcons（card-compact / design-fix-power-chip: 右下に ⚡＋Wi-Fiマーク＋♿ を並べる）', () => {
  it('車椅子＋Wi-Fi ありなら Wi-Fi チップ（文字「有」）を左隣に置き、右下の Wi-Fi チップは除く', () => {
    const icons = cornerAmenityIcons({ wheelchair: 'yes', internet_access: 'wlan' })
    const chips = cornerAmenityChipIcons(icons)
    expect(chips.map((it) => it.key)).toEqual(['wifi', 'wheelchair'])
    // (design-fix-chip-labels) compact でも Wi-Fi は意味文字（有／無）を付ける
    expect(chips[0]).toEqual({ key: 'wifi', icon: null, label: 'Wi-Fi対応', text: '有', tone: 'yes' })
    // 車椅子チップは従来どおり（意味文字付き）
    expect(chips[1].text).toBe('対応')
  })

  it('車椅子がない場合は電源の右に Wi-Fi を置く', () => {
    const chips = cornerAmenityChipIcons(cornerAmenityIcons({ internet_access: 'wlan', power_supply: 'yes' }))
    expect(chips.map(it => it.key)).toEqual(['power', 'wifi'])
    expect(chips[1].text).toBe('有')
  })

  it('Wi-Fi が未登録（undefined）の場合は出さないが、no の場合は「無」チップが出る（design-fix-chip-labels）', () => {
    const unknown = cornerAmenityChipIcons(cornerAmenityIcons({ wheelchair: 'yes', internet_access: undefined }))
    expect(unknown.map(it => it.key)).toEqual(['wheelchair'])
    const no = cornerAmenityChipIcons(cornerAmenityIcons({ wheelchair: 'yes', internet_access: 'no' }))
    expect(no.map(it => it.key)).toEqual(['wifi', 'wheelchair'])
    expect(no[0]).toEqual({ key: 'wifi', icon: null, label: 'Wi-Fiなし', text: '無', tone: 'no' })
  })

  it('電源は Wi-Fi と車椅子の左に置く', () => {
    const icons = cornerAmenityIcons({ wheelchair: 'yes', internet_access: 'wlan', power_supply: 'yes' })
    expect(cornerAmenityChipIcons(icons).map(it => it.key)).toEqual(['power', 'wifi', 'wheelchair'])
  })
})

// (design-fix-wiki-chip-row) Wikipedia「Wiki」文字チップ（車椅子チップの隣・
// チップ列末尾に横並びで置く用）の純粋関数
describe('cornerWikiChip（design-fix-wiki-chip-row: 「Wiki」文字チップ）', () => {
  it('wikipedia タグがあれば「Wiki」文字チップ（記事URLつき）を返す', () => {
    expect(cornerWikiChip({ wikipedia: 'ja:清水寺' })).toEqual({
      key: 'wiki',
      text: 'Wiki',
      label: 'Wikipediaで読む',
      href: 'https://ja.wikipedia.org/wiki/%E6%B8%85%E6%B0%B4%E5%AF%BA',
    })
  })

  it('言語コードなしのタグは日本語版として扱う', () => {
    const chip = cornerWikiChip({ wikipedia: 'Test' })
    expect(chip.href).toBe('https://ja.wikipedia.org/wiki/Test')
  })

  it.each([
    ['未登録', {}],
    ['null タグ', null],
    ['undefined タグ', undefined],
    ['空文字', { wikipedia: '' }],
    ['空白のみ', { wikipedia: '   ' }],
  ])('wikipedia タグの%sはチップを出さない（null を返す）', (_label, tags) => {
    expect(cornerWikiChip(tags)).toBeNull()
  })
})

// (official-site-chip) 公式サイトの「公式」チップ（カード右下のチップ列末尾に
// 置き、タップで公式サイトを開く用。カード本文の「公式サイト」リンク行は
// 削除済みで、チップが公式サイトへの唯一の導線）
describe('cornerSiteChip（official-site-chip: 🌐＋「公式」リンクチップ）', () => {
  it('website タグがあれば「公式」チップ（公式サイトURLつき）を返す', () => {
    expect(cornerSiteChip({ website: 'https://cafe.example.jp' })).toEqual({
      key: 'site',
      text: '公式',
      label: '公式サイトを開く',
      href: 'https://cafe.example.jp',
    })
  })

  it('official_website / contact:website タグでも公式サイトとしてチップが出る（facilityLinks と同じ優先順位）', () => {
    expect(cornerSiteChip({ official_website: 'http://example.jp' }).href).toBe('http://example.jp')
    expect(cornerSiteChip({ 'contact:website': 'https://cafe.example/' }).href).toBe('https://cafe.example/')
  })

  it.each([
    ['未登録', {}],
    ['null タグ', null],
    ['undefined タグ', undefined],
    ['http で始まらない値', { website: 'example.com' }],
    ['Instagram ドメイン（SNSとして扱い公式サイトではない）', { website: 'https://www.instagram.com/cafe/' }],
  ])('website タグの%sはチップを出さない（null を返す）', (_label, tags) => {
    expect(cornerSiteChip(tags)).toBeNull()
  })
})
