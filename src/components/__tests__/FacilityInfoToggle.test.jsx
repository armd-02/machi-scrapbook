// @vitest-environment jsdom
/**
 * (facility-info-button-look)「施設情報」開閉ボタン（FacilityInfoToggle）の
 * チップ風見た目テスト（ユーザー指摘 2026-12-20: タップできるか分かりにくい）。
 *
 * - 枠・背景のあるボタン（rounded-full + border）として描画する。
 * - 開閉状態で見た目が切り替わる:
 *     閉＝薄い茶背景（bg-primary-50）＋茶枠（border-primary-200）
 *     開＝選択チップと同じ primary-600 の塗り＋白文字
 * - 開閉のシェブロン（閉 ▸ / 開 ▾）と aria-expanded は従来どおり。
 * - タップ領域は実高さ44px（min-h-11）。
 */
import React from 'react'
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, fireEvent, cleanup, screen } from '@testing-library/react'
import { FacilityInfoToggle } from '../FacilityInfoRows'

afterEach(cleanup)

describe('FacilityInfoToggle: チップ風の見た目（facility-info-button-look）', () => {
  it('「施設情報 ▸」のボタンとして描画され、閉時は薄い茶のチップ風クラスを持つ', () => {
    const onToggle = vi.fn()
    render(<FacilityInfoToggle open={false} onToggle={onToggle} />)
    const button = screen.getByRole('button', { name: '施設情報' })
    // チップ風: 枠＋角丸＋背景
    expect(button.className).toContain('rounded-full')
    expect(button.className).toContain('border')
    // 閉＝薄い茶背景（primary-50）＋茶枠（primary-200）
    expect(button.className).toContain('bg-primary-50')
    expect(button.className).toContain('border-primary-200')
    // 開時の塗り（primary-600）は閉時には付けない
    expect(button.className).not.toContain('bg-primary-600')
    // シェブロンは閉 ▸
    expect(button.textContent).toContain('▸')
    expect(button.getAttribute('aria-expanded')).toBe('false')
  })

  it('開くと選択チップ風の primary-600 塗り＋白文字に切り替わり、▾になる', () => {
    const onToggle = vi.fn()
    render(<FacilityInfoToggle open={true} onToggle={onToggle} />)
    const button = screen.getByRole('button', { name: '施設情報' })
    // 開＝選択状態（ResultFilterBar の CHIP_SELECTED と同じ流儀）
    expect(button.className).toContain('bg-primary-600')
    expect(button.className).toContain('text-white')
    // 閉時の薄い茶背景は外れる
    expect(button.className).not.toContain('bg-primary-50')
    // シェブロンは開 ▾
    expect(button.textContent).toContain('▾')
    expect(button.getAttribute('aria-expanded')).toBe('true')
  })

  it('タップで onToggle が呼ばれる（従来どおり）', () => {
    const onToggle = vi.fn()
    render(<FacilityInfoToggle open={false} onToggle={onToggle} />)
    fireEvent.click(screen.getByRole('button', { name: '施設情報' }))
    expect(onToggle).toHaveBeenCalledTimes(1)
  })

  it('タップ領域は実高さ44px（min-h-11）を維持する', () => {
    render(<FacilityInfoToggle open={false} onToggle={() => {}} />)
    expect(screen.getByRole('button', { name: '施設情報' }).className).toContain('min-h-11')
  })
})