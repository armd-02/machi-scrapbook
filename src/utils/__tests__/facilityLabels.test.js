import { describe, expect, it } from 'vitest'
import { facilityTypeLabel } from '../facilityLabels'

describe('施設種別ラベル（iD プリセット由来の生成テーブル）', () => {
  it('礼拝施設の種別ラベルはプリセット通り（宗教別に分かれる）', () => {
    // 上書き表は削除済み（2026-12-08 ユーザー決定）。amenity=place_of_worship
    // はプリセットの日本語名をそのまま使う（種別詳細の label「寺院・神社」とは別物）。
    expect(facilityTypeLabel({ tags: { amenity: 'place_of_worship' } })).toBe('宗教施設全般')
    expect(facilityTypeLabel({ tags: { amenity: 'place_of_worship', religion: 'shinto' } })).toBe('神社')
    expect(facilityTypeLabel({ tags: { amenity: 'place_of_worship', religion: 'buddhist' } })).toBe('仏教寺院')
    expect(facilityTypeLabel({ tags: { amenity: 'place_of_worship', religion: 'christian' } })).toBe('キリスト教の教会')
  })

  it('建物タグだけの寺院・神社・教会も施設種別ごとにまとめる', () => {
    expect(facilityTypeLabel({ tags: { building: 'shrine' } })).toBe('神社')
    expect(facilityTypeLabel({
      tags: { amenity: 'place_of_worship', building: 'shrine' },
    })).toBe('神社')
    expect(facilityTypeLabel({ tags: { building: 'temple' } })).toBe('寺院')
    expect(facilityTypeLabel({ tags: { building: 'church' } })).toBe('教会')
    expect(facilityTypeLabel({
      tags: { amenity: 'place_of_worship', religion: 'hindu', building: 'temple' },
    })).toBe('ヒンドゥー教寺院')
  })

  it('代表的な単一タグのラベルを固定する', () => {
    // 水飲み場アプリの根幹ラベル。旧 hand-written 辞書では「饮水」等だったが、
    // iD 日本語訳どおり「水飲み場」に固定する。
    expect(facilityTypeLabel({ tags: { amenity: 'drinking_water' } })).toBe('水飲み場')
    expect(facilityTypeLabel({ tags: { amenity: 'fountain' } })).toBe('噴水')
    // 種別詳細の表記変更（公共トイレ → トイレ）と一致させる
    expect(facilityTypeLabel({ tags: { amenity: 'toilets' } })).toBe('トイレ')
    expect(facilityTypeLabel({ tags: { amenity: 'cafe' } })).toBe('喫茶店')
    expect(facilityTypeLabel({ tags: { amenity: 'restaurant' } })).toBe('レストラン全般')
    expect(facilityTypeLabel({ tags: { amenity: 'bench' } })).toBe('ベンチ')
    expect(facilityTypeLabel({ tags: { amenity: 'dentist' } })).toBe('歯医者')
    expect(facilityTypeLabel({ tags: { railway: 'station' } })).toBe('鉄道の停車場/駅')
  })

  it('複数タグのプリセットは最も具体的なものが勝つ', () => {
    // amenity=toilets 単体は「トイレ」だが、追加タグでより具体的な
    // プリセット（水洗トイレ等）に解決される。
    expect(facilityTypeLabel({ tags: { amenity: 'toilets', 'toilets:disposal': 'flush' } })).toBe('水洗トイレ')
    // 食事系は cuisine タグでジャンル別ラベルになる（単体は「レストラン全般」）
    expect(facilityTypeLabel({ tags: { amenity: 'restaurant', cuisine: 'ramen' } })).toBe('レストラン・ラーメン')
    expect(facilityTypeLabel({ tags: { amenity: 'cafe', cuisine: 'tea' } })).toBe('ティールーム')
  })

  it('プリセットに無いタグは生値にフォールバックする', () => {
    // 未知の値はそのまま生値が出る（辞書・カテゴリ照合も外れる）
    expect(facilityTypeLabel({ tags: { amenity: 'unknown_xyz' } })).toBe('unknown_xyz')
  })
})