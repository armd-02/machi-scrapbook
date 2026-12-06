// @vitest-environment node
/**
 * (#xx) 都道府県選択を地方ブロック別チップ一覧にしたときの補助ロジック
 * (prefectureBlocks) の単体テスト
 *
 * 47都道府県が8ブロックに正しく分けられ、ブロック順・ブロック内コード順で
 * 並ぶことを検証する。
 */
import { describe, it, expect } from 'vitest'
import { PREFECTURE_BLOCKS, getPrefectureBlocks } from '../prefectureBlocks'

// 全47都道府県コード（01〜47）
const ALL_CODES = Array.from({ length: 47 }, (_, i) => String(i + 1).padStart(2, '0'))

// 実データと同一のコード→県名マッピング
const PREF_NAMES = {
  '01': '北海道', '02': '青森県', '03': '岩手県', '04': '宮城県', '05': '秋田県',
  '06': '山形県', '07': '福島県', '08': '茨城県', '09': '栃木県', '10': '群馬県',
  '11': '埼玉県', '12': '千葉県', '13': '東京都', '14': '神奈川県', '15': '新潟県',
  '16': '富山県', '17': '石川県', '18': '福井県', '19': '山梨県', '20': '長野県',
  '21': '岐阜県', '22': '静岡県', '23': '愛知県', '24': '三重県', '25': '滋賀県',
  '26': '京都府', '27': '大阪府', '28': '兵庫県', '29': '奈良県', '30': '和歌山県',
  '31': '鳥取県', '32': '島根県', '33': '岡山県', '34': '広島県', '35': '山口県',
  '36': '徳島県', '37': '香川県', '38': '愛媛県', '39': '高知県', '40': '福岡県',
  '41': '佐賀県', '42': '長崎県', '43': '熊本県', '44': '大分県', '45': '宮崎県',
  '46': '鹿児島県', '47': '沖縄県'
}

// PREFECTURES（MunicipalitySearch が生成する形: [{code, name}]、コード順）
function makePrefectures() {
  return ALL_CODES.map((code) => ({ code, name: PREF_NAMES[code] }))
}

describe('PREFECTURE_BLOCKS 定義', () => {
  it('8ブロックで構成される', () => {
    expect(PREFECTURE_BLOCKS).toHaveLength(8)
  })

  it('ブロックの表示順は 北海道 → 九州・沖縄', () => {
    expect(PREFECTURE_BLOCKS.map((b) => b.label)).toEqual([
      '北海道', '東北', '関東', '中部', '近畿', '中国', '四国', '九州・沖縄'
    ])
  })

  it('47都道府県コードが過不足なく1回ずつ現れる（01〜47）', () => {
    const all = PREFECTURE_BLOCKS.flatMap((b) => b.codes)
    expect(all).toHaveLength(47)
    expect(new Set(all).size).toBe(47) // 重複なし
    expect(all).toEqual(ALL_CODES) // 欠落なし
  })

  it('各ブロックの codes は昇順（北から南）で並ぶ', () => {
    for (const b of PREFECTURE_BLOCKS) {
      const sorted = [...b.codes].sort((a, c) => a.localeCompare(c))
      expect(b.codes).toEqual(sorted)
    }
  })
})

describe('getPrefectureBlocks', () => {
  it('全47都道府県を8ブロックに正しく分け、ブロック順・ブロック内コード順で並べる', () => {
    const blocks = getPrefectureBlocks(makePrefectures())
    expect(blocks).toHaveLength(8)

    // ブロックの表示順（ラベル）
    expect(blocks.map((b) => b.label)).toEqual([
      '北海道', '東北', '関東', '中部', '近畿', '中国', '四国', '九州・沖縄'
    ])

    // 全47件が1回ずつ（過不足なく）
    const all = blocks.flatMap((b) => b.prefectures.map((p) => p.code))
    expect(all).toHaveLength(47)
    expect(new Set(all).size).toBe(47)

    // ブロック順・ブロック内コード順で全体が01〜47の順になる
    expect(all).toEqual(ALL_CODES)
  })

  it('各ブロックに正しい県が割り当てられる', () => {
    const blocks = getPrefectureBlocks(makePrefectures())
    const byLabel = Object.fromEntries(blocks.map((b) => [b.label, b.prefectures.map((p) => p.code)]))
    expect(byLabel['北海道']).toEqual(['01'])
    expect(byLabel['東北']).toEqual(['02', '03', '04', '05', '06', '07'])
    expect(byLabel['関東']).toEqual(['08', '09', '10', '11', '12', '13', '14'])
    expect(byLabel['中部']).toEqual(['15', '16', '17', '18', '19', '20', '21', '22', '23'])
    expect(byLabel['近畿']).toEqual(['24', '25', '26', '27', '28', '29', '30'])
    expect(byLabel['中国']).toEqual(['31', '32', '33', '34', '35'])
    expect(byLabel['四国']).toEqual(['36', '37', '38', '39'])
    expect(byLabel['九州・沖縄']).toEqual(['40', '41', '42', '43', '44', '45', '46', '47'])
  })

  it('県名（name）を正しく保持する', () => {
    const blocks = getPrefectureBlocks(makePrefectures())
    const osaka = blocks.find((b) => b.label === '近畿').prefectures.find((p) => p.code === '27')
    expect(osaka.name).toBe('大阪府')
    const okinawa = blocks.find((b) => b.label === '九州・沖縄').prefectures.find((p) => p.code === '47')
    expect(okinawa.name).toBe('沖縄県')
  })

  it('データに無いコードは安全に欠落する（データ不足で崩れない）', () => {
    const blocks = getPrefectureBlocks([{ code: '27', name: '大阪府' }, { code: '47', name: '沖縄県' }])
    const all = blocks.flatMap((b) => b.prefectures.map((p) => p.code))
    expect(all).toEqual(['27', '47'])
    // ブロックは8つ残り、該当ブロックにのみ配置される
    expect(blocks).toHaveLength(8)
    expect(blocks.find((b) => b.label === '近畿').prefectures.map((p) => p.code)).toEqual(['27'])
    expect(blocks.find((b) => b.label === '九州・沖縄').prefectures.map((p) => p.code)).toEqual(['47'])
  })

  it('空・null の入力は8ブロック（それぞれ空）を返し、崩れない', () => {
    for (const input of [undefined, null, []]) {
      const blocks = getPrefectureBlocks(input)
      expect(blocks).toHaveLength(8)
      expect(blocks.flatMap((b) => b.prefectures)).toHaveLength(0)
    }
  })
})
