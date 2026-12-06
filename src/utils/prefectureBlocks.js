// (#xx) 都道府県選択を「地方ブロック別チップ一覧」に置き換えた際の補助。
//
// 47都道府県を8つの地方ブロックに割り当て、ブロックの表示順と、ブロック内の
// 都道府県コード順（北から南）で並べる。従来の PrefectureTileMap（タイル地図）
// は削除し、通常の DOM ボタン（チップ）で選択する。
//
// データは MunicipalitySearch 側が municipalities.json から生成した
// PREFECTURES（[{ code, name }]、コード順で済み）をそのまま受け取る。
// 外部データは導入しない。

// 地方ブロック（表示順: 北海道 → 九州・沖縄）。
// codes はブロック内の都道府県コード（昇序）。全47都道府県が過不足なく1回ずつ。
export const PREFECTURE_BLOCKS = [
  { label: '北海道', codes: ['01'] },
  { label: '東北', codes: ['02', '03', '04', '05', '06', '07'] },
  { label: '関東', codes: ['08', '09', '10', '11', '12', '13', '14'] },
  { label: '中部', codes: ['15', '16', '17', '18', '19', '20', '21', '22', '23'] },
  { label: '近畿', codes: ['24', '25', '26', '27', '28', '29', '30'] },
  { label: '中国', codes: ['31', '32', '33', '34', '35'] },
  { label: '四国', codes: ['36', '37', '38', '39'] },
  { label: '九州・沖縄', codes: ['40', '41', '42', '43', '44', '45', '46', '47'] }
]

/**
 * 都道府県リストを地方ブロックに割り当てる。
 * @param {Array<{code: string, name: string}>} prefectures PREFECTURES（コード順で済み）
 * @returns {Array<{label: string, prefectures: Array<{code: string, name: string}>>}>}
 *   ブロック順の配列。各ブロックの prefectures はコード順（北から南）に並ぶ。
 *   データに無いコードは安全に欠落する（データ不足で崩れない）。
 */
export function getPrefectureBlocks(prefectures) {
  const byCode = new Map()
  for (const p of (prefectures || [])) {
    if (p && p.code && !byCode.has(p.code)) byCode.set(p.code, p)
  }
  return PREFECTURE_BLOCKS.map((block) => ({
    label: block.label,
    prefectures: block.codes
      .map((code) => byCode.get(code))
      .filter(Boolean)
      .sort((a, b) => a.code.localeCompare(b.code))
  }))
}
