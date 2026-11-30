// @vitest-environment jsdom
/**
 * (作業スペース系 電源・Wi-Fi) WorkspacePowerWifiSummary:
 * - 「⚡ 電源あり a件（x%）」「📶 Wi-Fi あり b件（y%）」が表示される
 * - 母数（対象施設数）は title と aria-label に載る
 * - 対象施設が0件（・空配列）のときは何も表示しない
 */
import React from 'react'
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import WorkspacePowerWifiSummary from '../WorkspacePowerWifiSummary'

const mk = (id, tags) => ({ type: 'node', id, tags })

afterEach(() => cleanup())

describe('WorkspacePowerWifiSummary', () => {
  it('「電源あり a件（x%）」「Wi-Fi あり b件（y%）」が表示される（母数は対象施設のみ）', () => {
    render(
      <WorkspacePowerWifiSummary
        results={[
          mk(1, { amenity: 'cafe', internet_access: 'wlan', socket: 'yes' }),
          mk(2, { amenity: 'cafe', internet_access: 'no' }),
          mk(3, { amenity: 'library' }),
          mk(4, { amenity: 'restaurant', internet_access: 'wlan' }), // 対象外
        ]}
      />
    )
    // 母数=対象3件: 電源あり1件（33%）・Wi-Fiあり1件（33%）
    expect(screen.getByText('⚡ 電源あり 1件（33%）')).toBeTruthy()
    expect(screen.getByText('📶 Wi-Fi あり 1件（33%）')).toBeTruthy()
  })

  it('空配列・null でも何も表示しない', () => {
    const { container } = render(<WorkspacePowerWifiSummary results={[]} />)
    expect(container.firstChild).toBeNull()
    cleanup()
    const r2 = render(<WorkspacePowerWifiSummary results={null} />)
    expect(r2.container.firstChild).toBeNull()
  })
})
