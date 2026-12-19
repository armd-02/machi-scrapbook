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