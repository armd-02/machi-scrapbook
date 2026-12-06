// @vitest-environment jsdom
import React, { useState } from 'react'
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react'
import { CategorySelect } from '../ResultFilterBar'
import { applyResultFilters } from '../../utils/resultFilters'
const items = [
  { id: 1, tags: { amenity: 'cafe' } },
  { id: 2, tags: { amenity: 'cafe' } },
  { id: 3, tags: { leisure: 'park' } },
  { id: 4, tags: { tourism: 'hotel' } },
]
function Harness({ initial = null }) {
  const [value, setValue] = useState(initial)
  return <><CategorySelect items={items} value={value} onChange={setValue} /><output>{applyResultFilters(items, { catFilter: value }).map((r) => r.id).join(',')}</output></>
}
afterEach(cleanup)
describe('CategorySelect', () => {
  it('未設定（null）では全チェック・全表示で「種別: すべて」。外すと明示的選択になる', () => {
    render(<Harness initial={null} />)
    const button = screen.getByRole('button', { name: '種別で絞り込む' })
    expect(button.textContent).toContain('種別: すべて')
    expect(screen.getByRole('status').textContent).toBe('1,2,3,4')
    fireEvent.click(button)
    const checks = within(screen.getByRole('group', { name: '種別の選択肢' })).getAllByRole('checkbox')
    expect(checks.every((c) => c.checked)).toBe(true)
    expect(checks[0].parentElement.textContent).toBe('カフェ（2件）')
    // null（全選択）からカフェを外すと「全ラベルからカフェを引いた配列」になる
    fireEvent.click(checks[0])
    expect(screen.getByRole('status').textContent).toBe('3,4')
    expect(button.textContent).toContain('カフェを除く')
  })

  it('全て解除は空配列で0件・「種別: 選択なし」', () => {
    render(<Harness initial={null} />)
    const button = screen.getByRole('button', { name: '種別で絞り込む' })
    fireEvent.click(button)
    fireEvent.click(screen.getByRole('button', { name: '全て解除' }))
    const checks = within(screen.getByRole('group', { name: '種別の選択肢' })).getAllByRole('checkbox')
    expect(checks.every((c) => !c.checked)).toBe(true)
    expect(screen.getByRole('status').textContent).toBe('')
    expect(button.textContent).toContain('種別: 選択なし')
  })

  it('空配列（選択なし）では0件。1つチェックするとその種別だけ表示', () => {
    render(<Harness initial={[]} />)
    const button = screen.getByRole('button', { name: '種別で絞り込む' })
    expect(button.textContent).toContain('種別: 選択なし')
    expect(screen.getByRole('status').textContent).toBe('')
    fireEvent.click(button)
    const checks = within(screen.getByRole('group', { name: '種別の選択肢' })).getAllByRole('checkbox')
    expect(checks.every((c) => !c.checked)).toBe(true)
    fireEvent.click(checks[0]) // カフェ
    expect(screen.getByRole('status').textContent).toBe('1,2')
    expect(button.textContent).toContain('カフェ')
  })

  it('全て選択は全ラベルの配列で「種別: すべて」', () => {
    render(<Harness initial={[]} />)
    const button = screen.getByRole('button', { name: '種別で絞り込む' })
    fireEvent.click(button)
    fireEvent.click(screen.getByRole('button', { name: '全て選択' }))
    const checks = within(screen.getByRole('group', { name: '種別の選択肢' })).getAllByRole('checkbox')
    expect(checks.every((c) => c.checked)).toBe(true)
    expect(screen.getByRole('status').textContent).toBe('1,2,3,4')
    expect(button.textContent).toContain('種別: すべて')
  })

  it('1つずつ外していくと空配列になり0件', () => {
    render(<Harness initial={['カフェ', '公園', 'ホテル']} />)
    const button = screen.getByRole('button', { name: '種別で絞り込む' })
    fireEvent.click(button)
    const checks = within(screen.getByRole('group', { name: '種別の選択肢' })).getAllByRole('checkbox')
    fireEvent.click(checks[0]) // カフェ外
    fireEvent.click(checks[1]) // 公園外
    fireEvent.click(checks[2]) // ホテル外
    expect(screen.getByRole('status').textContent).toBe('')
    expect(button.textContent).toContain('種別: 選択なし')
  })

  it('全て選択から1件だけ外している場合は除外側（「ホテルを除く」）を表示する', () => {
    render(<Harness initial={['カフェ', '公園']} />)
    const button = screen.getByRole('button', { name: '種別で絞り込む' })
    // 除外している方が少ないので、選択側（カフェ ほか1件）ではなく除外側を表示
    expect(button.textContent).toContain('ホテルを除く')
    expect(button.textContent).not.toContain('ほか')
  })

  it('旧文字列を選択として表示し、外側タップ・再クリック・Escapeで閉じる', () => {
    render(<Harness initial="カフェ" />)
    const button = screen.getByRole('button', { name: '種別で絞り込む' })
    fireEvent.click(button)
    expect(screen.getByRole('checkbox', { name: 'カフェ（2件）' }).checked).toBe(true)
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('group')).toBeNull()
    fireEvent.click(button)
    fireEvent.click(button)
    expect(button.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(button)
    fireEvent.keyDown(button, { key: 'Escape' })
    expect(button.getAttribute('aria-expanded')).toBe('false')
  })
})
