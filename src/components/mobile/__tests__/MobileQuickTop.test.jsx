// @vitest-environment jsdom
import React from 'react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { QuickTopTiles, QUICK_TILES, SEARCH_TEMPLATES, QuickSearchTemplates, QuickTopPlaceInput } from '../MobileQuickTop'
import { CATEGORY_GROUPS, getPurposeOfCategory } from '../../../data/categories'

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

  it('タイルの表示順・ラベル・アイコンは CATEGORY_GROUPS と同一（全12種別）', () => {
    expect(QUICK_TILES.map((t) => t.label)).toEqual([
      '食べる', '買う', '観光・名所', '寺社・教会', '公園・遊び', '泊まる', '移動・交通', '医療・福祉', '教育・仕事', '公共・暮らし', '防災・緊急', 'バリアフリー'
    ])
    for (const tile of QUICK_TILES) {
      const group = CATEGORY_GROUPS.find((g) => g.name === tile.purpose)
      expect(group).toBeTruthy()
      expect(group.name).toBe(tile.label) // purposeはグループ名そのもの
      expect(tile.icon).toBe(group.icon) // アイコンもグループと同一
    }
  })

  it('統合した生活系タイルと宿泊タイルを表示する', () => {
    const byLabel = (label) => QUICK_TILES.find((tile) => tile.label === label)
    expect(byLabel('公共・暮らし').icon).toBe('🏛️')
    expect(byLabel('教育・仕事').icon).toBe('📚')
    expect(byLabel('泊まる').icon).toBe('🛏️')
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

  it('バリアフリーは QUICK_TILES に含まれ、「防災・緊急」の直後（右隣）に配置される', () => {
    const labels = QUICK_TILES.map((t) => t.label)
    const transportIdx = labels.indexOf('防災・緊急')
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
    expect(bf.className).toContain('border-[#eadfc6]')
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
    expect(bf.className).toContain('bg-primary-100')
  })

  // (design-p4) 目的タイル選択中の「○○で検索中」表示: どの目的で検索されるかを
  // タイル直下に常時表示し、目的の切替で表示が切り替わることを追えるようにする。
  it('目的タイル未選択では「○○で検索中」表示が出ない', () => {
    const { container } = render(<QuickTopTiles onTileTap={vi.fn()} onSearch={vi.fn()} />)
    expect(container.querySelector('[data-testid="purpose-searching-hint"]')).toBeNull()
  })

  it('目的タイル選択中はタイル直下に「○○で検索中」が出る', () => {
    const { container } = render(<QuickTopTiles onTileTap={vi.fn()} onSearch={vi.fn()} selectedTileId="食べる" />)
    const hint = container.querySelector('[data-testid="purpose-searching-hint"]')
    expect(hint).toBeTruthy()
    expect(hint.textContent).toBe('「食べる」で検索中')
    // タイルのグリッド直下（検索ボタンの前）に位置する
    const grid = container.querySelector('div.grid')
    expect(grid.parentElement.contains(hint)).toBe(true)
    expect(grid.compareDocumentPosition(hint) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('別の目的タイルに切り替えると表示の「○○」が切り替わる（選択状態も追随）', () => {
    const onTileTap = vi.fn()
    const { container, rerender } = render(<QuickTopTiles onTileTap={onTileTap} onSearch={vi.fn()} selectedTileId="食べる" />)
    expect(container.querySelector('[data-testid="purpose-searching-hint"]').textContent).toBe('「食べる」で検索中')
    fireEvent.click(screen.getByRole('button', { name: '泊まる' }))
    expect(onTileTap).toHaveBeenCalledWith(QUICK_TILES.find((t) => t.label === '泊まる'))
    rerender(<QuickTopTiles onTileTap={onTileTap} onSearch={vi.fn()} selectedTileId="泊まる" />)
    expect(container.querySelector('[data-testid="purpose-searching-hint"]').textContent).toBe('「泊まる」で検索中')
    expect(screen.getByRole('button', { name: '泊まる' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: '食べる' }).getAttribute('aria-pressed')).toBe('false')
  })

  it('LocationSearchBlock 経由でも種別サンプル選択時の目的で表示される（selectedTileId の流儀）', () => {
    // selectedTileId は目的グループ名 or getPurposeOfCategory の結果。存在しない id の
    // 場合はラベル解決できないため id そのものを表示する（壊れないこと）
    render(<QuickTopTiles onTileTap={vi.fn()} onSearch={vi.fn()} selectedTileId="custom" />)
    expect(screen.getByTestId('purpose-searching-hint').textContent).toBe('「custom」で検索中')
  })
})

describe('SEARCH_TEMPLATES: 検索サンプル（3件）', () => {
  it('3件表示され、各サンプルの id・category・label・icon・place・location が指定通り', () => {
    expect(SEARCH_TEMPLATES).toHaveLength(3)
    const byId = (id) => SEARCH_TEMPLATES.find((t) => t.id === id)

    // 1件目: 高槻駅周辺のカフェ（駅サジェストの候補名「高槻」で解決）
    expect(byId('station-cafe')).toEqual({
      id: 'station-cafe',
      category: 'cafe',
      label: '高槻駅周辺のカフェ',
      description: 'JR高槻駅のすぐ近くで探す',
      icon: '☕',
      place: 'JR高槻駅周辺',
      location: { kind: 'station', name: '高槻' },
    })

    // 2件目: 上野公園周辺の車いす対応トイレ（地名検索の候補名「上野公園」で解決＋結果フィルタ初期値）
    expect(byId('wheelchair-toilets')).toEqual({
      id: 'wheelchair-toilets',
      category: 'toilets',
      label: '上野公園周辺の車いす対応トイレ',
      description: '上野公園周辺で対応の登録があるトイレを探す',
      icon: '♿',
      place: '上野公園周辺',
      location: { kind: 'geocode', name: '上野公園' },
      initialWheelchairFilter: 'gte_partial',
    })

    // 3件目: 京都・東山の寺院・神社（自治体候補の名前「東山区」で解決）
    expect(byId('kyoto-worship')).toEqual({
      id: 'kyoto-worship',
      category: 'worship',
      label: '京都・東山の寺院・神社',
      description: '東山の寺院・神社を探す',
      icon: '⛩️',
      place: '京都・東山',
      location: { kind: 'municipality', name: '東山区' },
    })
  })

  it('車いす対応トイレのサンプルに旧「高槻市中心部」の bbox・文言が残っていない', () => {
    const t = SEARCH_TEMPLATES.find((x) => x.id === 'wheelchair-toilets')
    expect(t.place).toBe('上野公園周辺')
    expect(t.label).not.toContain('高槻市中心部')
    expect(t.description).not.toContain('高槻市中心部')
    // 固定範囲は持たない（point / boundingbox / bbox は無い）
    expect(t.bbox).toBeUndefined()
    expect(t.point).toBeUndefined()
    // 地名検索の候補名で解決する
    expect(t.location).toEqual({ kind: 'geocode', name: '上野公園' })
    // クエリには wheelchair 条件を含まない（wheelchairOnly は無い）
    expect(t.wheelchairOnly).toBeUndefined()
    // 結果フィルタの初期値は車椅子「一部対応以上」
    expect(t.initialWheelchairFilter).toBe('gte_partial')
  })

  it('全サンプルは point / boundingbox を持たない（固定範囲の再発防止）', () => {
    for (const t of SEARCH_TEMPLATES) {
      expect(t.bbox).toBeUndefined()
      expect(t.point).toBeUndefined()
      // 場所は location（kind + name）で指定する
      expect(t.location).toBeTruthy()
    }
  })

  it('各サンプルの location の種別は station / geocode / municipality のいずれか', () => {
    for (const t of SEARCH_TEMPLATES) {
      expect(['station', 'geocode', 'municipality']).toContain(t.location.kind)
      expect(typeof t.location.name).toBe('string')
      expect(t.location.name.length).toBeGreaterThan(0)
    }
  })

  it('サンプルの種別は所属する目的グループに一意に対応する（タイル選択状態の根拠）', () => {
    const byId = (id) => SEARCH_TEMPLATES.find((t) => t.id === id)
    expect(getPurposeOfCategory(byId('station-cafe').category)).toBe('食べる')
    expect(getPurposeOfCategory(byId('wheelchair-toilets').category)).toBe('公共・暮らし')
    expect(getPurposeOfCategory(byId('kyoto-worship').category)).toBe('寺社・教会')
  })

  it('3件のサンプルをボタンとして描画する', () => {
    const { container } = render(<QuickSearchTemplates selected={null} onSearch={vi.fn()} />)
    expect(container.querySelectorAll('button')).toHaveLength(3)
  })
})

describe('QuickTopPlaceInput: 選択後の種別表示（placeKind）', () => {
  it('placeKind を指定すると入力欄の近く（ラベル横）に種別チップが出る', () => {
    render(<QuickTopPlaceInput placeQuery="摂津富田" placeKind="駅" disabled />)
    const chip = screen.getByTestId('place-kind-chip')
    expect(chip.textContent).toBe('駅')
    // ラベル（どこあたりの場所？）と同じ行のグループ内に置かれる
    expect(chip.parentElement.textContent).toContain('どこあたりの場所？')
  })

  it('placeKind なし（未選択・編集後）ではチップが出ない', () => {
    const { rerender } = render(<QuickTopPlaceInput disabled />)
    expect(screen.queryByTestId('place-kind-chip')).toBeNull()
    rerender(<QuickTopPlaceInput disabled placeKind="自治体" />)
    expect(screen.getByTestId('place-kind-chip').textContent).toBe('自治体')
  })
})
