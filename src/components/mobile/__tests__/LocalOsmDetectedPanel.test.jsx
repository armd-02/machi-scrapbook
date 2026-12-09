// @vitest-environment jsdom
/**
 * (#77 第3段階-2) LocalOsmDetectedPanel:
 * - 検索結果に一致する地図上の施設があるローカル施設について
 *   「『うおまん』は、すでに地図に登録されていました」を出し、
 *   画面表記に OpenStreetMap / OSM の名を出さない
 * - 「メモを付け替える」は migrateLocalFacility 経由でキーが変わる
 *   （useMemocho ストア経由なので localStorage にも反映される）
 * - 競合（同じ冊子に付け替え先のメモが既にある）場合は付け替えずに
 *   「同じ冊子に登録済みのメモがあります」と案内する
 * - 閉じる（✕）とそのセッション中の再表示防止（resetLocalDetectDismissals で解除）
 */
import React from 'react'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import LocalOsmDetectedPanel, { resetLocalDetectDismissals } from '../LocalOsmDetectedPanel'
import { resetMemochoStore } from '../../../hooks/useMemocho'
import { MEMOCHO_STORAGE_KEY, loadMemocho } from '../../../utils/memocho'

const LOCAL = {
  type: 'local',
  id: 'uuid-1234',
  name: 'うおまん',
  lat: 34.6075,
  lon: 135.5561,
  tags: { name: 'うおまん' },
  memo: ' frequently go ',
  rating: 0,
  bookId: 'default',
  addedAt: '2026-01-01T00:00:00.000Z',
}

const RESULT = {
  type: 'node',
  id: 14465287286,
  lat: 34.6075,
  lon: 135.5561,
  name: '旬魚旬彩うおまん',
  tags: { name: '旬魚旬彩うおまん' },
}

function setMemocho(items) {
  localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify(items))
}

function keysOf(items) {
  return items.map((item) => `${item.type}/${item.id}`).sort()
}

beforeEach(() => {
  localStorage.clear()
  resetMemochoStore()
  resetLocalDetectDismissals()
})
afterEach(() => cleanup())

describe('LocalOsmDetectedPanel（#77 第3段階-2）', () => {
  it('一致があるときだけ検出を出し、文案に OSM の名を出さない', () => {
    setMemocho([LOCAL])
    render(<LocalOsmDetectedPanel results={[RESULT]} />)
    expect(screen.getByTestId('local-osm-detected-panel')).toBeTruthy()
    expect(screen.getByText('『うおまん』は、すでに地図に登録されていました')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'メモを付け替える' })).toBeTruthy()
    // 既存原則: 画面表記に OpenStreetMap / OSM を出さない
    const panel = screen.getByTestId('local-osm-detected-panel')
    expect(panel.textContent).not.toMatch(/OpenStreetMap|OSM/i)
  })

  it('一致がないときは何も出さない（検索結果にローカル施設を混ぜない）', () => {
    setMemocho([LOCAL])
    const { container } = render(
      <LocalOsmDetectedPanel results={[{ ...RESULT, lat: 35.0, lon: 135.0 }]} />
    )
    expect(container.firstChild).toBeNull()
  })

  it('メモ帳が空でも何も出さない', () => {
    setMemocho([])
    const { container } = render(<LocalOsmDetectedPanel results={[RESULT]} />)
    expect(container.firstChild).toBeNull()
  })

  it('「メモを付け替える」でキーが変わり（local/uuid → node/id）、パネルは消える', () => {
    setMemocho([LOCAL])
    render(<LocalOsmDetectedPanel results={[RESULT]} />)
    fireEvent.click(screen.getByRole('button', { name: 'メモを付け替える' }))
    // ストア（＝localStorage）でキーが付け替わっている
    expect(keysOf(loadMemocho())).toEqual(['node/14465287286'])
    // メモ・評価・冊子は引き継がれている
    const migrated = loadMemocho()[0]
    expect(migrated.memo).toBe(' frequently go ')
    expect(migrated.rating).toBe(0)
    expect(migrated.bookId).toBe('default')
    // (#77 第3段階-3) 検索時検出経由の付け替えは通知の対象外（記録しない）
    expect(localStorage.getItem('machi-migration-notices-v1')).toBeNull()
    // ローカル施設でなくなるので検出は消える（画面即時反映）
    expect(screen.queryByTestId('local-osm-detected-panel')).toBeNull()
  })

  it('競合（同じ冊子に付け替え先が既にある）ときは付け替えない', () => {
    setMemocho([
      LOCAL,
      { type: 'node', id: 14465287286, name: '旬魚旬彩うおまん', lat: 34.6075, lon: 135.5561, tags: { name: '旬魚旬彩うおまん' }, memo: '既存のメモ', rating: 0, bookId: 'default', addedAt: '2026-01-01T00:00:00.000Z' },
    ])
    render(<LocalOsmDetectedPanel results={[RESULT]} />)
    fireEvent.click(screen.getByRole('button', { name: 'メモを付け替える' }))
    // 付け替えられていない（local のまま）
    expect(keysOf(loadMemocho())).toEqual(['local/uuid-1234', 'node/14465287286'])
    expect(screen.getByText('同じ冊子に登録済みのメモがあります')).toBeTruthy()
  })

  it('閉じると消え、同じセッション中は再表示しない', () => {
    setMemocho([LOCAL])
    const { unmount } = render(<LocalOsmDetectedPanel results={[RESULT]} />)
    fireEvent.click(screen.getByRole('button', { name: '閉じる' }))
    expect(screen.queryByTestId('local-osm-detected-panel')).toBeNull()
    // 再描画（別インスタンス）でも再表示しない
    unmount()
    render(<LocalOsmDetectedPanel results={[RESULT]} />)
    expect(screen.queryByTestId('local-osm-detected-panel')).toBeNull()
    // ローカル施設は変更されていない
    expect(keysOf(loadMemocho())).toEqual(['local/uuid-1234'])
    // リセットすれば再び表示される
    resetLocalDetectDismissals()
    render(<LocalOsmDetectedPanel results={[RESULT]} />)
    expect(screen.getByTestId('local-osm-detected-panel')).toBeTruthy()
  })

  it('複数一致は並べて表示し、1件ずつ処理できる', () => {
    const second = { ...LOCAL, id: 'uuid-5678', name: 'たこ焼き処' }
    const secondResult = { type: 'node', id: 2, name: 'たこ焼き処', lat: 34.6075, lon: 135.5561, tags: { name: 'たこ焼き処' } }
    setMemocho([LOCAL, second])
    render(<LocalOsmDetectedPanel results={[RESULT, secondResult]} />)
    expect(screen.getByText('『うおまん』は、すでに地図に登録されていました')).toBeTruthy()
    expect(screen.getByText('『たこ焼き処』は、すでに地図に登録されていました')).toBeTruthy()
    // 1件目だけ付け替えても、2件目はそのまま残る
    fireEvent.click(screen.getAllByRole('button', { name: 'メモを付け替える' })[0])
    expect(keysOf(loadMemocho())).toEqual(['local/uuid-5678', 'node/14465287286'])
    expect(screen.getByText('『たこ焼き処』は、すでに地図に登録されていました')).toBeTruthy()
  })
})