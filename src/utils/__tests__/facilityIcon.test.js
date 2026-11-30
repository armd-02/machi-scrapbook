import { describe, it, expect } from 'vitest'
import { getFacilityIcon, facilityIconUrl, normalizeIconName } from '../facilityIcon'

// コミュニティマップメーカー（cmapmaker）の poilib.js getIcon 挙動と一致させるための単体テスト。
// 対応表（markerIcons.js）の実値を使って判定の優先順を検証する。

describe('getFacilityIcon: 判定の優先順', () => {
  it('{ tags: {...} } 形状のオブジェクトでも内側の tags を使う（コピー元と同じ許容）', () => {
    expect(getFacilityIcon({ tags: { amenity: 'cafe' } })).toBe('cafe.png')
  })
})

describe('normalizeIconName: .svg → .png', () => {
  it('.svg で終わる名前は .png に置き換わる', () => {
    expect(normalizeIconName('icon.svg')).toBe('icon.png')
  })

  it('.png・空・falsy はそのまま（空文字）', () => {
    expect(normalizeIconName('icon.png')).toBe('icon.png')
    expect(normalizeIconName('')).toBe('')
    expect(normalizeIconName(null)).toBe('')
    expect(normalizeIconName(undefined)).toBe('')
  })
})

describe('facilityIconUrl: base を考慮した URL 組み立て', () => {
  it('import.meta.env.BASE_URL + icons/<ファイル名> を返す', () => {
    expect(facilityIconUrl('cafe.png')).toBe(`${import.meta.env.BASE_URL}icons/cafe.png`)
  })
})
