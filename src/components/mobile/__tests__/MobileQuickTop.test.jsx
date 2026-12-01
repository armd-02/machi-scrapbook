// @vitest-environment jsdom
import React from 'react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { QuickTopTiles, QUICK_TILES, SEARCH_TEMPLATES, QuickSearchTemplates } from '../MobileQuickTop'
import { CATEGORY_GROUPS } from '../../../data/categories'
import { searchAreaFromGeocode, squareBboxAround } from '../../../utils/geo'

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

    // 1件目: 高槻駅周辺のカフェ（確定済みの点＋boundingbox）
    expect(byId('station-cafe')).toEqual({
      id: 'station-cafe',
      category: 'cafe',
      label: '高槻駅周辺のカフェ',
      description: 'JR高槻駅のすぐ近くで探す',
      icon: '☕',
      place: 'JR高槻駅周辺',
      point: {
        lat: 34.8516198,
        lon: 135.6176729,
        boundingbox: { south: 34.8466198, north: 34.8566198, west: 135.6126729, east: 135.6226729 },
      },
    })

    // 2件目: 上野公園周辺の車いす対応トイレ（確定済みの点＋結果フィルタ初期値）
    expect(byId('wheelchair-toilets')).toEqual({
      id: 'wheelchair-toilets',
      category: 'toilets',
      label: '上野公園周辺の車いす対応トイレ',
      description: '上野公園周辺で対応の登録があるトイレを探す',
      icon: '♿',
      place: '上野公園周辺',
      point: {
        lat: 35.7140191,
        lon: 139.7739291,
        boundingbox: { south: 35.7094463, north: 35.7211723, west: 139.7678948, east: 139.7786394 },
      },
      initialWheelchairFilter: 'gte_partial',
    })

    // 3件目: 京都・東山の寺院・神社（確定済みの点＋boundingbox）
    expect(byId('kyoto-worship')).toEqual({
      id: 'kyoto-worship',
      category: 'worship',
      label: '京都・東山の寺院・神社',
      description: '東山の寺院・神社を探す',
      icon: '⛩️',
      place: '京都・東山',
      point: {
        lat: 34.9970931,
        lon: 135.7764641,
        boundingbox: { south: 34.9699550, north: 35.0108540, west: 135.7646440, east: 135.7911370 },
      },
    })
  })

  it('車いす対応トイレのサンプルに旧「高槻市中心部」の bbox・文言が残っていない', () => {
    const t = SEARCH_TEMPLATES.find((x) => x.id === 'wheelchair-toilets')
    expect(t.place).toBe('上野公園周辺')
    expect(t.label).not.toContain('高槻市中心部')
    expect(t.description).not.toContain('高槻市中心部')
    // 固定 bbox は使わない（確定済みの点を持つ）
    expect(t.bbox).toBeUndefined()
    expect(t.point).toEqual({
      lat: 35.7140191,
      lon: 139.7739291,
      boundingbox: { south: 35.7094463, north: 35.7211723, west: 139.7678948, east: 139.7786394 },
    })
    // クエリには wheelchair 条件を含まない（wheelchairOnly は無い）
    expect(t.wheelchairOnly).toBeUndefined()
    // 結果フィルタの初期値は車椅子「一部対応以上」
    expect(t.initialWheelchairFilter).toBe('gte_partial')
  })

  it('車いす対応トイレのサンプルの検索範囲は boundingbox と一致する（±0.75km の正方形にならない）', () => {
    const t = SEARCH_TEMPLATES.find((x) => x.id === 'wheelchair-toilets')
    const area = searchAreaFromGeocode(t.point)
    // 公園候補の boundingbox（面積 1km² 以上）がそのまま検索範囲になる
    expect(area).toEqual({
      south: 35.7094463,
      north: 35.7211723,
      west: 139.7678948,
      east: 139.7786394,
    })
    // 点中心の ±0.75km の正方形とは異なる（手動の地名検索と一致）
    expect(area).not.toEqual(squareBboxAround({ lat: t.point.lat, lon: t.point.lon }, 1.5))
  })

  it('高槻駅周辺のカフェの検索範囲は boundingbox と一致する（±0.75km の正方形にならない）', () => {
    const t = SEARCH_TEMPLATES.find((x) => x.id === 'station-cafe')
    const area = searchAreaFromGeocode(t.point)
    // JR高槻駅候補の boundingbox（面積 1km² 以上）がそのまま検索範囲になる
    expect(area).toEqual({
      south: 34.8466198,
      north: 34.8566198,
      west: 135.6126729,
      east: 135.6226729,
    })
    // 点中心の ±0.75km の正方形とは異なる（手動の地名検索と一致）
    expect(area).not.toEqual(squareBboxAround({ lat: t.point.lat, lon: t.point.lon }, 1.5))
  })

  it('京都・東山の寺院・神社の検索範囲は boundingbox と一致する（±0.75km の正方形にならない）', () => {
    const t = SEARCH_TEMPLATES.find((x) => x.id === 'kyoto-worship')
    const area = searchAreaFromGeocode(t.point)
    // 東山区候補の boundingbox（面積 1km² 以上）がそのまま検索範囲になる
    expect(area).toEqual({
      south: 34.9699550,
      north: 35.0108540,
      west: 135.7646440,
      east: 135.7911370,
    })
    // 点中心の ±0.75km の正方形とは異なる（手動の地名検索と一致）
    expect(area).not.toEqual(squareBboxAround({ lat: t.point.lat, lon: t.point.lon }, 1.5))
  })

  it('全サンプルは固定 bbox を持たない（point 形式のみ。再現できないサンプルの再発防止）', () => {
    for (const t of SEARCH_TEMPLATES) {
      expect(t.bbox).toBeUndefined()
      expect(t.point).toBeTruthy()
    }
  })

  it('3件のサンプルをボタンとして描画する', () => {
    const { container } = render(<QuickSearchTemplates selected={null} onSearch={vi.fn()} />)
    expect(container.querySelectorAll('button')).toHaveLength(3)
  })
})
