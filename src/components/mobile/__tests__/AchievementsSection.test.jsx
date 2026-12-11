// @vitest-environment jsdom
/**
 * 実績セクション（AchievementsSection）のテスト
 * - 見出しの解放数（＋市町村件数）
 * - 解放済みカード: 名前・説明・解放日、解放日の新しい順
 * - 未解放の固定実績: グレーでも名前と条件（説明）を出す（「？？？」にしない）
 * - 市町村ごとの実績は解放済みのみ表示
 * - スクラップブックストア変更時の自動読み直し（共通経路の記録が反映される）
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, act } from '@testing-library/react'
import AchievementsSection from '../AchievementsSection'
import { ACHIEVEMENTS_STORAGE_KEY, MUNICIPALITY_PREFIX } from '../../../utils/achievements'
import { resetMemochoStore } from '../../../hooks/useMemocho'
import { resetScrapbooksStore } from '../../../hooks/useScrapbooks'
import { renderHook } from '@testing-library/react'
import { useMemocho } from '../../../hooks/useMemocho'

function seedRecords(records) {
  localStorage.setItem(ACHIEVEMENTS_STORAGE_KEY, JSON.stringify(records))
}

beforeEach(() => {
  localStorage.clear()
  resetMemochoStore()
  resetScrapbooksStore()
})
afterEach(() => {
  cleanup()
  localStorage.clear()
  resetMemochoStore()
  resetScrapbooksStore()
})

describe('見出し', () => {
  it('解放0件のとき「0件解放」', () => {
    render(<AchievementsSection />)
    expect(screen.getByTestId('achievements-count').textContent).toBe('0件解放')
    expect(screen.queryByTestId('achievements-muni-count')).toBeNull()
  })

  it('解放数と市町村の件数を添える', () => {
    seedRecords({
      'first-memo': { unlockedAt: '2026-01-01T00:00:00.000Z' },
      'memo-10': { unlockedAt: '2026-02-01T00:00:00.000Z' },
      [`${MUNICIPALITY_PREFIX}宇治市`]: { unlockedAt: '2026-01-01T00:00:00.000Z' },
    })
    render(<AchievementsSection />)
    expect(screen.getByTestId('achievements-count').textContent).toBe('3件解放')
    expect(screen.getByTestId('achievements-muni-count').textContent).toContain('市町村 1件')
  })
})

describe('解放済みカード', () => {
  it('名前・説明・解放日を表示する', () => {
    seedRecords({
      'first-memo': { unlockedAt: '2026-01-02T12:00:00.000Z' }, // UTC/JST どちらでも 1/2
    })
    render(<AchievementsSection />)
    const card = screen.getByText('はじめてのメモ').closest('li')
    expect(card.textContent).toContain('スクラップブックに施設を初めて追加しました')
    expect(card.textContent).toContain('2026/1/2 解放')
  })

  it('解放日の新しい順に並ぶ', () => {
    seedRecords({
      'first-memo': { unlockedAt: '2026-01-01T00:00:00.000Z' },
      'first-delete': { unlockedAt: '2026-06-01T00:00:00.000Z' },
      'memo-10': { unlockedAt: '2026-03-01T00:00:00.000Z' },
    })
    render(<AchievementsSection />)
    const names = screen.getAllByRole('listitem').map((li) => li.querySelector('p')?.textContent)
    expect(names.slice(0, 3)).toEqual(['はじめてのメモ削除', 'メモ10件', 'はじめてのメモ'])
  })

  it('市町村ごとの実績は解放済みならカードに表示される', () => {
    seedRecords({
      [`${MUNICIPALITY_PREFIX}宇治市`]: { unlockedAt: '2026-01-01T00:00:00.000Z' },
    })
    render(<AchievementsSection />)
    expect(screen.getByText('〈宇治市〉ではじめてのメモ')).toBeTruthy()
  })

  it('記録にあっても定義できない ID（未知の実績）は表示しない', () => {
    seedRecords({
      'first-memo': { unlockedAt: '2026-01-01T00:00:00.000Z' },
      'unknown-achievement': { unlockedAt: '2026-01-01T00:00:00.000Z' },
    })
    render(<AchievementsSection />)
    // 件数にも数えられず、カードも出ない（定義のある1件のみ）
    expect(screen.getByTestId('achievements-count').textContent).toBe('1件解放')
    expect(screen.getAllByRole('listitem').length).toBe(11) // 解放1 + 未解放固定10（aria-hidden の見出しは除く）
  })
})

describe('未解放の固定実績', () => {
  it('名前と条件（説明）を出し、「？？？」にしない', () => {
    render(<AchievementsSection />)
    // 固定実績のうち未解放のものが名前と説明付きで並ぶ
    const lockedCards = document.querySelectorAll('[data-locked="true"]')
    expect(lockedCards.length).toBe(11) // 静的定義11件のすべて（解放0件のとき）
    const text = document.querySelector('[data-testid="achievements-section"]').textContent
    expect(text).not.toContain('？？？')
    // 例: メモ10件は条件が読める
    expect(text).toContain('スクラップブックにメモを10件追加しました')
    expect(text).toContain('メモ50件')
    // 市町村ごとの実績は未解放のままでは出ない
    expect(text).not.toContain('ではじめてのメモ')
  })

  it('解放済みの実績は未解放リストに出ない', () => {
    seedRecords({ 'first-memo': { unlockedAt: '2026-01-01T00:00:00.000Z' } })
    render(<AchievementsSection />)
    const lockedCards = document.querySelectorAll('[data-locked="true"]')
    expect(lockedCards.length).toBe(10) // 静的11件 − 解放1件
  })
})

describe('ストア変更時の自動読み直し', () => {
  it('メモ追加で共通経路が記録した実績がすぐ反映される', () => {
    const helper = renderHook(() => useMemocho())
    render(<AchievementsSection />)
    expect(screen.getByTestId('achievements-count').textContent).toBe('0件解放')

    act(() => {
      helper.result.current.add({
        type: 'node', id: 2001, lat: 34.85, lon: 135.5,
        tags: { name: 'テスト店', amenity: 'cafe', 'addr:city': '宇治市' },
      })
    })

    expect(screen.getByTestId('achievements-count').textContent).toBe('2件解放')
    expect(screen.getByTestId('achievements-muni-count').textContent).toContain('市町村 1件')
    expect(screen.getByText('はじめてのメモ')).toBeTruthy()
  })
})