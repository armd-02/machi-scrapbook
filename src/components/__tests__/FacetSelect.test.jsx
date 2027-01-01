// @vitest-environment jsdom
import React from 'react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react'
import { FacetSelect } from '../ResultFilterBar'

afterEach(cleanup)

const GROUPS = [{
  key: 'cuisine',
  label: '料理',
  facets: [
    { value: 'ramen', label: 'ラーメン', count: 3 },
    { value: 'sushi', label: '寿司', count: 2 },
    { value: 'cafe', label: '喫茶店', count: 1 },
  ],
}]

const labelOf = (value) => GROUPS[0].facets.find((f) => f.value === value)?.label ?? value

// (design-p4) 目的タイル選択中の「○○で検索中」表示とは別要件。
// ここではフィルタの2点を検証する:
// 1. 「全て解除」の文言改善（0件になることが分かる表現）
// 2. 単一選択＝ラジオボタン・複数選択＝チェックボックスの形分け
describe('FacetSelect: 単一選択（multiple なし）', () => {
  it('選択肢はチェックボックスではなくラジオボタン（同じ name で排他）', () => {
    render(<FacetSelect groups={GROUPS} value="" onChange={vi.fn()} label="ジャンル" labelOf={labelOf} />)
    fireEvent.click(screen.getByRole('button', { name: 'ジャンルで絞り込む' }))
    const radios = within(screen.getByRole('group', { name: 'ジャンルの選択肢' })).getAllByRole('radio')
    expect(radios).toHaveLength(3)
    expect(radios.every((r) => r.name === radios[0].name)).toBe(true)
    expect(within(screen.getByRole('group', { name: 'ジャンルの選択肢' })).queryAllByRole('checkbox')).toHaveLength(0)
  })

  it('ラジオを選ぶと onChange に値が渡る。選択中は checked、他は unchecked', () => {
    const onChange = vi.fn()
    const Harness = () => {
      const [value, setValue] = React.useState('')
      return (
        <>
          <FacetSelect groups={GROUPS} value={value} onChange={(v) => { setValue(v); onChange(v) }} label="ジャンル" labelOf={labelOf} />
          <output data-testid="value">{value}</output>
        </>
      )
    }
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'ジャンルで絞り込む' }))
    const group = within(screen.getByRole('group', { name: 'ジャンルの選択肢' }))
    fireEvent.click(group.getByRole('radio', { name: /ラーメン/ }))
    expect(onChange).toHaveBeenCalledWith('ramen')
    expect(screen.getByTestId('value').textContent).toBe('ramen')
    expect(group.getByRole('radio', { name: /ラーメン/ }).checked).toBe(true)
    expect(group.getByRole('radio', { name: /寿司/ }).checked).toBe(false)
    // 別のラジオを選ぶと排他で切り替わる（単一選択）
    fireEvent.click(group.getByRole('radio', { name: /寿司/ }))
    expect(screen.getByTestId('value').textContent).toBe('sushi')
    expect(group.getByRole('radio', { name: /ラーメン/ }).checked).toBe(false)
  })

  it('解除ボタンは「すべて表示に戻す」（0件にはならず全件表示に戻る）で onChange("")', () => {
    const Harness = () => {
      const [value, setValue] = React.useState('ramen')
      return (
        <>
          <FacetSelect groups={GROUPS} value={value} onChange={setValue} label="ジャンル" labelOf={labelOf} />
          <output data-testid="value">{value}</output>
        </>
      )
    }
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'ジャンルで絞り込む' }))
    const panel = screen.getByRole('group', { name: 'ジャンルの選択肢' })
    expect(within(panel).queryByRole('button', { name: '全て選択' })).toBeNull() // 単一モードには出ない
    fireEvent.click(within(panel).getByRole('button', { name: 'すべて表示に戻す' }))
    expect(screen.getByTestId('value').textContent).toBe('')
    // 解除後は summary が「すべて」に戻る
    fireEvent.click(screen.getByRole('button', { name: 'ジャンルで絞り込む' }))
    expect(screen.getByRole('button', { name: 'ジャンルで絞り込む' }).textContent).toContain('すべて')
  })
})

