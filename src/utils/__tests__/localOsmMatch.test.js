/**
 * (#77 第3段階-2) findOsmMatchForLocal の単体テスト
 * - 完全一致 / 部分一致（うおまん ⊂ 旬魚旬彩うおまん）
 * - 距離 150m を超える候補は使わない
 * - 種別（主タグ値）の食い違いは候補から外す（片方が未設定なら判定対象外）
 * - 候補が複数なら最寄りを返す
 */
import { describe, it, expect } from 'vitest'
import { findOsmMatchForLocal } from '../localOsmMatch'

const LOCAL = {
  type: 'local',
  id: 'uuid-1',
  name: 'うおまん',
  lat: 34.6075,
  lon: 135.5561,
  tags: { name: 'うおまん', amenity: 'restaurant' },
}

function result(overrides = {}) {
  return {
    type: 'node',
    id: 1,
    lat: 34.6075,
    lon: 135.5561,
    name: 'うおまん',
    tags: { name: 'うおまん', amenity: 'restaurant' },
    ...overrides,
  }
}

describe('findOsmMatchForLocal', () => {
  it('名前が完全一致すれば一致する', () => {
    const match = findOsmMatchForLocal(LOCAL, [result()])
    expect(match).not.toBeNull()
    expect(match.id).toBe(1)
  })

  it('部分一致でもよい（うおまん ⊂ 旬魚旬彩うおまん）', () => {
    const far = result({
      id: 2,
      name: '旬魚旬彩うおまん',
      tags: { name: '旬魚旬彩うおまん', amenity: 'restaurant' },
      // 約110m 東
      lon: 135.5573,
    })
    const match = findOsmMatchForLocal(LOCAL, [far])
    expect(match).not.toBeNull()
    expect(match.id).toBe(2)
  })

  it('正規化（前後空白・連続空白）のあとに比較する', () => {
    const padded = result({ name: '　うおまん  ', tags: { name: '　うおまん  ' } })
    expect(findOsmMatchForLocal(LOCAL, [padded])).not.toBeNull()
    const spaced = result({
      name: '旬魚 旬彩 うおまん',
      tags: { name: '旬魚 旬彩 うおまん' },
    })
    // 正規化しても「うおまん」を含むので部分一致
    expect(findOsmMatchForLocal(LOCAL, [spaced])).not.toBeNull()
  })

  it('距離 150m を超える候補は一致しない', () => {
    // 約220m 東
    const far = result({ lon: 135.5585 })
    expect(findOsmMatchForLocal(LOCAL, [far])).toBeNull()
  })

  it('名前が一致しなくても一致しない', () => {
    const other = result({ name: '-other', tags: { name: 'other' } })
    expect(findOsmMatchForLocal(LOCAL, [other])).toBeNull()
  })

  it('候補の名前が空なら対象外', () => {
    const unnamed = result({ name: undefined, tags: {} })
    expect(findOsmMatchForLocal(LOCAL, [unnamed])).toBeNull()
  })

  it('ローカル施設の名前が空なら照合しない', () => {
    const anonymous = { ...LOCAL, name: '', tags: {} }
    expect(findOsmMatchForLocal(anonymous, [result()])).toBeNull()
  })

  it('種別（amenity）が食い違う候補は候補から外す', () => {
    const mismatch = result({ tags: { name: 'うおまん', amenity: 'cafe' } })
    expect(findOsmMatchForLocal(LOCAL, [mismatch])).toBeNull()
  })

  it('種別が片方にしかない場合は名前と距離だけで判定する', () => {
    const noType = result({ tags: { name: 'うおまん' } })
    expect(findOsmMatchForLocal(LOCAL, [noType])).not.toBeNull()
    // ローカル側が種別なしでも同様に判定する
    const noLocalType = { ...LOCAL, tags: { name: 'うおまん' } }
    expect(findOsmMatchForLocal(noLocalType, [result()])).not.toBeNull()
  })

  it('主タグが種別でなくとも一致しうる（shop 等）', () => {
    const local = { ...LOCAL, tags: { name: 'うおまん', shop: 'seafood' } }
    const same = result({ tags: { name: 'うおまん', shop: 'seafood' } })
    expect(findOsmMatchForLocal(local, [same])).not.toBeNull()
    const different = result({ tags: { name: 'うおまん', shop: 'bakery' } })
    expect(findOsmMatchForLocal(local, [different])).toBeNull()
  })

  it('候補が複数あれば最も近いものを返す', () => {
    const near = result({ id: 10, lon: 135.5562, tags: { name: 'うおまん' } }) // ほぼ同名・最寄
    const mid = result({ id: 20, lon: 135.5570, name: 'その他うおまん', tags: { name: 'その他うおまん' } })
    const far = result({ id: 30, lon: 135.5572, name: 'うおまん本店', tags: { name: 'うおまん本店' } })
    const match = findOsmMatchForLocal(LOCAL, [far, mid, near])
    expect(match).not.toBeNull()
    expect(match.id).toBe(10)
  })

  it('座標を欠く候補・ローカルは一致しない', () => {
    expect(findOsmMatchForLocal(LOCAL, [{ ...result(), lat: undefined }])).toBeNull()
    expect(findOsmMatchForLocal({ ...LOCAL, lat: undefined }, [result()])).toBeNull()
  })

  it('配列でない・null 入力では null を返す', () => {
    expect(findOsmMatchForLocal(null, [result()])).toBeNull()
    expect(findOsmMatchForLocal(LOCAL, null)).toBeNull()
    expect(findOsmMatchForLocal(LOCAL, [])).toBeNull()
  })
})