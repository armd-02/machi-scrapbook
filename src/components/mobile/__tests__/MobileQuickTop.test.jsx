// @vitest-environment jsdom
import React from 'react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { QuickTopTiles, QUICK_TILES, SEARCH_TEMPLATES, QuickSearchTemplates } from '../MobileQuickTop'
import { CATEGORY_GROUPS } from '../../../data/categories'

// CATEGORY_GROUPS からタイルを組み立てたとき预期される形（実装と同一のマッピング）
const expectedTile = (group) => ({ id: group.name, label: group.name, icon: group.icon, purpose: group.name })

afterEach(cleanup)

describe('QUICK_TILES: タイルデータ', () => {
  it('タイルはすべて目的（purpose）ベースで、単一カテゴリのタイルは存在しない', () => {
    for (const tile of QUICK_TILES) {
      expect(tile.purpose).toBeTruthy()
      expect(tile.category).toBeUndefined()
    }
  })

  it('QUICK_TILES は CATEGORY_GROUPS から組み立てられている（定義を変えたらタイルも追随する）', () => {
    // 全グループを、定義順・ラベル・アイコン・purpose ごとに対比
    const expected = CATEGORY_GROUPS.map(expectedTile)
    expect(QUICK_TILES).toEqual(expected)
  })

  it('タイルの表示順・ラベル・アイコンは CATEGORY_GROUPS と同一（全10種別）', () => {
    expect(QUICK_TILES.map((t) => t.label)).toEqual([
      '食べる', '買う', '遊ぶ・巡る', '学ぶ・仕事',
      '病院・薬局', '公共施設', '銀行・金融', '会社・事務所', '移動・交通', 'バリアフリー'
    ])
    for (const tile of QUICK_TILES) {
      const group = CATEGORY_GROUPS.find((g) => g.name === tile.purpose)
      expect(group).toBeTruthy()
      expect(group.name).toBe(tile.label) // purposeはグループ名そのもの
      expect(tile.icon).toBe(group.icon) // アイコンもグループと同一
    }
  })

  it('新規タイル: 公共施設（🏛️）・銀行・金融（🏦）・会社・事務所（🏢）・移動・交通（🚉）が生活の施設系に並ぶ', () => {
    const byLabel = (label) => QUICK_TILES.find((t) => t.label === label)
    expect(byLabel('公共施設').icon).toBe('🏛️')
    expect(byLabel('公共施設').purpose).toBe('公共施設')
    expect(byLabel('銀行・金融').icon).toBe('🏦')
    expect(byLabel('銀行・金融').purpose).toBe('銀行・金融')
    expect(byLabel('会社・事務所').icon).toBe('🏢')
    expect(byLabel('会社・事務所').purpose).toBe('会社・事務所')
    expect(byLabel('移動・交通').icon).toBe('🚉')
    expect(byLabel('移動・交通').purpose).toBe('移動・交通')
    // 単一カテゴリ由来の旧タイル（泊まる・駅・交通・トイレ）は廃止
    for (const label of ['泊まる', '駅・交通', 'トイレ']) {
      expect(byLabel(label)).toBeUndefined()
    }
  })

  it('各タイルは id が一意で、purpose と category をちょうど片方だけ持つ', () => {
    const ids = QUICK_TILES.map((t) => t.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const tile of QUICK_TILES) {
      const hasPurpose = tile.purpose !== undefined
      const hasCategory = tile.category !== undefined
      expect(hasPurpose !== hasCategory).toBe(true)
    }
  })

  it('バリアフリーは QUICK_TILES に含まれ、「移動・交通」の直後（右隣）に配置される', () => {
    const labels = QUICK_TILES.map((t) => t.label)
    const transportIdx = labels.indexOf('移動・交通')
    const bfIdx = labels.indexOf('バリアフリー')
    expect(bfIdx).toBe(transportIdx + 1)
    const bfTile = QUICK_TILES[bfIdx]
    expect(bfTile).toEqual(expectedTile(
      CATEGORY_GROUPS.find((g) => g.name === 'バリアフリー')
    ))
  })
})

