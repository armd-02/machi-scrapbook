// @vitest-environment jsdom
/**
 * (card-unify) スクラップブック操作の共通部品テスト。
 *
 * 通常カード（MobileFacilityCard）と束ねカード（BarrierFreeBundleCard）で
 * 別実装だった削除確認帯（MemoDeleteConfirmBand）と ＋/✕ボタン
 * （MemoScrapButton）の統一後の挙動を検証する。
 * - 確認帯: role="group"＋aria-label、文言、キャンセル左・実行右、
 *   帯本体クリックでもキャンセル、クリックが親（カード選択）に伝播しない。
 * - ＋/✕ボタン: aria-label / aria-pressed の切替、共通クラス
 *   .card-action-btn（--add / --delete）、カード右上角の絶対配置クラス。
 */
import React from 'react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, fireEvent, cleanup } from '@testing-library/react'
import { MemoDeleteConfirmBand, MemoScrapButton } from '../MemoScrapActions'

afterEach(cleanup)

describe('MemoDeleteConfirmBand: 2段階削除確認帯（共通部品）', () => {
  it('文言と role="group"＋aria-label で描画される', () => {
    render(<MemoDeleteConfirmBand onCancel={() => {}} onConfirm={() => {}} />)
    const band = document.querySelector('[role="group"]')
    expect(band).toBeTruthy()
    expect(band.getAttribute('aria-label')).toBe('スクラップブックからの削除確認')
    expect(band.textContent).toContain('スクラップブックから削除しますか？')
  })

  it('「キャンセル」で onCancel、「削除する」で onConfirm が呼ばれる', () => {
    const onCancel = vi.fn()
    const onConfirm = vi.fn()
    render(<MemoDeleteConfirmBand onCancel={onCancel} onConfirm={onConfirm} />)
    fireEvent.click(document.querySelector('button') /* キャンセルは左（最初） */)
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onConfirm).not.toHaveBeenCalled()
    const buttons = document.querySelectorAll('button')
    fireEvent.click(buttons[1])
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })

  it('帯本体のクリックでもキャンセルされる', () => {
    const onCancel = vi.fn()
    render(<MemoDeleteConfirmBand onCancel={onCancel} onConfirm={() => {}} />)
    fireEvent.click(document.querySelector('[role="group"]'))
    expect(onCancel).toHaveBeenCalledTimes(1)
  })

  it('ボタン・帯のクリックは親（カード選択）に伝播しない', () => {
    const onParentClick = vi.fn()
    render(
      <div onClick={onParentClick}>
        <MemoDeleteConfirmBand onCancel={() => {}} onConfirm={() => {}} />
      </div>
    )
    fireEvent.click(document.querySelector('[role="group"]'))
    const buttons = document.querySelectorAll('button')
    fireEvent.click(buttons[0])
    fireEvent.click(buttons[1])
    expect(onParentClick).not.toHaveBeenCalled()
  })

  it('確認ボタンは「キャンセル左・実行右」の統一順（design-p4）', () => {
    render(<MemoDeleteConfirmBand onCancel={() => {}} onConfirm={() => {}} />)
    const labels = [...document.querySelectorAll('button')].map((b) => b.textContent)
    expect(labels).toEqual(['キャンセル', '削除する'])
  })
})

describe('MemoScrapButton: ＋/✕トグルボタン（共通部品）', () => {
  it('未登録時は「＋」（aria-label=スクラップブックに追加・aria-pressed=false・--add）', () => {
    render(<MemoScrapButton registered={false} onClick={() => {}} />)
    const btn = document.querySelector('button')
    expect(btn.textContent).toBe('＋')
    expect(btn.getAttribute('aria-label')).toBe('スクラップブックに追加')
    expect(btn.getAttribute('title')).toBe('スクラップブックに追加')
    expect(btn.getAttribute('aria-pressed')).toBe('false')
    expect(btn.className).toContain('card-action-btn')
    expect(btn.className).toContain('card-action-btn--add')
  })

  it('登録済み時は「✕」（aria-label=スクラップブックから削除・aria-pressed=true・--delete）', () => {
    render(<MemoScrapButton registered onClick={() => {}} />)
    const btn = document.querySelector('button')
    expect(btn.textContent).toBe('✕')
    expect(btn.getAttribute('aria-label')).toBe('スクラップブックから削除')
    expect(btn.getAttribute('aria-pressed')).toBe('true')
    expect(btn.className).toContain('card-action-btn--delete')
  })

  it('カード右上角の絶対配置（right-1 top-1 z-30・選択オーバーレイ z-10 より手前）', () => {
    render(<MemoScrapButton registered={false} onClick={() => {}} />)
    const cls = document.querySelector('button').className
    for (const c of ['absolute', 'right-1', 'top-1', 'z-30']) {
      expect(cls).toContain(c)
    }
  })

  it('タップで onClick が呼ばれる（伝播は親側で止める想定のためここでは伝播する）', () => {
    const onClick = vi.fn()
    render(<MemoScrapButton registered={false} onClick={onClick} />)
    fireEvent.click(document.querySelector('button'))
    expect(onClick).toHaveBeenCalledTimes(1)
  })
})