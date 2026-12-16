import { describe, expect, it } from 'vitest'
import {
  CATEGORIES,
  getCategoryById,
  categoryToQueryFilter,
  getPurposeUnionFilters,
} from '../../data/categories.js'
import { categoryMatchesElement } from '../../utils/categoryMatch.js'
import { facilityCategoryId, facilityTypeLabel } from '../../utils/facilityLabels.js'
import { categoryTypeLabel, initialCategoryFilterForPurpose } from '../../utils/resultFilters.js'

// (parking-split) 駐車場（一般）/ 駐車場（月極・専用）の2種別分け
// （ユーザー決定 2026-12-17）。amenity=parking を access/fee/name で振り分ける:
//   一般 = access が yes/permissive/customers、または fee=yes、
//          または name あり（access private/no は除く）
//   月極・専用 = 上記以外の amenity=parking
// 振り分けルールは categoryToQueryFilter（Overpass QL 生成）と
// categoryMatchesElement（判定）で一致していなければならない。

const isGeneral = (tags) => categoryMatchesElement('parking_general', { type: 'node', id: 1, tags })
const isMonthly = (tags) => categoryMatchesElement('parking_monthly', { type: 'node', id: 1, tags })

describe('parking-split: カテゴリ定義', () => {
  it('parking_general（駐車場（一般））/ parking_monthly（駐車場（月極・専用））が定義されている', () => {
    const general = getCategoryById('parking_general')
    const monthly = getCategoryById('parking_monthly')
    expect(general.label).toBe('駐車場（一般）')
    expect(monthly.label).toBe('駐車場（月極・専用）')
    // いずれも amenity=parking 基準（先頭タグ）。categoryTypeLabel 等の解決が
    //amenity=parking になる前提
    for (const cat of [general, monthly]) {
      expect(cat.tags[0].key).toBe('amenity')
      expect(cat.tags[0].values).toEqual(['parking'])
      expect(cat.logic).toBe('or')
    }
  })

  it('transport のタグから amenity=parking が外れている（parking を含む他値はそのまま）', () => {
    const transport = getCategoryById('transport')
    const amenityTag = transport.tags.find((t) => t.key === 'amenity')
    expect(amenityTag.values).not.toContain('parking')
    expect(amenityTag.values).toContain('fuel')
  })

  it('「移動・交通」グループに2種別が含まれる（月極・専用は初期除外で隠す。resultFilters.js）', () => {
    const groupIds = CATEGORIES.map((c) => c.id) // 存在確認用
    expect(groupIds).toContain('parking_general')
    expect(groupIds).toContain('parking_monthly')
    const filters = getPurposeUnionFilters('移動・交通')
    // 初期検索の union フィルタには parking_general の3ブランチが入る
    // （parking_monthly もクエリでは取るが、結果から初期除外される方式）
    expect(filters.some((f) => f.includes('access') && f.includes('parking'))).toBe(true)
  })
})

