// @vitest-environment jsdom
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import { useCmmRestore, resetCmmRestoreStore } from '../useCmmRestore'
import { useMemocho, resetMemochoStore } from '../useMemocho'
import { resetScrapbooksStore } from '../useScrapbooks'
import { restoreMemos } from '../../utils/cmmRestore'
import { saveMemocho, MEMOCHO_STORAGE_KEY } from '../../utils/memocho'
import { SCRAPBOOKS_STORAGE_KEY } from '../../utils/scrapbooks'

vi.mock('../../utils/cmmRestore', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, restoreMemos: vi.fn() }
})

// saveMemocho をモックにして、保存の成否を制御する（localStorage.setItem を spy するのは
// jsdom では有効化されないため）。成功時は無操作、失敗時は throw する。
vi.mock('../../utils/memocho', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, saveMemocho: vi.fn() }
})

function makeItem(overrides = {}) {
  return {
    type: 'node',
    id: 1001,
    name: 'テスト珈琲店',
    lat: 34.85,
    lon: 135.5,
    tags: { name: 'テスト珈琲店', amenity: 'cafe' },
    memo: '',
    addedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }
}

function seedMemos(items) {
  localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify(items))
}

function seedBooks(books) {
  localStorage.setItem(SCRAPBOOKS_STORAGE_KEY, JSON.stringify(books))
}

function baseResult(items) {
  return {
    books: [],
    items,
    restoredBooks: 0,
    added: 0,
    updated: 0,
    skipped: 0,
    conflicts: 0,
    ambiguous: 0,
    privateSkipped: 0,
    detached: 0,
    defaultBookFallback: 0,
    errors: [],
  }
}

const session = { userid: 'user1' }

function RestoreHarness() {
  const { status, result, runRestore } = useCmmRestore()
  const memocho = useMemocho()
  return (
    <div>
      <button data-testid="run" onClick={() => runRestore(session)}>実行</button>
      <button
        data-testid="edit"
        onClick={() => memocho.setItems([...memocho.items, makeItem({ id: 2002, name: '編集済み' })])}
      >編集</button>
      <span data-testid="status">{status}</span>
      <span data-testid="errors">{result ? String(result.errors.length) : 'null'}</span>
      <span data-testid="added">{result ? String(result.added) : 'null'}</span>
      <span data-testid="items">{memocho.items.length}</span>
    </div>
  )
}

beforeEach(() => {
  localStorage.clear()
  resetMemochoStore()
  resetScrapbooksStore()
  resetCmmRestoreStore()
  seedMemos([makeItem()])
  seedBooks([{ id: 'default', name: 'デフォルト', createdAt: '2026-01-01T00:00:00Z', public: true }])
  restoreMemos.mockReset()
  saveMemocho.mockImplementation(() => {})
})

afterEach(() => {
  cleanup()
  localStorage.clear()
  resetMemochoStore()
  resetScrapbooksStore()
  resetCmmRestoreStore()
  vi.restoreAllMocks()
})

describe('useCmmRestore', () => {
  it('戻り値の status は state.status と一致する（window.status を拾わない）', async () => {
    restoreMemos.mockResolvedValue(baseResult([makeItem({ id: 1001, name: '復元' })]))
    render(<RestoreHarness />)

    expect(screen.getByTestId('status').textContent).toBe('idle')
    fireEvent.click(screen.getByTestId('run'))
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('done'))
    // 保存が成功しているのでエラーは出ない
    expect(screen.getByTestId('errors').textContent).toBe('0')
  })

  it('保存失敗時は成功通知にならない（errors に保存失敗を含む）', async () => {
    restoreMemos.mockResolvedValue(baseResult([makeItem({ id: 1001, name: '復元' })]))
    render(<RestoreHarness />)

    // 復元反映時の保存を失敗させる（localStorage 容量超過の模擬）
    saveMemocho.mockImplementation(() => { throw new Error('quota exceeded') })
    fireEvent.click(screen.getByTestId('run'))
    await waitFor(() => expect(screen.getByTestId('errors').textContent).toBe('1'))
    expect(screen.getByTestId('status').textContent).toBe('done')
  })

  it('復元中の編集があっても編集が消えない', async () => {
    // restoreMemos は入力した memos をそのまま items として返す（編集は保持）
    restoreMemos.mockImplementation(async (args) => baseResult(args.memos))
    render(<RestoreHarness />)

    // 復元を開始（restoreMemos が pending の状態）
    fireEvent.click(screen.getByTestId('run'))
    // pending 中に編集を行う
    fireEvent.click(screen.getByTestId('edit'))

    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('done'))
    // 編集したアイテムが保持されている（1 件 + 編集 1 件）
    expect(screen.getByTestId('items').textContent).toBe('2')
    // 保存は成功していたのでエラーはない
    expect(screen.getByTestId('errors').textContent).toBe('0')
  })
})
