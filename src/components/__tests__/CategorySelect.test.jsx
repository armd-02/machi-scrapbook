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
function Harness({ initial = null, results = items }) {
  const [value, setValue] = useState(initial)
  return <><CategorySelect items={results} value={value} onChange={setValue} /><output>{applyResultFilters(results, { catFilter: value }).map((r) => r.id).join(',')}</output></>
}
// シート内の開閉状態を親が保持する実運用（panelOpen/onPanelOpenChange）を再現する
function PanelHarness({ items, panelTarget, open = false }) {
  const [openState, setOpenState] = useState(open)
  return <CategorySelect items={items} value={null} onChange={() => {}} panelTarget={panelTarget}
    panelOpen={openState} onPanelOpenChange={setOpenState} />
}
afterEach(cleanup)
describe('CategorySelect', () => {
  it('料理ジャンルが異なるレストランを種別では一括選択する', () => {
    const results = [
      items[0],
      { id: 5, tags: { amenity: 'restaurant', cuisine: 'noodle' } },
      { id: 6, tags: { amenity: 'restaurant', cuisine: 'indian' } },
      { id: 7, tags: { amenity: 'restaurant' } },
    ]
    render(<Harness initial={[]} results={results} />)
    const button = screen.getByRole('button', { name: '種別で絞り込む' })
    fireEvent.click(button)
    const restaurant = screen.getByRole('checkbox', { name: 'レストラン（3件）' })
    expect(screen.queryByRole('checkbox', { name: /麺類|インド料理/ })).toBeNull()
    fireEvent.click(restaurant)
    expect(screen.getByRole('status').textContent).toBe('5,6,7')
    expect(button.textContent).toBe('レストラン ▾')
    fireEvent.click(restaurant)
    expect(screen.getByRole('status').textContent).toBe('')
  })

  it('自動販売機をまとめて選択でき、展開すると取扱品ごとに切り替えられる', () => {
    const results = [
      items[0],
      { id: 5, tags: { amenity: 'vending_machine', vending: 'drinks' } },
      { id: 6, tags: { amenity: 'vending_machine', vending: 'cigarettes' } },
      { id: 7, tags: { amenity: 'vending_machine' } },
    ]
    render(<Harness initial={['喫茶店']} results={results} />)
    const button = screen.getByRole('button', { name: '種別で絞り込む' })
    expect(button.textContent).toContain('自動販売機を除く')
    fireEvent.click(button)
    const parent = screen.getByRole('checkbox', { name: '自動販売機' })
    const expand = screen.getByRole('button', { name: '自動販売機（3件）' })
    expect(expand.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(parent)
    expect(screen.getByRole('status').textContent).toBe('1,5,6,7')
    fireEvent.click(expand)
    fireEvent.click(screen.getByRole('checkbox', { name: '飲料自動販売機（1件）' }))
    expect(parent.indeterminate).toBe(true)
    expect(screen.getByRole('status').textContent).toBe('1,6,7')
    fireEvent.click(parent)
    fireEvent.click(parent)
    expect(parent.indeterminate).toBe(false)
    expect(screen.getByRole('status').textContent).toBe('1')
  })
  it('未設定（null）では全チェック・全表示で「種別: すべて」。外すと明示的選択になる', () => {
    render(<Harness initial={null} />)
    const button = screen.getByRole('button', { name: '種別で絞り込む' })
    expect(button.textContent).toContain('種別: すべて')
    expect(screen.getByRole('status').textContent).toBe('1,2,3,4')
    fireEvent.click(button)
    const checks = within(screen.getByRole('group', { name: '種別の選択肢' })).getAllByRole('checkbox')
    expect(checks.every((c) => c.checked)).toBe(true)
    expect(checks[0].parentElement.textContent).toBe('喫茶店（2件）')
    // null（全選択）から喫茶店を外すと「全ラベルから喫茶店を引いた配列」になる
    fireEvent.click(checks[0])
    expect(screen.getByRole('status').textContent).toBe('3,4')
    expect(button.textContent).toContain('喫茶店を除く')
  })

  it('全て解除は空配列で0件・「種別: 選択なし」', () => {
    render(<Harness initial={null} />)
    const button = screen.getByRole('button', { name: '種別で絞り込む' })
    fireEvent.click(button)
    fireEvent.click(screen.getByRole('button', { name: '全て解除（0件表示）' }))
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
    fireEvent.click(checks[0]) // 喫茶店
    expect(screen.getByRole('status').textContent).toBe('1,2')
    expect(button.textContent).toContain('喫茶店')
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
    render(<Harness initial={['喫茶店', '公園', 'ホテル']} />)
    const button = screen.getByRole('button', { name: '種別で絞り込む' })
    fireEvent.click(button)
    const checks = within(screen.getByRole('group', { name: '種別の選択肢' })).getAllByRole('checkbox')
    fireEvent.click(checks[0]) // 喫茶店外
    fireEvent.click(checks[1]) // 公園外
    fireEvent.click(checks[2]) // ホテル外
    expect(screen.getByRole('status').textContent).toBe('')
    expect(button.textContent).toContain('種別: 選択なし')
  })

  it('全て選択から1件だけ外している場合は除外側（「ホテルを除く」）を表示する', () => {
    render(<Harness initial={['喫茶店', '公園']} />)
    const button = screen.getByRole('button', { name: '種別で絞り込む' })
    // 除外している方が少ないので、選択側（喫茶店 ほか1件）ではなく除外側を表示
    expect(button.textContent).toContain('ホテルを除く')
    expect(button.textContent).not.toContain('ほか')
  })

  it('選択ラベルが結果に1つも無ければ全件表示の実態に合わせて「種別: すべて」・全チェック（残値バグ）', () => {
    // ユーザー報告（2026-12-19）: 別の検索の残値 catFilter で全件表示なのに
    // 「種別: 選択なし」（全チェック外）になる表示と実 filtering の矛盾。
    // applyResultFilters はラベル不一致で絞り込みしない（全件）ため、
    // 表示も「すべて」+全チェックで一致させる。
    render(<Harness initial={['コンビニエンスストア']} />)
    const button = screen.getByRole('button', { name: '種別で絞り込む' })
    expect(button.textContent).toContain('種別: すべて')
    expect(button.textContent).not.toContain('選択なし')
    // 実際の絞り込みも全件（Harness の output は applyResultFilters の結果）
    expect(screen.getByRole('status').textContent).toBe('1,2,3,4')
    fireEvent.click(button)
    const checks = within(screen.getByRole('group', { name: '種別の選択肢' })).getAllByRole('checkbox')
    expect(checks.every((c) => c.checked)).toBe(true)
  })

  it('選択ラベルが一部だけ結果に在る場合は従来どおり（一致分だけチェック・除外側表示）', () => {
    render(<Harness initial={['コンビニエンスストア', 'ホテル']} />)
    const button = screen.getByRole('button', { name: '種別で絞り込む' })
    // 除外側を表示する条件（excluded.length < active.length）に該当しない
    // （2 < 1 は偽）ため、選択側「ホテル」を表示する
    expect(button.textContent).toContain('ホテル')
    expect(button.textContent).not.toContain('を除く')
    expect(screen.getByRole('status').textContent).toBe('4')
  })

  it('旧文字列を選択として表示し、外側タップ・再クリック・Escapeで閉じる', () => {
    render(<Harness initial="喫茶店" />)
    const button = screen.getByRole('button', { name: '種別で絞り込む' })
    fireEvent.click(button)
    expect(screen.getByRole('checkbox', { name: '喫茶店（2件）' }).checked).toBe(true)
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('group')).toBeNull()
    fireEvent.click(button)
    fireEvent.click(button)
    expect(button.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(button)
    fireEvent.keyDown(button, { key: 'Escape' })
    expect(button.getAttribute('aria-expanded')).toBe('false')
  })

  it('シート内表示（panelTarget）では先に見出しと閉じるボタン（×）があり、リストは flex で伸ばす', () => {
    const panelTarget = document.createElement('div')
    document.body.appendChild(panelTarget)
    render(<CategorySelect items={items} value={null} onChange={() => {}} panelTarget={panelTarget} />
    )
    fireEvent.click(screen.getByRole('button', { name: '種別で絞り込む' }))
    expect(within(panelTarget).getByText('種別')).toBeTruthy()
    const list = panelTarget.querySelector('.overflow-y-auto')
    expect(list).not.toBeNull()
    // dvh などの数値指定ではなく flex で残りの高さいっぱいに伸ばす
    expect(list.className).toContain('flex-1')
    expect(list.className).not.toContain('max-h-[60dvh]')
    expect(list.className).not.toContain('max-h-64')
    cleanup()
    panelTarget.remove()
  })

  it('シート内表示（panelTarget）の × を押すとパネルが閉じ、元の絞り込み画面に戻る', () => {
    const panelTarget = document.createElement('div')
    document.body.appendChild(panelTarget)
    render(<PanelHarness items={items} panelTarget={panelTarget} />)
    fireEvent.click(screen.getByRole('button', { name: '種別で絞り込む' }))
    expect(screen.getByRole('group', { name: '種別の選択肢' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '種別を閉じる' }))
    expect(screen.queryByRole('group', { name: '種別の選択肢' })).toBeNull()
    // 元の絞り込み画面（ボタン）はそのまま残る
    expect(screen.getByRole('button', { name: '種別で絞り込む' })).toBeTruthy()
    cleanup()
    panelTarget.remove()
  })

  it('通常のドロップダウン表示では選択肢リストが今までどおり max-h-64', () => {
    render(<Harness initial={null} />)
    fireEvent.click(screen.getByRole('button', { name: '種別で絞り込む' }))
    const list = screen.getByRole('group', { name: '種別の選択肢' }).querySelector('.overflow-y-auto')
    expect(list.className).toContain('max-h-64')
    expect(list.className).not.toContain('max-h-[60dvh]')
  })
})
