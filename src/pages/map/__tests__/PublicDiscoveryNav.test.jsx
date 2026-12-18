// @vitest-environment jsdom
/**
 * (2026-12-18 入口廃止) 公開ページの上部タブ（PublicDiscoveryNav）。
 *
 * 「公開スクラップブック」タブは廃止済みで、「自分の冊子」と
 * 「公開スクラップマップ」の2つだけになる。
 */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import PublicDiscoveryNav from '../PublicDiscoveryNav'

afterEach(cleanup)

describe('PublicDiscoveryNav（公開ページの上部タブ）', () => {
  it('タブは「自分の冊子」と「公開スクラップマップ」の2つだけ', () => {
    render(<PublicDiscoveryNav current="map" />)
    const nav = screen.getByLabelText('スクラップブックと公開ページ')
    expect(nav.querySelectorAll('a')).toHaveLength(2)
  })

  it('「公開スクラップブック」タブ（/scrapbooks/ へのリンク）は廃止されている', () => {
    render(<PublicDiscoveryNav current="map" />)
    const nav = screen.getByLabelText('スクラップブックと公開ページ')
    expect(nav.querySelector('a[href="/scrapbooks/"]')).toBeNull()
    expect(screen.queryByRole('link', { name: '公開スクラップブック' })).toBeNull()
  })

  it('current のタブに aria-current="page" が付き、他のタブには付かない', () => {
    render(<PublicDiscoveryNav current="map" />)
    const map = screen.getByRole('link', { name: '公開スクラップマップ' })
    expect(map.getAttribute('aria-current')).toBe('page')
    const memo = screen.getByRole('link', { name: '自分の冊子' })
    expect(memo.hasAttribute('aria-current')).toBe(false)
  })
})