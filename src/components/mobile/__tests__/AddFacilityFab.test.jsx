// @vitest-environment jsdom
import React from 'react'
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import AddFacilityFab from '../AddFacilityFab'

afterEach(cleanup)

describe('AddFacilityFab: 右下＋ボタン（FAB）共通コンポーネント', () => {
  it('aria-label / title が「施設を追加」の button として描画される', () => {
    render(<AddFacilityFab onClick={() => {}} />)
    const btn = screen.getByRole('button', { name: '施設を追加' })
    expect(btn).toBeTruthy()
    expect(btn.getAttribute('title')).toBe('施設を追加')
    expect(btn.getAttribute('type')).toBe('button')
  })

  it('＋アイコンをaria-hiddenのspanで描画する', () => {
    render(<AddFacilityFab onClick={() => {}} />)
    const btn = screen.getByRole('button', { name: '施設を追加' })
    const span = btn.querySelector('span[aria-hidden="true"]')
    expect(span).toBeTruthy()
    expect(span.textContent).toBe('＋')
  })

  it('目立たせるための装飾（shadow-lg・primary背景・濃い縁取り・丸型）を持つ', () => {
    render(<AddFacilityFab onClick={() => {}} />)
    const btn = screen.getByRole('button', { name: '施設を追加' })
    const cls = btn.className
    // 影: shadow-lg 以上（浮いて見える）
    expect(cls).toContain('shadow-lg')
    // 暖色テーマ（primary）の濃いめの背景色
    expect(cls).toContain('bg-primary-600')
    // 白背景カードと区別できる縁取り（border＋濃い縁取り色）
    expect(cls).toContain('border-2')
    expect(cls).toContain('border-primary-800')
    // 丸型・右下固定
    expect(cls).toContain('rounded-full')
    expect(cls).toContain('absolute')
    expect(cls).toContain('right-4')
    expect(cls).toContain('bottom-4')
  })

  it('タップ領域は size-14（56px・従来 size-12=48px より少し大きい）', () => {
    render(<AddFacilityFab onClick={() => {}} />)
    const btn = screen.getByRole('button', { name: '施設を追加' })
    expect(btn.className).toContain('size-14')
  })

  it('onClick が呼ばれる', () => {
    const onClick = vi2()
    render(<AddFacilityFab onClick={onClick} />)
    fireEvent.click(screen.getByRole('button', { name: '施設を追加' }))
    expect(onClick.calls).toBe(1)
  })

  it('rest props（aria-haspopup / aria-expanded など）と className 追加分を渡せる', () => {
    render(
      <AddFacilityFab
        onClick={() => {}}
        aria-haspopup="menu"
        aria-expanded={true}
        className="z-30"
      />,
    )
    const btn = screen.getByRole('button', { name: '施設を追加' })
    expect(btn.getAttribute('aria-haspopup')).toBe('menu')
    expect(btn.getAttribute('aria-expanded')).toBe('true')
    expect(btn.className).toContain('z-30')
  })
})

// 最小のスパイヘルパー（vi の import を増やさないための簡易版）
function vi2() {
  const fn = (...args) => {
    fn.calls += 1
    fn.args = args
  }
  fn.calls = 0
  fn.args = []
  return fn
}