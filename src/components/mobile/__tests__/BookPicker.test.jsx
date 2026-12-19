// @vitest-environment jsdom
/**
 * (design-fix-book-button) 冊子選択ボタンの中立色化:
 * - ボタン本体はテーマ色で塗らず（.book-picker は CSS 側で中立色）、
 *   冊子のテーマは小さな丸スウォッチ（.book-picker-swatch）だけで示す
 * - 「公開」バッジは従来どおり維持
 */
import React from 'react'
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { BookPickerButton, useBookPicker } from '../BookPicker'

function Harness({ book, placeholder = 'すべての冊子', label = 'スクラップブック', theme }) {
  const picker = useBookPicker()
  return (
    <BookPickerButton picker={picker} value={book?.id ?? ''} book={book}
      placeholder={placeholder} label={label} theme={theme} />
  )
}

afterEach(() => cleanup())

describe('BookPickerButton: テーマは丸スウォッチで示す', () => {
  it('冊子が選択されていれば、テーマ色的小さな丸スウォッチが出る', () => {
    render(<Harness book={{ id: 'b1', name: '呉まち歩き', theme: 'sakura' }} theme="sakura" />)
    const button = screen.getByRole('button', { name: 'スクラップブック：呉まち歩き' })
    const swatch = button.querySelector('.book-picker-swatch')
    expect(swatch).toBeTruthy()
    expect(swatch.getAttribute('data-book-theme')).toBe('sakura')
    expect(swatch.getAttribute('aria-hidden')).toBe('true')
  })

  it('theme prop が無くても冊子のテーマでスウォッチに色付けの鍵を渡す', () => {
    // MemochoSection 側は theme prop を渡さない（親の data-book-theme にも依存するが、
    // スウォッチ自身的が冊子のテーマを持つので常に正しい色になる）
    render(<Harness book={{ id: 'b1', name: 'おでかけ', theme: 'green' }} />)
    const button = screen.getByRole('button', { name: 'スクラップブック：おでかけ' })
    expect(button.querySelector('.book-picker-swatch')?.getAttribute('data-book-theme')).toBe('green')
  })

  it('冊子未選択（プレースホルダー）のときもスウォッチは出さない', () => {
    render(<Harness book={undefined} />)
    const button = screen.getByRole('button', { name: 'スクラップブック：すべての冊子' })
    expect(button.querySelector('.book-picker-swatch')).toBeNull()
  })

  it('ボタンは中立色の .book-picker クラスを使い、テーマ色の背景を自前で持たない', () => {
    render(<Harness book={{ id: 'b1', name: '呉まち歩き', theme: 'sky' }} theme="sky" />)
    const button = screen.getByRole('button', { name: 'スクラップブック：呉まち歩き' })
    expect(button.classList.contains('book-picker')).toBe(true)
    // テーマ色変数を直接使うインラインスタイルを持たない（色は CSS の中立ルール＋スウォッチのみ）
    expect(button.getAttribute('style')).toBeNull()
  })
})

describe('BookPickerButton: 「公開」バッジは維持', () => {
  it('公開中の冊子には「公開」バッジが出る', () => {
    render(<Harness book={{ id: 'pub', name: '公開冊子', public: true, theme: 'natural' }} theme="natural" />)
    const button = screen.getByRole('button', { name: 'スクラップブック：公開冊子' })
    expect(button.textContent).toContain('公開')
  })

  it('非公開の冊子には「公開」バッジが出ない', () => {
    render(<Harness book={{ id: 'b1', name: 'ひみつの冊子', theme: 'natural' }} theme="natural" />)
    const button = screen.getByRole('button', { name: 'スクラップブック：ひみつの冊子' })
    expect(button.textContent).not.toContain('公開')
  })
})