// @vitest-environment jsdom
import React from 'react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, within, cleanup } from '@testing-library/react'
import MobileBottomNav, { MOBILE_TABS } from '../MobileBottomNav'

/**
 * (#59/#60) モバイル下部ナビゲーション
 * - 4タブ（検索/一覧/スクラップブック/その他。地図は検索タブ内に内蔵 #60）
 * - アクティブタブに aria-current="page"
 * - クリックで onSelect(id)
 * - タップターゲット44px以上（min-h-[56px]）
 * - safe-area-inset-bottom パディング
 */

afterEach(() => cleanup())

describe('MobileBottomNav', () => {
  it('検索/一覧/スクラップブック/その他の4タブが並んでいる', () => {
    render(<MobileBottomNav active="search" onSelect={vi.fn()} />)
    const nav = screen.getByRole('navigation', { name: 'モバイルナビゲーション' })
    expect(MOBILE_TABS).toHaveLength(4)
    expect(MOBILE_TABS.map((t) => t.id)).toEqual(['search', 'list', 'memo', 'other'])
    for (const { label } of MOBILE_TABS) {
      expect(within(nav).getByRole('button', { name: label })).toBeTruthy()
    }
  })

  it('アクティブタブに aria-current="page" が付く', () => {
    render(<MobileBottomNav active="list" onSelect={vi.fn()} />)
    expect(screen.getByRole('button', { name: '検索結果' }).getAttribute('aria-current')).toBe('page')
    expect(screen.getByRole('button', { name: '検索' }).getAttribute('aria-current')).toBeNull()
  })

  it('クリックで対応タブのonSelectが呼ばれる', () => {
    const onSelect = vi.fn()
    render(<MobileBottomNav active="search" onSelect={onSelect} />)
    fireEvent.click(screen.getByRole('button', { name: 'その他' }))
    expect(onSelect).toHaveBeenCalledWith('other')
  })

  it('スクラップブックタブのクリックで onSelect("memo") が呼ばれる', () => {
    const onSelect = vi.fn()
    render(<MobileBottomNav active="search" onSelect={onSelect} />)
    fireEvent.click(screen.getByRole('button', { name: 'スクラップブック' }))
    expect(onSelect).toHaveBeenCalledWith('memo')
  })

  it('タップターゲット44px以上・safe-area対応', () => {
    const { container } = render(<MobileBottomNav active="search" onSelect={vi.fn()} />)
    const nav = container.querySelector('nav')
    expect(nav.className).toContain('safe-area-inset-bottom')
    for (const btn of nav.querySelectorAll('button')) {
      expect(btn.className).toContain('min-h-[56px]')
    }
  })
})
