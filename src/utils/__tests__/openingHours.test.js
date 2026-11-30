/**
 * opening_hours 日本語化（表示用）のテスト
 *
 * 変換例・フォールバック・空入力の挙動を確認する。
 * データ自体（元の opening_hours 値）は変更しない。表示のみ変換する。
 */
import { describe, it, expect } from 'vitest'
import { formatOpeningHoursJa } from '../openingHours'

describe('formatOpeningHoursJa', () => {
  it('空・null・undefined はそのまま返す（呼び出し側の truthy 判定を壊さない）', () => {
    expect(formatOpeningHoursJa('')).toBe('')
    expect(formatOpeningHoursJa(null)).toBeNull()
    expect(formatOpeningHoursJa(undefined)).toBeUndefined()
  })

  it('変換できない複雑な構文は原文のまま（フォールバック）', () => {
    // 月名を含む
    expect(formatOpeningHoursJa('Jan-Mar Mo 09:00-17:00')).toBe('Jan-Mar Mo 09:00-17:00')
    // week 指定
    expect(formatOpeningHoursJa('week 1 Mo 09:00-17:00')).toBe('week 1 Mo 09:00-17:00')
    // sunrise/sunset
    expect(formatOpeningHoursJa('sunrise-sunset')).toBe('sunrise-sunset')
    // 引用符コメント
    expect(formatOpeningHoursJa('Mo-Fr 09:00-17:00 "lunch break"')).toBe(
      'Mo-Fr 09:00-17:00 "lunch break"'
    )
  })

  it('変換できるルールとできないルールが混ざると、できない側だけ原文のまま', () => {
    // フォールバックはルールごと原文に戻す（部分的な変換は残さない）
    expect(formatOpeningHoursJa('Mo-Fr 09:00-17:00; week 1 09:00-17:00')).toBe(
      '月〜金 9:00〜17:00／week 1 09:00-17:00'
    )
  })
})
