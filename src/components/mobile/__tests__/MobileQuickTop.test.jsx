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

  // 「○○で検索中」表示は廃止済み（design-fix-remove-labels）:
  // どの目的でも出さない。選択状態はタイル自体のハイライトと aria-pressed で表現する
  it('目的タイル未選択では「○○で検索中」表示が出ない', () => {
    const { container } = render(<QuickTopTiles onTileTap={vi.fn()} onSearch={vi.fn()} />)
    expect(container.querySelector('[data-testid="purpose-searching-hint"]')).toBeNull()
  })

  it('目的タイル選択中も「○○で検索中」表示は出ない（廃止）', () => {
    const { container, rerender } = render(<QuickTopTiles onTileTap={vi.fn()} onSearch={vi.fn()} selectedTileId="食べる" />)
    expect(container.querySelector('[data-testid="purpose-searching-hint"]')).toBeNull()
    expect(container.textContent).not.toContain('で検索中')
    // 別の目的に切り替わっても同様（選択状態は aria-pressed で追随する）
    const onTileTap = vi.fn()
    rerender(<QuickTopTiles onTileTap={onTileTap} onSearch={vi.fn()} selectedTileId="泊まる" />)
    expect(container.querySelector('[data-testid="purpose-searching-hint"]')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '泊まる' }))
    expect(onTileTap).toHaveBeenCalledWith(QUICK_TILES.find((t) => t.label === '泊まる'))
    expect(screen.getByRole('button', { name: '泊まる' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: '食べる' }).getAttribute('aria-pressed')).toBe('false')
  })
})

describe('SEARCH_TEMPLATES: 検索サンプル（3件）', () => {
  it('3件表示され、各サンプルの id・category・label・icon・place・location が指定通り', () => {
    expect(SEARCH_TEMPLATES).toHaveLength(3)
    const byId = (id) => SEARCH_TEMPLATES.find((t) => t.id === id)

    // 1件目: 高槻駅周辺のカフェ（駅サジェストの候補名「高槻」で解決）
    expect(byId('station-cafe')).toEqual({
      id: 'station-cafe',
      purpose: '食べる',
      label: '高槻駅のカフェ',
      description: '高槻駅周辺で喫茶店を探す',
      icon: '☕',
      place: '高槻駅',
      resultCategory: '喫茶店',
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
    expect(byId('station-cafe').purpose).toBe('食べる')
    expect(getPurposeOfCategory(byId('wheelchair-toilets').category)).toBe('公共・暮らし')
    expect(getPurposeOfCategory(byId('kyoto-worship').category)).toBe('寺社・教会')
  })

  it('3件のサンプルをボタンとして描画する', () => {
    const { container } = render(<QuickSearchTemplates selected={null} onSearch={vi.fn()} />)
    expect(container.querySelectorAll('button')).toHaveLength(3)
  })
})

describe('QuickTopPlaceInput: 選択後の種別表示は廃止', () => {
  // ラベル横の種別チップ（「駅」「阪急電鉄」等）は入力欄側の表示と重複するため
  // 廃止した（design-fix-remove-labels）。placeKind prop は削除済みで、
  // ラベル（どこあたりの場所？）の近くに種別表示何も出ない
  it('ラベル（どこあたりの場所？）の近くに種別チップが出ない', () => {
    render(<QuickTopPlaceInput placeQuery="摂津富田" disabled />)
    expect(screen.queryByTestId('place-kind-chip')).toBeNull()
    const label = screen.getByText('どこあたりの場所？')
    expect(label.parentElement.textContent).not.toContain('駅')
  })
})

describe('QuickTopPlaceInput: 候補の後から場所を検索', () => {
  it('候補の末尾に検索ボタンを表示し、押すと検索する', () => {
    const search = vi.fn()
    render(<QuickTopPlaceInput placeQuery="母島" placeFocused onGeocode={search}
      candidates={[{ name: '祖母島', kind: '駅', lat: 36.5, lon: 139 }]} />)
    const button = screen.getByRole('button', { name: '「母島」をさらに検索' })
    const option = screen.getByRole('option')
    expect(option.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.queryByRole('button', { name: '場所検索' })).toBeNull()
    fireEvent.click(button)
    expect(search).toHaveBeenCalledTimes(1)
  })
  it('候補が0件でも検索でき、Enterでも検索する', () => {
    const search = vi.fn()
    render(<QuickTopPlaceInput placeQuery="母島" placeFocused onGeocode={search} candidates={[]} />)
    fireEvent.click(screen.getByRole('button', { name: '「母島」をさらに検索' }))
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' })
    expect(search).toHaveBeenCalledTimes(2)
  })
  it('確定後は候補の検索ボタンを表示しない', () => {
    render(<QuickTopPlaceInput placeQuery="母島" placeFocused areaSet onGeocode={vi.fn()} />)
    expect(screen.queryByRole('button', { name: '「母島」をさらに検索' })).toBeNull()
  })
})
