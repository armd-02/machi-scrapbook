import { describe, it, expect } from 'vitest'
import { CATEGORIES } from '../../data/categories'
import { primaryTagForCategory, categoryIdForPrimaryTag } from '../categoryTag'

const FACILITY_KEYS = [
  'amenity', 'shop', 'office', 'tourism', 'leisure', 'healthcare', 'craft',
  'historic', 'emergency', 'man_made', 'public_transport', 'railway',
  'aeroway', 'building', 'sport'
]

describe('primaryTagForCategory', () => {
  it.each(CATEGORIES)('$id の代表タグを返す（バリアフリー・入口・門と複合条件は対象外）', ({ id, logic }) => {
    const tag = primaryTagForCategory(id)
    // barrier_free は検索専用、entrance_gate は分類の受け皿（entrance-gate-category）で
    // 代表タグなし。両方とも LocalFacilityAddPanel の種別セレクトにも出ない。
    if (id === 'barrier_free' || id === 'entrance_gate' || logic === 'and') {
      expect(tag).toBeNull()
      return
    }
    expect(tag).toEqual({ key: expect.any(String), value: expect.any(String) })
    expect(FACILITY_KEYS).toContain(tag.key)
    expect(tag.value.length).toBeGreaterThan(0)
  })

  it.each([
    ['food_drink', 'amenity', 'restaurant'],
    ['retail', 'shop', 'yes'],
    ['transport', 'railway', 'station'],
    ['convenience', 'shop', 'convenience'],
    ['company_office', 'office', 'company']
  ])('%s は固定の代表タグ %s=%s を返す', (id, key, value) => {
    expect(primaryTagForCategory(id)).toEqual({ key, value })
  })

  it.each([
    ['cafe', 'amenity', 'cafe'],
    ['library', 'amenity', 'library'],
    ['toilets', 'amenity', 'toilets'],
    ['primary_school', 'amenity', 'primary_school'],
    ['vending_machine', 'amenity', 'vending_machine']
  ])('%s は %s=%s を返す', (id, key, value) => {
    expect(primaryTagForCategory(id)).toEqual({ key, value })
  })

  it.each(['barrier_free', 'unknown_category'])('%s は null を返す', (id) => {
    expect(primaryTagForCategory(id)).toBeNull()
  })
})

describe('categoryIdForPrimaryTag', () => {
  it('代表タグが一致する種別詳細の ID を返す', () => {
    expect(categoryIdForPrimaryTag({ amenity: 'cafe' })).toBe('cafe')
    expect(categoryIdForPrimaryTag({ amenity: 'restaurant' })).toBe('restaurant')
    expect(categoryIdForPrimaryTag({ shop: 'convenience' })).toBe('convenience')
    expect(categoryIdForPrimaryTag({ amenity: 'library' })).toBe('library')
    expect(categoryIdForPrimaryTag({ amenity: 'vending_machine' })).toBe('vending_machine')
  })

  it('同じ代表タグを持つ複数の種別では CATEGORIES の先頭を返す（restaurant は food_drink より先）', () => {
    // food_drink の代表タグは amenity=restaurant（Overrides）であり、
    // restaurant と同じ。CATEGORIES 順序では restaurant が先頭。
    expect(categoryIdForPrimaryTag({ amenity: 'restaurant' })).toBe('restaurant')
  })

  it('一致しないタグは null を返す', () => {
    expect(categoryIdForPrimaryTag({ amenity: 'unknown_value' })).toBe(null)
    expect(categoryIdForPrimaryTag({ amenity: 'cafe', extra: 'tag' })).toBe('cafe') // 余分なタグは無視
    expect(categoryIdForPrimaryTag({ shop: 'convenience' })).toBe('convenience') // amenity が無しくてもOK
  })

  it.each([null, undefined, {}, [], 'amenity', 42])('タグが無い・不正な値は null を返す', (tags) => {
    expect(categoryIdForPrimaryTag(tags)).toBe(null)
  })

  it('barrier_free は代表タグを持たないため、逆引きの対象外', () => {
    const bfTag = primaryTagForCategory('barrier_free')
    expect(bfTag).toBeNull()
    expect(categoryIdForPrimaryTag(bfTag)).toBe(null)
  })

  it.each(CATEGORIES.filter((c) => c.id !== 'barrier_free' && c.id !== 'entrance_gate' && c.logic !== 'and'))('%s の代表タグから、代表タグを持つ種別の ID が逆引きできる', (category) => {
    const tag = primaryTagForCategory(category.id)
    expect(tag).not.toBeNull()
    const found = categoryIdForPrimaryTag({ [tag.key]: tag.value })
    expect(found).toEqual(expect.any(String))
    // 同じ代表タグを持つ別種別が存在する場合（例: food_drink/restaurant）、
    // 先頭一致の ID が返されても、その代表タグは一致する
    expect(primaryTagForCategory(found)).toEqual(tag)
  })
})
