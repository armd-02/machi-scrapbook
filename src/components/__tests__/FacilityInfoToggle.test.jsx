// @vitest-environment jsdom
/**
 * (facility-info-button-smaller)「施設情報」開閉ボタン（FacilityInfoToggle）の
 * チップ同一サイズテスト（ユーザー指摘 2026-12-21: 大きすぎる → 右下の
 * 公式/Wikiチップと同じサイズ・余白にする）。
 *
 * - 見た目は FacilityCornerIcons の「Wiki」「公式」チップと同一
 *   （h-5・px-1.5・text-[10px]・font-semibold・rounded-full・ring-1・
 *   shadow-sm・閉時は bg-white/95 + ring-slate-300）。
 * - 開いているときは primary-600 の塗り＋白文字で開閉状態を区別する。
 * - 開閉のシェブロン（閉 ▸ / 開 ▾）と aria-expanded は従来どおり。
 * - タップ領域は疑似要素 .tap-44（44x44）で確保し、見た目はチップサイズのまま。
 * - 右下チップ列（pointer-events-none の容器）内に置くため
 *   pointer-events-auto を持ち、クリックは伝播を止める（カード選択を邪魔しない）。
 */
import React from 'react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, fireEvent, cleanup, screen } from '@testing-library/react'
import { FacilityInfoToggle } from '../FacilityInfoRows'

afterEach(cleanup)

describe('FacilityInfoToggle: 右下チップ（公式/Wiki）と同じサイズ・余白', () => {
  it('チップと同一のサイズ・余白クラス（h-5・px-1.5・text-[10px]・ring-1）で描画する', () => {
    const onToggle = vi.fn()
    render(<FacilityInfoToggle open={false} onToggle={onToggle} />)
    const button = screen.getByRole('button', { name: '施設情報' })
    // チップと同一の見た目: 角丸ピル＋実高さ h-5＋余白 px-1.5＋小さな文字
    expect(button.className).toContain('rounded-full')
    expect(button.className).toContain('h-5')
    expect(button.className).toContain('px-1.5')
    expect(button.className).toContain('text-[10px]')
    expect(button.className).toContain('font-semibold')
    expect(button.className).toContain('ring-1')
    expect(button.className).toContain('shadow-sm')
    // 従来の大きなボタン（実高さ44pxの min-h-11・text-xs）は廃止
    expect(button.className).not.toContain('min-h-11')
    expect(button.className).not.toContain('text-xs')
    // シェブロンは閉 ▸
    expect(button.textContent).toContain('▸')
    expect(button.getAttribute('aria-expanded')).toBe('false')
  })

  it('閉時は「公式」/「Wiki」チップと同じ bg-white/95＋ring-slate-300', () => {
    render(<FacilityInfoToggle open={false} onToggle={() => {}} />)
    const button = screen.getByRole('button', { name: '施設情報' })
    // 閉＝白いチップ（FacilityCornerIcons の wiki/site チップと同じ配色）
    expect(button.className).toContain('bg-white/95')
    expect(button.className).toContain('ring-slate-300')
    expect(button.className).toContain('text-slate-800')
    // 開時の塗り（primary-600）は閉時には付けない
    expect(button.className).not.toContain('bg-primary-600')
    // 旧来（facility-info-button-look）の薄い茶チップは廃止
    expect(button.className).not.toContain('bg-primary-50')
    expect(button.className).not.toContain('border-primary-200')
  })

  it('開くと primary-600 塗り＋白文字に切り替わり、▾になる', () => {
    render(<FacilityInfoToggle open={true} onToggle={() => {}} />)
    const button = screen.getByRole('button', { name: '施設情報' })
    // 開＝選択状態（ResultFilterBar の CHIP_SELECTED と同じ流儀）
    expect(button.className).toContain('bg-primary-600')
    expect(button.className).toContain('text-white')
    // 閉時の白いチップ背景は外れる
    expect(button.className).not.toContain('bg-white/95')
    // シェブロンは開 ▾
    expect(button.textContent).toContain('▾')
    expect(button.getAttribute('aria-expanded')).toBe('true')
  })

  it('タップで onToggle が呼ばれ、クリックは伝播しない（カード選択を邪魔しない）', () => {
    const onToggle = vi.fn()
    const onParentClick = vi.fn()
    render(
      <div onClick={onParentClick}>
        <FacilityInfoToggle open={false} onToggle={onToggle} />
      </div>
    )
    fireEvent.click(screen.getByRole('button', { name: '施設情報' }))
    expect(onToggle).toHaveBeenCalledTimes(1)
    // 右下チップ列はサムネイル帯の上に重なるため伝播を止める
    expect(onParentClick).not.toHaveBeenCalled()
  })

  it('タップ領域は疑似要素 .tap-44（44x44）で確保し、チップ列の容器を打ち消す pointer-events-auto も持つ', () => {
    render(<FacilityInfoToggle open={false} onToggle={() => {}} />)
    const button = screen.getByRole('button', { name: '施設情報' })
    // 見た目（h-5）のまま44pxタップ領域を疑似要素で確保する
    expect(button.className).toContain('tap-44')
    // pointer-events-none のチップ列内に置いてもタップできるよう effective に
    expect(button.className).toContain('pointer-events-auto')
  })
})