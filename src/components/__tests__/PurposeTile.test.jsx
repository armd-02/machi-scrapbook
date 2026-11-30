// @vitest-environment jsdom
import React from 'react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import PurposeTile from '../PurposeTile'

afterEach(cleanup)

describe('PurposeTile', () => {
  it('アイコン（aria-hidden の span）とラベル（テキストノード）を描画する', () => {
    render(<PurposeTile icon="🍜" label="食べる" state="default" onClick={() => {}} />)
    const btn = screen.getByRole('button', { name: '食べる' })
    expect(btn).toBeTruthy()
    // アイコンは aria-hidden の span として描画される
    const iconSpan = btn.querySelector('span[aria-hidden="true"]')
    expect(iconSpan).toBeTruthy()
    expect(iconSpan.textContent).toBe('🍜')
    // ラベルは span でラップされず、ボタン直子のテキストノードとして存在
    expect(btn.textContent).toBe('🍜食べる')
  })

  it("state='default' のとき slate の枠・背景・文字色が付く", () => {
    render(<PurposeTile icon="🍜" label="食べる" state="default" onClick={() => {}} />)
    const btn = screen.getByRole('button', { name: '食べる' })
    expect(btn.className).toContain('border-slate-200')
    expect(btn.className).toContain('bg-slate-50')
    expect(btn.className).toContain('text-slate-700')
    expect(btn.className).toContain('active:bg-primary-50')
  })

  it("state='selected' のとき primary の太枠・背景・文字色が付く", () => {
    render(<PurposeTile icon="🍜" label="食べる" state="selected" onClick={() => {}} />)
    const btn = screen.getByRole('button', { name: '食べる' })
    expect(btn.className).toContain('border-2')
    expect(btn.className).toContain('border-primary-600')
    expect(btn.className).toContain('bg-primary-50')
    expect(btn.className).toContain('text-primary-700')
  })

  it("state='open' のとき primary の太枠（300）・背景・文字色が付く", () => {
    render(<PurposeTile icon="🍜" label="食べる" state="open" onClick={() => {}} />)
    const btn = screen.getByRole('button', { name: '食べる' })
    expect(btn.className).toContain('border-2')
    expect(btn.className).toContain('border-primary-300')
    expect(btn.className).toContain('bg-primary-50')
    expect(btn.className).toContain('text-primary-700')
  })

  it('onClick が呼ばれる', () => {
    const onClick = vi.fn()
    render(<PurposeTile icon="🍜" label="食べる" state="default" onClick={onClick} />)
    fireEvent.click(screen.getByRole('button', { name: '食べる' }))
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('disabled を伝播させる（disabled 属性が付く・クリックされない・disabled:opacity-50 を付く）', () => {
    const onClick = vi.fn()
    render(<PurposeTile icon="🍜" label="食べる" state="default" onClick={onClick} disabled />)
    const btn = screen.getByRole('button', { name: '食べる' })
    expect(btn.disabled).toBe(true)
    expect(btn.className).toContain('disabled:opacity-50')
    fireEvent.click(btn)
    expect(onClick).not.toHaveBeenCalled()
  })

  it('aria-pressed と aria-expanded をボタンへ渡す', () => {
    render(
      <PurposeTile icon="🍜" label="食べる" state="selected" onClick={() => {}} ariaPressed ariaExpanded />
    )
    const btn = screen.getByRole('button', { name: '食べる' })
    expect(btn.getAttribute('aria-pressed')).toBe('true')
    expect(btn.getAttribute('aria-expanded')).toBe('true')
  })
})
