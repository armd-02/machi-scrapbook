// @vitest-environment jsdom
/**
 * (card-corner-icons) 施設カード右下の設備チップ列（FacilityCornerIcons）の
 * コンポーネントテスト。
 *
 * - (design-fix-wiki-chip-row) wiki prop が true かつ tags.wikipedia が
 *   あるとき、車椅子チップの隣（チップ列の末尾）に「Wiki」文字チップを
 *   横並びで追加する。Wiki チップは Wikipedia 記事へのリンク
 *   （href・target=_blank）で、クリックは伝播を止めカード選択を邪魔しない。
 * - 写真／地図サムネイル帯（幅118px）内に収めるため、チップ列は
 *   max-w-[114px]＋flex-wrap（収まらないとき折り返す）を持つ。
 * - wiki prop なし／tags.wikipedia なしでは Wiki チップを出さない
 *   （旧: 縦積み W アイコンボタン FacilityWikiIcons は削除済み）。
 */
import React from 'react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, fireEvent, cleanup, screen } from '@testing-library/react'
import FacilityCornerIcons from '../FacilityCornerIcons'

afterEach(cleanup)

describe('FacilityCornerIcons: 設備チップ列', () => {
  it('チップは bottom-1 right-1 の絶対配置（写真帯に重ねる）で並ぶ', () => {
    render(<FacilityCornerIcons tags={{ wheelchair: 'yes' }} compact />)
    const row = document.querySelector('[data-testid="corner-icons"]')
    expect(row.className).toContain('absolute')
    expect(row.className).toContain('bottom-1')
    expect(row.className).toContain('right-1')
    expect(screen.getByRole('img', { name: '車椅子対応' })).toBeTruthy()
  })

  it('(design-fix-wiki-chip-row) 写真幅内に収めるための max-w と折り返し（flex-wrap）を持つ', () => {
    render(<FacilityCornerIcons tags={{ wheelchair: 'yes' }} compact />)
    const row = document.querySelector('[data-testid="corner-icons"]')
    // サムネイル帯 118px − 右余白 4px = 114px を超えない
    expect(row.className).toContain('max-w-[114px]')
    // 収まらないときは複数行に折り返す
    expect(row.className).toContain('flex-wrap')
  })
})

describe('FacilityCornerIcons: Wiki 文字チップ（design-fix-wiki-chip-row）', () => {
  it('wiki prop あり＋wikipedia タグなら「Wiki」文字チップがリンクで列末尾に出る', () => {
    render(
      <FacilityCornerIcons
        tags={{ wheelchair: 'yes', wikipedia: 'ja:清水寺' }}
        compact
        wiki
      />,
    )
    const wiki = screen.getByRole('link', { name: 'Wikipediaで読む' })
    expect(wiki.textContent).toBe('Wiki')
    expect(wiki.getAttribute('href')).toBe('https://ja.wikipedia.org/wiki/%E6%B8%85%E6%B0%B4%E5%AF%BA')
    expect(wiki.getAttribute('target')).toBe('_blank')
    // 車椅子チップの隣（チップ列の末尾・右端）に横並びで置く
    const row = document.querySelector('[data-testid="corner-icons"]')
    const children = [...row.children]
    expect(children[children.length - 1]).toBe(wiki)
    expect(children[children.length - 2].getAttribute('aria-label')).toBe('車椅子対応')
  })

  it('Wiki チップのクリックは伝播を止めない親の onSelect を発火しない', () => {
    const onClick = vi.fn()
    render(
      <div onClick={onClick}>
        <FacilityCornerIcons tags={{ wikipedia: 'ja:Test' }} wiki />
      </div>,
    )
    fireEvent.click(screen.getByRole('link', { name: 'Wikipediaで読む' }))
    expect(onClick).not.toHaveBeenCalled()
  })

  it('wiki prop なしでは wikipedia タグがあっても Wiki チップを出さない（従来どおり）', () => {
    render(<FacilityCornerIcons tags={{ wikipedia: 'ja:清水寺' }} compact />)
    expect(document.querySelector('[data-testid="corner-icons"]')).toBeNull()
  })

  it('wiki prop ありでも wikipedia タグが無ければ Wiki チップを出さない', () => {
    render(<FacilityCornerIcons tags={{ wheelchair: 'yes' }} compact wiki />)
    expect(screen.queryByRole('link', { name: 'Wikipediaで読む' })).toBeNull()
    // 設備チップは従来どおり出る
    expect(screen.getByRole('img', { name: '車椅子対応' })).toBeTruthy()
  })

  it('設備チップなし＋Wiki チップのみのときもチップ列を出し、両方なしのときだけ null', () => {
    const { unmount } = render(<FacilityCornerIcons tags={{ wikipedia: 'ja:Test' }} wiki />)
    const row = document.querySelector('[data-testid="corner-icons"]')
    expect(row).toBeTruthy()
    expect(row.children).toHaveLength(1) // Wiki チップだけ
    unmount()
    render(<FacilityCornerIcons tags={{}} wiki />)
    expect(document.querySelector('[data-testid="corner-icons"]')).toBeNull()
  })
})