describe('FacetSelect: 複数選択（multiple）', () => {
  it('選択肢はチェックボックス（ラジオではない）', () => {
    render(<FacetSelect groups={GROUPS} value={[]} onChange={vi.fn()} label="ジャンル" labelOf={labelOf} multiple />)
    fireEvent.click(screen.getByRole('button', { name: 'ジャンルで絞り込む' }))
    const panel = screen.getByRole('group', { name: 'ジャンルの選択肢' })
    expect(within(panel).getAllByRole('checkbox')).toHaveLength(3)
    expect(within(panel).queryAllByRole('radio')).toHaveLength(0)
  })

  it('解除ボタンは「全て解除（0件表示）」で onChange([])＝選択なし（0件）になる', () => {
    const Harness = () => {
      const [value, setValue] = React.useState(['ramen', 'sushi'])
      return (
        <>
          <FacetSelect groups={GROUPS} value={value} onChange={setValue} label="ジャンル" labelOf={labelOf} multiple />
          <output data-testid="value">{JSON.stringify(value)}</output>
        </>
      )
    }
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'ジャンルで絞り込む' }))
    const panel = screen.getByRole('group', { name: 'ジャンルの選択肢' })
    fireEvent.click(within(panel).getByRole('button', { name: '全て解除（0件表示）' }))
    expect(screen.getByTestId('value').textContent).toBe('[]')
    // summary が「選択なし」になる（0件表示の予兆がボタンに出る）
    expect(screen.getByRole('button', { name: 'ジャンルで絞り込む' }).textContent).toContain('選択なし')
    // 単一モードの文言（すべて表示に戻す）は出ない
    expect(within(screen.getByRole('group', { name: 'ジャンルの選択肢' })).queryByRole('button', { name: 'すべて表示に戻す' })).toBeNull()
  })
})

describe('FacetSelect: シート内表示（panelTarget）', () => {
  const PanelHarness = ({ groups, panelTarget }) => {
    const [open, setOpen] = React.useState(false)
    return <FacetSelect groups={groups} value={[]} onChange={vi.fn()} label="ジャンル" labelOf={labelOf} multiple
      panelTarget={panelTarget} panelOpen={open} onPanelOpenChange={setOpen} />
  }

  it('先に見出しと閉じるボタン（×）があり、×でパネルが閉じて元の絞り込み画面に戻る', () => {
    const panelTarget = document.createElement('div')
    document.body.appendChild(panelTarget)
    render(<PanelHarness groups={GROUPS} panelTarget={panelTarget} />)
    fireEvent.click(screen.getByRole('button', { name: 'ジャンルで絞り込む' }))
    expect(within(panelTarget).getByText('ジャンル')).toBeTruthy()
    expect(screen.getByRole('group', { name: 'ジャンルの選択肢' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'ジャンルを閉じる' }))
    expect(screen.queryByRole('group', { name: 'ジャンルの選択肢' })).toBeNull()
    expect(screen.getByRole('button', { name: 'ジャンルで絞り込む' })).toBeTruthy()
    panelTarget.remove()
  })

  it('選択肢リストは dvh などの数値指定ではなく flex で伸ばす', () => {
    const panelTarget = document.createElement('div')
    document.body.appendChild(panelTarget)
    render(<PanelHarness groups={GROUPS} panelTarget={panelTarget} />)
    fireEvent.click(screen.getByRole('button', { name: 'ジャンルで絞り込む' }))
    const list = panelTarget.querySelector('.overflow-y-auto')
    expect(list).not.toBeNull()
    expect(list.className).toContain('flex-1')
    expect(list.className).not.toContain('max-h-64')
    panelTarget.remove()
  })

  it('通常のドロップダウン表示（panelTarget なし）では閉じるボタンが出ず、従来どおり max-h-64', () => {
    render(<FacetSelect groups={GROUPS} value={[]} onChange={vi.fn()} label="ジャンル" labelOf={labelOf} multiple />)
    fireEvent.click(screen.getByRole('button', { name: 'ジャンルで絞り込む' }))
    expect(screen.queryByRole('button', { name: 'ジャンルを閉じる' })).toBeNull()
    const list = screen.getByRole('group', { name: 'ジャンルの選択肢' }).querySelector('.overflow-y-auto')
    expect(list.className).toContain('max-h-64')
  })
})