describe('QuickTopTiles: 描画', () => {
  it('バリアフリーは通常のタイルとしてグリッド内に表示され（「移動・交通」の右隣）、タップで onTileTap が呼ばれる', () => {
    const onTileTap = vi.fn()
    const { container } = render(<QuickTopTiles onTileTap={onTileTap} onSearch={vi.fn()} />)
    const grid = container.querySelector('div.grid')
    const bf = screen.getByRole('button', { name: 'バリアフリー' })
    // グリッド内に位置する
    expect(grid.contains(bf)).toBe(true)
    // 他のタイルと同じスタイル（アイコン＋ラベル・min-h-[64px]）
    expect(bf.className).toContain('min-h-[64px]')
    expect(bf.className).toContain('border-slate-200')
    // タップで onTileTap が呼ばれる（他のタイルと同じ処理）
    const bfTile = QUICK_TILES.find((t) => t.label === 'バリアフリー')
    fireEvent.click(bf)
    expect(onTileTap).toHaveBeenCalledWith(bfTile)
  })

  it('バリアフリータイルの選択状態は aria-pressed で表現される', () => {
    render(<QuickTopTiles onTileTap={vi.fn()} onSearch={vi.fn()} selectedTileId="バリアフリー" />)
    const bf = screen.getByRole('button', { name: 'バリアフリー' })
    expect(bf.getAttribute('aria-pressed')).toBe('true')
    // 選択中はプライマリの枠線・背景になる
    expect(bf.className).toContain('border-primary-600')
    expect(bf.className).toContain('bg-primary-50')
  })
})

describe('SEARCH_TEMPLATES: 検索サンプル（3件）', () => {
  it('3件表示され、各サンプルの id・category・label・icon・place・bbox が指定通り', () => {
    expect(SEARCH_TEMPLATES).toHaveLength(3)
    const byId = (id) => SEARCH_TEMPLATES.find((t) => t.id === id)

    // 1件目: 高槻駅周辺のカフェ（変更なし）
    expect(byId('station-cafe')).toEqual({
      id: 'station-cafe',
      category: 'cafe',
      label: '高槻駅周辺のカフェ',
      description: 'JR高槻駅のすぐ近くで探す',
      icon: '☕',
      place: 'JR高槻駅周辺',
      bbox: { south: 34.8503, west: 135.6161, north: 34.8529, east: 135.6193 },
    })

    // 2件目: 上野公園周辺の車いす対応トイレ（場所変更）
    expect(byId('wheelchair-toilets')).toEqual({
      id: 'wheelchair-toilets',
      category: 'toilets',
      wheelchairOnly: true,
      label: '上野公園周辺の車いす対応トイレ',
      description: '上野公園周辺で対応の登録があるトイレを探す',
      icon: '♿',
      place: '上野公園周辺',
      bbox: { south: 35.709, west: 139.766, north: 35.722, east: 139.783 },
    })

    // 3件目: 京都・東山の寺院・神社（新規）
    expect(byId('kyoto-worship')).toEqual({
      id: 'kyoto-worship',
      category: 'worship',
      label: '京都・東山の寺院・神社',
      description: '東山の寺院・神社を探す',
      icon: '⛩️',
      place: '京都・東山',
      bbox: { south: 34.994, west: 135.774, north: 35.007, east: 135.788 },
    })
  })

  it('車いす対応トイレのサンプルに旧「高槻市中心部」の bbox・文言が残っていない', () => {
    const t = SEARCH_TEMPLATES.find((x) => x.id === 'wheelchair-toilets')
    expect(t.place).toBe('上野公園周辺')
    expect(t.label).not.toContain('高槻市中心部')
    expect(t.description).not.toContain('高槻市中心部')
    // 旧 bbox（高槻市中心部）は使われていない
    expect(t.bbox).not.toEqual({ south: 34.841, west: 135.609, north: 34.857, east: 135.627 })
    expect(t.bbox).toEqual({ south: 35.709, west: 139.766, north: 35.722, east: 139.783 })
  })

  it('3件のサンプルをボタンとして描画する', () => {
    const { container } = render(<QuickSearchTemplates selected={null} onSearch={vi.fn()} />)
    expect(container.querySelectorAll('button')).toHaveLength(3)
  })
})