describe('FacilityCornerIcons: 公式サイト「公式」チップ（official-site-chip）', () => {
  it('site prop あり＋website タグなら 🌐＋「公式」リンクチップが列末尾に出る', () => {
    render(
      <FacilityCornerIcons
        tags={{ wheelchair: 'yes', website: 'https://cafe.example.jp' }}
        compact
        site
      />,
    )
    const site = screen.getByRole('link', { name: '公式サイトを開く' })
    expect(site.textContent).toBe('🌐公式')
    expect(site.getAttribute('href')).toBe('https://cafe.example.jp')
    expect(site.getAttribute('target')).toBe('_blank')
    // 車椅子チップの右（チップ列の末尾）に横並びで置く
    const row = document.querySelector('[data-testid="corner-icons"]')
    const children = [...row.children]
    expect(children[children.length - 1]).toBe(site)
    expect(children[children.length - 2].getAttribute('aria-label')).toBe('車椅子対応')
  })

  it('「公式」チップのクリックは伝播を止めない親の onSelect を発火しない', () => {
    const onClick = vi.fn()
    render(
      <div onClick={onClick}>
        <FacilityCornerIcons tags={{ website: 'https://cafe.example.jp' }} site />
      </div>,
    )
    fireEvent.click(screen.getByRole('link', { name: '公式サイトを開く' }))
    expect(onClick).not.toHaveBeenCalled()
  })

  it('site prop なしでは website タグがあっても「公式」チップを出さない（従来どおり）', () => {
    render(<FacilityCornerIcons tags={{ website: 'https://cafe.example.jp' }} compact />)
    expect(document.querySelector('[data-testid="corner-icons"]')).toBeNull()
  })

  it('site prop ありでも公式サイトタグがなければ「公式」チップを出さない', () => {
    render(<FacilityCornerIcons tags={{ wheelchair: 'yes' }} compact site />)
    expect(screen.queryByRole('link', { name: '公式サイトを開く' })).toBeNull()
    // 設備チップは従来どおり出る
    expect(screen.getByRole('img', { name: '車椅子対応' })).toBeTruthy()
  })

  it('Wiki チップと併用するときも両方ともチップ列末尾に出る', () => {
    render(
      <FacilityCornerIcons
        tags={{ wikipedia: 'ja:Test', website: 'https://cafe.example.jp' }}
        wiki
        site
      />,
    )
    const row = document.querySelector('[data-testid="corner-icons"]')
    expect(row.children).toHaveLength(2)
    expect(row.lastElementChild.getAttribute('aria-label')).toBe('公式サイトを開く')
    expect(screen.getByRole('link', { name: 'Wikipediaで読む' })).toBeTruthy()
  })
})