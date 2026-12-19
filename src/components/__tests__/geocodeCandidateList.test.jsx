// @vitest-environment jsdom
/**
 * GeocodeCandidateList の表示テスト。
 *
 * 距離表示の分離（ユーザー指摘 2026-12-19）:
 * サジェスト候補行で距離を名前と分けて表示する。
 * - 名前（種別・都道府県等）は geocodeCandidateLabel({ includeDistance: false })
 * - 距離（約N m / 約N km）は geocodeCandidateDistanceText で別要素として
 *   行の右寄せに出す（名前＋種別と距離が混ざらない）
 * - 距離が無い候補（距離0・未計算・label 事先験付きの履歴行）は距離部分なし
 */
import React from 'react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import GeocodeCandidateList from '../GeocodeCandidateList'

afterEach(cleanup)

const noop = () => {}

describe('GeocodeCandidateList: 距離を名前と分けて表示する', () => {
  it('名前（種別）と距離が別要素に分かれる（距離は行の右側の別span）', () => {
    render(
      <GeocodeCandidateList
        candidates={[
          { name: '摂津富田', kind: '駅', prefecture: '大阪府', city: '摂津市', distanceKm: 16.2 },
        ]}
        onSelect={noop}
      />
    )
    const option = screen.getByRole('option')
    // 名前部分に距離が混ざらない（括弧書きに「・約16km」が入らない）
    expect(option.textContent).toContain('摂津富田（駅・大阪府摂津市）')
    expect(option.textContent).not.toContain('駅・約')
    // 距離は別要素として行内に表示される
    const spans = option.querySelectorAll('span')
    const distanceSpan = Array.from(spans).find((s) => s.textContent === '約16km')
    expect(distanceSpan).toBeTruthy()
    expect(distanceSpan.className).toContain('shrink-0')
  })

  it('距離が無い候補は距離要素を出さず名前ラベルだけ表示', () => {
    render(
      <GeocodeCandidateList
        candidates={[
          { name: '梅田駅', kind: '駅', distanceKm: 0 },
          { name: '高槻市', kind: '自治体', prefecture: '大阪府' },
        ]}
        onSelect={noop}
      />
    )
    const options = screen.getAllByRole('option')
    expect(options[0].textContent).toBe('梅田駅（駅）')
    expect(options[1].textContent).toBe('高槻市（自治体・大阪府）')
    // 「約」で始まる距離テキストはどの行にもない
    expect(screen.queryByText(/^約/)).toBeNull()
  })

  it('label 事先験付きの候補（履歴など）は距離を右に出さない', () => {
    render(
      <GeocodeCandidateList
        candidates={[
          { label: '梅田（梅田駅・大阪府大阪市北区梅田1丁目）', distanceKm: 16.2 },
        ]}
        onSelect={noop}
      />
    )
    const option = screen.getByRole('option')
    expect(option.textContent).toContain('梅田（梅田駅・大阪府大阪市北区梅田1丁目）')
    expect(screen.queryByText(/^約/)).toBeNull()
  })

  it('候補タップで onSelect に候補が渡る', () => {
    const onSelect = vi.fn()
    const candidate = { name: '梅田駅', kind: '駅', distanceKm: 0.32 }
    render(<GeocodeCandidateList candidates={[candidate]} onSelect={onSelect} />)
    fireEvent.click(screen.getByRole('option'))
    expect(onSelect).toHaveBeenCalledWith(candidate)
  })
})
describe('GeocodeCandidateList: 最近使った地名の履歴×ボタン', () => {
  const historyRow = { label: '梅田（梅田駅）', query: '梅田', displayName: '梅田駅', center: { lat: 34.7, lon: 135.5 }, municipality: false, removable: true }

  it('onRemove 指定時 removable 付きの行に×ボタンが出る', () => {
    render(<GeocodeCandidateList candidates={[historyRow]} onSelect={noop} onRemove={noop} />)
    expect(screen.getByRole('button', { name: '梅田（梅田駅）を履歴から削除' })).toBeTruthy()
  })

  it('×タップで onRemove に候補が渡り、onSelect（地名選択）は発火しない', () => {
    const onSelect = vi.fn()
    const onRemove = vi.fn()
    render(<GeocodeCandidateList candidates={[historyRow]} onSelect={onSelect} onRemove={onRemove} />)
    fireEvent.click(screen.getByRole('button', { name: '梅田（梅田駅）を履歴から削除' }))
    expect(onRemove).toHaveBeenCalledWith(historyRow)
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('行本体（option）のタップは従来どおり onSelect が発火し、onRemove は呼ばれない', () => {
    const onSelect = vi.fn()
    const onRemove = vi.fn()
    render(<GeocodeCandidateList candidates={[historyRow]} onSelect={onSelect} onRemove={onRemove} />)
    fireEvent.click(screen.getByRole('option'))
    expect(onSelect).toHaveBeenCalledWith(historyRow)
    expect(onRemove).not.toHaveBeenCalled()
  })

  it('onRemove が未指定なら×ボタンは出ない（サジェスト等の従来表示）', () => {
    render(<GeocodeCandidateList candidates={[historyRow]} onSelect={noop} />)
    expect(screen.queryByRole('button', { name: /履歴から削除/ })).toBeNull()
  })

  it('removable フラグのない候補（サジェスト・複数候補）には onRemove 指定でも×が出ない', () => {
    const suggestRow = { name: '梅田駅', kind: '駅', prefecture: '大阪府', distanceKm: 0.3 }
    render(<GeocodeCandidateList candidates={[suggestRow]} onSelect={noop} onRemove={noop} />)
    expect(screen.queryByRole('button', { name: /履歴から削除/ })).toBeNull()
  })

  it('disabled 時は×ボタンも無効化される', () => {
    render(<GeocodeCandidateList candidates={[historyRow]} onSelect={noop} onRemove={noop} disabled />)
    expect(screen.getByRole('button', { name: '梅田（梅田駅）を履歴から削除' }).disabled).toBe(true)
  })
})
