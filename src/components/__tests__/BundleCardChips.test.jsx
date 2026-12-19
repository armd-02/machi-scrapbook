// @vitest-environment jsdom
/**
 * (card-unify) 束ねカード共通チップ（BundleChip / TactileBadge）のテスト。
 *
 * 検索結果の束ねカード（BarrierFreeBundleCard）とスクラップブック内の
 * 束ねカード（MemochoBundleCard）で重複していたチップ表示を共通化した。
 * - BundleChip: ベージュのニュートラルチップ（種別・区間数・合計延長）
 * - TactileBadge: 点字ブロック 有/無/未記録（'yes'/'no'/それ以外）。
 *   色だけに頼らない文字ラベル（design-p3）。
 */
import React from 'react'
import { describe, it, expect, afterEach } from 'vitest'
import { render, cleanup } from '@testing-library/react'
import { BundleChip, TactileBadge } from '../BundleCardChips'

afterEach(cleanup)

describe('BundleChip: ニュートラルチップ', () => {
  it('children を表示し、共通クラス（ベージュのピル）を持つ', () => {
    render(<BundleChip>3区間</BundleChip>)
    const chip = document.querySelector('span')
    expect(chip.textContent).toBe('3区間')
    expect(chip.className).toContain('rounded-full')
    expect(chip.className).toContain('bg-[#f3e8cf]')
    expect(chip.className).toContain('text-xs')
  })
})

describe('TactileBadge: 点字ブロック状態チップ', () => {
  it('tactile="yes" は「点字ブロック 有」（緑系）', () => {
    render(<TactileBadge tactile="yes" />)
    const chip = document.querySelector('span')
    expect(chip.textContent).toBe('点字ブロック 有')
    expect(chip.className).toContain('bg-emerald-50')
    expect(chip.className).toContain('text-emerald-700')
  })

  it('tactile="no" は「点字ブロック 無」（赤系）', () => {
    render(<TactileBadge tactile="no" />)
    const chip = document.querySelector('span')
    expect(chip.textContent).toBe('点字ブロック 無')
    expect(chip.className).toContain('bg-red-50')
  })

  it('tactile 未記録（undefined / 未知の値）は「点字ブロック 未記録」（グレー）', () => {
    const { unmount } = render(<TactileBadge tactile={undefined} />)
    expect(document.querySelector('span').textContent).toBe('点字ブロック 未記録')
    expect(document.querySelector('span').className).toContain('bg-slate-100')
    unmount()
    render(<TactileBadge tactile="missing" />)
    expect(document.querySelector('span').textContent).toBe('点字ブロック 未記録')
  })
})