describe('parking-split: 振り分けルール（categoryMatchesElement）', () => {
  it('access=yes / permissive / customers は「駐車場（一般）」', () => {
    expect(isGeneral({ amenity: 'parking', access: 'yes' })).toBe(true)
    expect(isGeneral({ amenity: 'parking', access: 'permissive' })).toBe(true)
    expect(isGeneral({ amenity: 'parking', access: 'customers' })).toBe(true)
    expect(isMonthly({ amenity: 'parking', access: 'yes' })).toBe(false)
    expect(isMonthly({ amenity: 'parking', access: 'permissive' })).toBe(false)
    expect(isMonthly({ amenity: 'parking', access: 'customers' })).toBe(false)
  })

  it('fee=yes は「駐車場（一般）」（access が無くても）', () => {
    expect(isGeneral({ amenity: 'parking', fee: 'yes' })).toBe(true)
    expect(isGeneral({ amenity: 'parking', fee: 'yes', access: 'private' })).toBe(true)
    expect(isMonthly({ amenity: 'parking', fee: 'yes' })).toBe(false)
    // fee=yes ではない（no / customers 等）は一般にしない
    expect(isGeneral({ amenity: 'parking', fee: 'no' })).toBe(false)
  })

  it('名前あり（access/fee 無し）は「駐車場（一般）」', () => {
    expect(isGeneral({ amenity: 'parking', name: '梅田パーキング' })).toBe(true)
    expect(isMonthly({ amenity: 'parking', name: '梅田パーキング' })).toBe(false)
  })

  it('access=private は名前があり「駐車場（月極・専用）」', () => {
    expect(isMonthly({ amenity: 'parking', name: '月極駐車場', access: 'private' })).toBe(true)
    expect(isGeneral({ amenity: 'parking', name: '月極駐車場', access: 'private' })).toBe(false)
  })

  it('access=no は名前があり「駐車場（月極・専用）」', () => {
    expect(isMonthly({ amenity: 'parking', name: '関係者専用', access: 'no' })).toBe(true)
    expect(isGeneral({ amenity: 'parking', name: '関係者専用', access: 'no' })).toBe(false)
  })

  it('名前・access・fee ともに無しは「駐車場（月極・専用）」', () => {
    expect(isMonthly({ amenity: 'parking' })).toBe(true)
    expect(isGeneral({ amenity: 'parking' })).toBe(false)
  })

  it(' amenity=parking 以外はどちらにも一致しない', () => {
    expect(isGeneral({ amenity: 'bicycle_parking', access: 'yes' })).toBe(false)
    expect(isMonthly({ amenity: 'bicycle_parking' })).toBe(false)
  })

  it('完全性: 任意の access/fee/name の組み合わせで必ずどちらか一方だけに一致する', () => {
    // access: 無し / yes / no / private / customers / permissive / design（未知値）
    // fee:    無し / yes / no / customers
    // name:   有り / 無し
    const accessValues = [undefined, 'yes', 'no', 'private', 'customers', 'permissive', 'designated']
    const feeValues = [undefined, 'yes', 'no', 'customers']
    for (const access of accessValues) {
      for (const fee of feeValues) {
        for (const name of [undefined, 'テスト駐車場']) {
          const tags = { amenity: 'parking' }
          if (access !== undefined) tags.access = access
          if (fee !== undefined) tags.fee = fee
          if (name !== undefined) tags.name = name
          const general = isGeneral(tags)
          const monthly = isMonthly(tags)
          // 漏れなく・重複なく分割されること
          expect(general || monthly, `どちらかに一致しない: ${JSON.stringify(tags)}`).toBe(true)
          expect(general && monthly, `両方に一致する: ${JSON.stringify(tags)}`).toBe(false)
          // ルールの仕様どおりの側にあること
          const shouldGeneral =
            ['yes', 'permissive', 'customers'].includes(access) ||
            fee === 'yes' ||
            (name !== undefined && !['private', 'no'].includes(access))
          expect(general, `一般の判定違い: ${JSON.stringify(tags)}`).toBe(shouldGeneral)
        }
      }
    }
  })
})

describe('parking-split: Overpass QL 生成（categoryToQueryFilter）', () => {
  it('parking_general は access/fee/name の3ブランチの union クエリになる', () => {
    const { unionFilters } = categoryToQueryFilter(getCategoryById('parking_general'))
    expect(unionFilters).toHaveLength(3)
    // and（同じ角括弧内の正条件）/ require name / exclude access private・no
    expect(unionFilters[0]).toContain('amenity=parking')
    expect(unionFilters[0]).toContain('access~"^(yes|permissive|customers)$"')
    expect(unionFilters[1]).toContain('fee=yes')
    expect(unionFilters[2]).toContain('][name')
    expect(unionFilters[2]).toContain('access!~"^(private|no)$"')
  })

  it('parking_monthly は access private/no（fee=yes 除く）と name 無しブランチの union になる', () => {
    const { unionFilters } = categoryToQueryFilter(getCategoryById('parking_monthly'))
    expect(unionFilters).toHaveLength(2)
    expect(unionFilters[0]).toContain('amenity=parking')
    expect(unionFilters[0]).toContain('access~"^(private|no)$"')
    expect(unionFilters[0]).toContain('fee!~"^(yes)$"')
    // name 無し（[!name]）＋ fee=yes・access yes/permissive/customers の除外
    expect(unionFilters[1]).toContain('[!name')
    expect(unionFilters[1]).toContain('fee!~"^(yes)$"')
    expect(unionFilters[1]).toContain('access!~"^(yes|permissive|customers)$"')
  })

  it('QL と categoryMatchesElement の判定が一致する（QL の各ブランチをタグで再現して検証）', () => {
    // QL の角括弧条件を「タグ集合への評価」に変換して一致を確認する。
    // [key=v] / [key~"^(v1|v2)$"] / [key] / [key!~"^(...)$"] / [!key]
    const matchesClause = (clause, tags) => {
      const c = clause.replace(/^\[|\]$/g, '')
      if (c.startsWith('!')) return !Object.hasOwn(tags, c.slice(1))
      const neg = c.includes('!~')
      const hasTilde = c.includes('~')
      const hasEq = c.includes('=')
      if (!neg && !hasTilde && !hasEq) return Object.hasOwn(tags, c) // [key] の存在
      const op = neg ? '!~' : hasTilde ? '~' : '='
      const idx = c.indexOf(op)
      const key = c.slice(0, idx)
      const raw = c.slice(idx + op.length)
      // "^(v1|v2)$" / "v1" の形式から値の集合を取り出す
      const pattern = raw.replace(/^"/, '').replace(/"$/, '').replace(/^\^\(/, '').replace(/\)\$$/, '')
      const has = Object.hasOwn(tags, key)
      const matchesValue = has && pattern.split('|').includes(tags[key])
      return neg ? !(has && matchesValue) : matchesValue
    }
    for (const id of ['parking_general', 'parking_monthly']) {
      const { unionFilters } = categoryToQueryFilter(getCategoryById(id))
      const matchesQl = (tags) => unionFilters.some(evalFilters(unionFilters)(tags))
      const accessValues = [undefined, 'yes', 'no', 'private', 'customers', 'permissive', 'designated']
      const feeValues = [undefined, 'yes', 'no', 'customers']
      for (const access of accessValues) {
        for (const fee of feeValues) {
          for (const name of [undefined, 'テスト駐車場']) {
            const tags = { amenity: 'parking' }
            if (access !== undefined) tags.access = access
            if (fee !== undefined) tags.fee = fee
            if (name !== undefined) tags.name = name
            const matchesQl = (t) =>
              unionFilters.some((f) => f.split('][').every((clause) => matchesClause(clause, t)))
            // 生成QLの評価と categoryMatchesElement が全組み合わせで一致する
            expect(matchesQl(tags), `QLと判定の不一致: ${id} ${JSON.stringify(tags)}`).toBe(
              categoryMatchesElement(id, { type: 'node', id: 1, tags })
            )
          }
        }
      }
    }
  })
})

