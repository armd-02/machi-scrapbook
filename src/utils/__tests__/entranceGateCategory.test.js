/**
 * (entrance-gate-category) 「移動・交通」の種別詳細「入口・門」(entrance_gate)
 *
 * - 名前のある barrier=gate / entrance=* が入口・門に分類される
 * - 名前のない門・gate、entrance=no（名前があっても）は分類されない
 * - 生成される Overpass QL に name 条件（require）が入る
 * - server/data/taxonomy.json にも同じ定義（require 付き）が出ている
 */
import { describe, it, expect } from 'vitest'
import { getCategoryById, categoryToQueryFilter, categoryToReadableTags } from '../../data/categories'
import { categoryMatchesElement } from '../categoryMatch'
import { buildSimpleQuery } from '../overpass'
import { facilityCategoryId, facilityTypeLabel } from '../facilityLabels'
import { getFacilityIcon } from '../facilityIcon'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const el = (tags) => ({ type: 'node', id: 1, tags })

const TEST_BBOX = { south: 34.0, west: 135.0, north: 34.1, east: 135.2 }

describe('entrance_gate: 分類定義', () => {
  it('「移動・交通」グループに transport の次に属する', () => {
    const cat = getCategoryById('entrance_gate')
    expect(cat.label).toBe('入口・門')
    expect(cat.logic).toBe('or')
  })
})

describe('entrance_gate: Overpass QL 生成（categoryToQueryFilter / buildSimpleQuery）', () => {
  it('barrier=gate に name 条件、entrance は entrance=no 除外に name 条件が付く', () => {
    const cat = getCategoryById('entrance_gate')
    const { unionFilters } = categoryToQueryFilter(cat)
    expect(unionFilters).toEqual([
      'barrier=gate][name',
      'entrance][entrance!~"^(no)$"][name'
    ])
  })

  it('buildSimpleQuery の出力に require の name 条件が入る', () => {
    const { query } = buildSimpleQuery(TEST_BBOX, 'entrance_gate')
    // OR: 各条件が union ブランチ every type に出る（角括弧は呼び出し側が付ける）
    expect(query).toContain('node[barrier=gate][name]')
    expect(query).toContain('way[barrier=gate][name]')
    expect(query).toContain('node[entrance][entrance!~"^(no)$"][name]')
    expect(query).toContain('way[entrance][entrance!~"^(no)$"][name]')
  })

  it('人間可読表記に「nameあり」が出る', () => {
    const text = categoryToReadableTags(getCategoryById('entrance_gate'))
    expect(text).toContain('nameあり')
    expect(text).toContain('entranceが no 以外')
  })

  it('既存カテゴリの生成は変わらない（transport は name 条件なし）', () => {
    const { unionFilters } = categoryToQueryFilter(getCategoryById('transport'))
    for (const f of unionFilters) {
      expect(f).not.toContain('name')
    }
  })
})

describe('entrance_gate: 取得済み施設の分類判定（categoryMatchesElement）', () => {
  it('名前の付いた門（barrier=gate）は一致', () => {
    expect(categoryMatchesElement('entrance_gate', el({
      barrier: 'gate', name: '呉基地係船堀正門', 'access:pedestrian': 'private'
    }))).toBe(true)
  })

  it('名前の付いた entrance=main は一致（entrance=no 以外の値）', () => {
    expect(categoryMatchesElement('entrance_gate', el({
      entrance: 'main', name: '正門'
    }))).toBe(true)
    expect(categoryMatchesElement('entrance_gate', el({
      entrance: 'service', name: '裏口'
    }))).toBe(true)
  })

  it('名前のない barrier=gate は一致しない（require name）', () => {
    expect(categoryMatchesElement('entrance_gate', el({
      barrier: 'gate', access: 'private'
    }))).toBe(false)
  })

  it('名前のない entrance=* は一致しない（require name）', () => {
    expect(categoryMatchesElement('entrance_gate', el({ entrance: 'main' }))).toBe(false)
  })

  it('entrance=no は名前があっても一致しない（exclude）', () => {
    expect(categoryMatchesElement('entrance_gate', el({ entrance: 'no', name: 'なし' }))).toBe(false)
  })

  it('barrier=gate 以外の barrier は一致しない', () => {
    expect(categoryMatchesElement('entrance_gate', el({ barrier: 'fence', name: '塀' }))).toBe(false)
  })

  it('既存カテゴリの判定は require の影響を受けない（amenity=cafe は従来どおり）', () => {
    expect(categoryMatchesElement('cafe', el({ amenity: 'cafe', name: 'カフェA' }))).toBe(true)
    expect(categoryMatchesElement('cafe', el({ amenity: 'cafe' }))).toBe(true)
  })
})

describe('entrance_gate: サーバー側 taxonomy.json', () => {
  const taxonomy = JSON.parse(
    readFileSync(join(process.cwd(), 'server/data/taxonomy.json'), 'utf8')
  )

  it('entrance_gate が require 付きで定義されている（生成物と一致）', () => {
    const cat = taxonomy.categories.find((c) => c.id === 'entrance_gate')
    expect(cat.label).toBe('入口・門')
    expect(cat.tags).toEqual([
      { key: 'barrier', values: ['gate'], require: { key: 'name' } },
      { key: 'entrance', values: [], exclude: { key: 'entrance', values: ['no'] }, require: { key: 'name' } }
    ])
  })

  it('「移動・交通」グループの ids に transport の隣として含まれる', () => {
    const group = taxonomy.groups.find((g) => g.label === '移動・交通')
    // (parking-split) 駐車場2種別（parking_general / parking_monthly）が
    // transport の後、entrance_gate の前に追加されている
    expect(group.ids).toEqual(['transport', 'parking_general', 'parking_monthly', 'entrance_gate'])
  })
})
describe('entrance_gate: 施設カードの種別名（facilityLabels.js）', () => {
  it('名前の付いた barrier=gate は「入口・門」と表示される', () => {
    const r = { type: 'node', id: 1, tags: { barrier: 'gate', name: '呉基地係船堀正門' } }
    expect(facilityCategoryId(r)).toBe('entrance_gate')
    expect(facilityTypeLabel(r)).toBe('入口・門')
  })

  it('名前の付いた entrance=main も「入口・門」（iDプリセットに該当エントリなし）', () => {
    const r = { type: 'node', id: 2, tags: { entrance: 'main', name: '正門' } }
    expect(facilityCategoryId(r)).toBe('entrance_gate')
    expect(facilityTypeLabel(r)).toBe('入口・門')
  })

  it('アイコンは既存の gate.png / entrance-alt1.png（新規アセット不要）', () => {
    expect(getFacilityIcon({ tags: { barrier: 'gate', name: '門' } })).toBe('gate.png')
    expect(getFacilityIcon({ tags: { entrance: 'main', name: '門' } })).toBe('entrance-alt1.png')
  })
})
