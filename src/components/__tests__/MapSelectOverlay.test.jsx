// @vitest-environment jsdom
/**
 * (card-unify) 地図選択オーバーレイ（MapSelectOverlay）のテスト。
 * 通常カード・束ねカードで重複していた「地図で選択」透明ボタンを共通化。
 */
import React from 'react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, fireEvent, cleanup } from '@testing-library/react'
import MapSelectOverlay from '../MapSelectOverlay'

afterEach(cleanup)

describe('MapSelectOverlay: 地図選択オーバーレイボタン', () => {
  it('aria-label を表示し、タップで onSelect が呼ばれる', () => {
    const onSelect = vi.fn()
    render(<MapSelectOverlay ariaLabel="歩道（束ね 2 区間）を地図で選択" onSelect={onSelect} />)
    const btn = document.querySelector('button')
    expect(btn.getAttribute('aria-label')).toBe('歩道（束ね 2 区間）を地図で選択')
    fireEvent.click(btn)
    expect(onSelect).toHaveBeenCalledTimes(1)
  })

  it('カード全体を覆う選択枠クラス（absolute inset-0 z-10・focus-visible リング）を持つ', () => {
    render(<MapSelectOverlay ariaLabel="施設を地図で選択" onSelect={() => {}} />)
    const cls = document.querySelector('button').className
    for (const c of ['absolute', 'inset-0', 'z-10', 'pointer-events-none', 'focus-visible:ring-2']) {
      expect(cls).toContain(c)
    }
  })
})