describe('parking-split: 施設カードの種別名表示（facilityLabels.js）', () => {
  it('access=yes は「駐車場（一般）」', () => {
    const r = { type: 'node', id: 1, tags: { amenity: 'parking', access: 'yes' } }
    expect(facilityTypeLabel(r)).toBe('駐車場（一般）')
    expect(facilityCategoryId(r)).toBe('parking_general')
  })

  it('fee=yes は「駐車場（一般）」', () => {
    const r = { type: 'node', id: 2, tags: { amenity: 'parking', fee: 'yes' } }
    expect(facilityTypeLabel(r)).toBe('駐車場（一般）')
    expect(facilityCategoryId(r)).toBe('parking_general')
  })

  it('名前ありは「駐車場（一般）」', () => {
    const r = { type: 'node', id: 3, tags: { amenity: 'parking', name: '梅田パーキング' } }
    expect(facilityTypeLabel(r)).toBe('駐車場（一般）')
    expect(facilityCategoryId(r)).toBe('parking_general')
  })

  it('access=private（名前ありでも）は「駐車場（月極・専用）」', () => {
    const r = { type: 'node', id: 4, tags: { amenity: 'parking', name: '月極', access: 'private' } }
    expect(facilityTypeLabel(r)).toBe('駐車場（月極・専用）')
    expect(facilityCategoryId(r)).toBe('parking_monthly')
  })

  it('名前・access・fee ともに無しは「駐車場（月極・専用）」', () => {
    const r = { type: 'node', id: 5, tags: { amenity: 'parking' } }
    expect(facilityTypeLabel(r)).toBe('駐車場（月極・専用）')
    expect(facilityCategoryId(r)).toBe('parking_monthly')
  })

  it('立体駐車場（parking=multi-storey）も2種別の判定対象になる（種別名は新しい2名）', () => {
    const r = { type: 'way', id: 6, tags: { amenity: 'parking', parking: 'multi-storey', access: 'customers' } }
    expect(facilityTypeLabel(r)).toBe('駐車場（一般）')
    expect(facilityCategoryId(r)).toBe('parking_general')
  })
})

describe('parking-split: 初期表示（resultFilters.js の初期除外）', () => {
  it('「移動・交通」の初期検索では「駐車場（月極・専用）」を除外する', () => {
    const results = [
      { tags: { amenity: 'parking', access: 'yes' } },
      { tags: { amenity: 'parking' } },
    ]
    const filter = initialCategoryFilterForPurpose('移動・交通', results)
    expect(filter).toEqual(['駐車場（一般）'])
  })

  it('結果に月極・専用が無ければ初期フィルタは設定しない（null）', () => {
    const results = [{ tags: { amenity: 'parking', access: 'yes' } }]
    expect(initialCategoryFilterForPurpose('移動・交通', results)).toBeNull()
  })

  it('月極・専用を種別詳細の絞り込みで選べる（カテゴリIDとして存在する）', () => {
    expect(getCategoryById('parking_monthly')).toBeTruthy()
  })

  it('categoryTypeLabel は2種別それぞれのカテゴリラベルを返す', () => {
    // 合成タグ {amenity:'parking'} だと月極・専用側に倒れるため、
    // 種別IDからの解決はカテゴリのラベルをそのまま使う
    expect(categoryTypeLabel('parking_general')).toBe('駐車場（一般）')
    expect(categoryTypeLabel('parking_monthly')).toBe('駐車場（月極・専用）')
  })
})