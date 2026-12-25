// @vitest-environment jsdom
import React from 'react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, within, cleanup } from '@testing-library/react'
import MobileBottomNav, { MOBILE_TABS } from '../MobileBottomNav'

/**
 * (#59/#60) モバイル下部ナビゲーション
 * - 5項目（検索/一覧/スクラップブック/公開マップ/その他。地図は検索タブ内に内蔵 #60）
 * - 「公開マップ」はタブ切替ではなくリンク（押すと /map/ を開く）
 * - アクティブタブに aria-current="page"
 * - クリックで onSelect(id)
 * - タップターゲット44px以上（min-h-[56px]）
 * - safe-area-inset-bottom パディング
 */

afterEach(() => cleanup())

describe('MobileBottomNav', () => {
  it('検索/一覧/スクラップブック/公開マップ/その他の5項目が並んでいる', () => {
    render(<MobileBottomNav active="search" onSelect={vi.fn()} />)
    const nav = screen.getByRole('navigation', { name: 'モバイルナビゲーション' })
    expect(MOBILE_TABS).toHaveLength(5)
    expect(MOBILE_TABS.map((t) => t.id)).toEqual(['search', 'list', 'memo', 'publicMap', 'other'])
    for (const tab of MOBILE_TABS) {
      const role = tab.href ? 'link' : 'button'
      expect(within(nav).getByRole(role, { name: tab.label })).toBeTruthy()
    }
  })

  it('「公開マップ」はリンク（/map/ へ遷移）で onSelect は呼ばれない', () => {
    const onSelect = vi.fn()
    render(<MobileBottomNav active="search" onSelect={onSelect} />)
    const link = screen.getByRole('link', { name: '公開マップ' })
    expect(link.getAttribute('href')).toBe('/map/')
    fireEvent.click(link)
    expect(onSelect).not.toHaveBeenCalled()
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

  it('PCタブにも「スクラップブック」と「その他」の間に公開マップのリンクがある', async () => {
    const { PC_TABS } = await import('../MobileBottomNav')
    expect(PC_TABS.map((t) => t.id)).toEqual(['search', 'memo', 'publicMap', 'other'])
    const link = PC_TABS.find((t) => t.id === 'publicMap')
    expect(link.label).toBe('公開マップ')
    expect(link.href).toBe('/map/')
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
