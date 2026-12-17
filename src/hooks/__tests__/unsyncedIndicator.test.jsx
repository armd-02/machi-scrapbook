// @vitest-environment jsdom
/**
 * (unsynced-indicator) 「未同期の変更」フラグの統合テスト
 *
 * 保存の中心経路（useMemocho / useScrapbooks の setStore）でフラグが立ち、
 * 同期成功（useCmmSync の executeSync）で下りることを検証する。
 *
 * 検証内容:
 * - メモの追加・編集・削除・全消去でフラグが立つ（保存の中心経路）
 * - 冊子の公開切替・名前変更・説明文・テーマ変更でフラグが立つ
 * - 手動同期（runSync）成功時（lastSyncAt 確定）にフラグが下りる
 * - バックグラウンド同期（silent: true）成功時も同様に下りる
 * - 同期失敗時（lastSyncAt が null）はフラグが立ったまま
 * - localStorage（machi-cmm-unsynced-v1）に永続化される
 *
 * syncMemos はモックし、ネットワークにはアクセスしない。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useMemocho, resetMemochoStore } from '../useMemocho'
import { useScrapbooks, resetScrapbooksStore } from '../useScrapbooks'
import { useCmmSync } from '../useCmmSync'
import { resetUnsyncedState, isUnsynced, UNSYNCED_FLAG_KEY } from '../../utils/unsyncedFlag'
import { MEMOCHO_STORAGE_KEY } from '../../utils/memocho'
import { syncMemos } from '../../utils/cmmSync'

vi.mock('../../utils/cmmSync', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, syncMemos: vi.fn() }
})

const okResult = (overrides = {}) => ({
  created: [],
  updated: [],
  deleted: [],
  imported: [],
  errors: [],
  lastSyncAt: '2026-01-18T14:32:00Z',
  ...overrides,
})

beforeEach(() => {
  localStorage.clear()
  resetMemochoStore()
  resetScrapbooksStore()
  resetUnsyncedState()
  vi.clearAllMocks()
  syncMemos.mockResolvedValue(okResult())
})

afterEach(() => {
  localStorage.clear()
  resetMemochoStore()
  resetScrapbooksStore()
  resetUnsyncedState()
  vi.restoreAllMocks()
})

describe('保存の中心経路でのフラグがせ（unsynced-indicator）', () => {
  it('メモの追加でフラグが立ち、localStorage にも残る', () => {
    const { result } = renderHook(() => useMemocho())
    expect(isUnsynced()).toBe(false)

    act(() => {
      result.current.add({ type: 'node', id: 1, name: 'カフェ', tags: { amenity: 'cafe' } })
    })

    expect(isUnsynced()).toBe(true)
    expect(localStorage.getItem(UNSYNCED_FLAG_KEY)).toBe('1')
  })

  it('メモの編集（setMemo）と削除（remove）でもフラグが立つ', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([
      { type: 'node', id: 2, name: '公園', lat: 34, lon: 135, tags: {}, memo: '', addedAt: '2026-01-01T00:00:00.000Z' },
    ]))
    resetMemochoStore()
    const { result } = renderHook(() => useMemocho())

    act(() => { result.current.setMemo('node/2', '新しいメモ') })
    expect(isUnsynced()).toBe(true)

    resetUnsyncedState()
    clearFlagViaLocalStorage()
    act(() => { result.current.remove('node/2') })
    expect(isUnsynced()).toBe(true)
  })

  it('全消去（wipeAll）でもフラグが立つ', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([
      { type: 'node', id: 3, name: '珈琲店', lat: 34, lon: 135, tags: {}, memo: '', addedAt: '2026-01-01T00:00:00.000Z' },
    ]))
    resetMemochoStore()
    const { result } = renderHook(() => useMemocho())

    act(() => { result.current.wipeAll() })
    expect(isUnsynced()).toBe(true)
  })

  it('冊子の公開切替（setPublic）でフラグが立つ', () => {
    const { result } = renderHook(() => useScrapbooks())
    act(() => { result.current.setPublic('default', true) })
    expect(isUnsynced()).toBe(true)
  })

  it('冊子の名前変更（rename）と説明文（setDescription）・テーマ（setTheme）でもフラグが立つ', () => {
    const { result } = renderHook(() => useScrapbooks())

    act(() => { result.current.rename('default', ' café ') })
    expect(isUnsynced()).toBe(true)

    resetUnsyncedState()
    clearFlagViaLocalStorage()
    act(() => { result.current.setDescription('default', '説明文') })
    expect(isUnsynced()).toBe(true)

    resetUnsyncedState()
    clearFlagViaLocalStorage()
    act(() => { result.current.setTheme('default', 'sakura') })
    expect(isUnsynced()).toBe(true)
  })
})

describe('同期成功・失敗時のフラグの挙動（unsynced-indicator）', () => {
  function flagViaStore() {
    const memo = renderHook(() => useMemocho())
    act(() => {
      memo.result.current.add({ type: 'node', id: 9, name: '未同期メモ', tags: {} })
    })
    memo.unmount()
    expect(isUnsynced()).toBe(true)
  }

  it('手動同期 success（lastSyncAt 確定）でフラグが下りる', async () => {
    flagViaStore()
    const { result } = renderHook(() => useCmmSync())
    await act(async () => { await result.current.runSync({ userid: 'user' }) })
    expect(isUnsynced()).toBe(false)
    expect(localStorage.getItem(UNSYNCED_FLAG_KEY)).toBeNull()
  })

  it('バックグラウンド同期（silent: true）成功でもフラグが下りる', async () => {
    flagViaStore()
    const { result } = renderHook(() => useCmmSync())
    await act(async () => { await result.current.runSync({ userid: 'user' }, { silent: true }) })
    expect(isUnsynced()).toBe(false)
  })

  it('同期失敗時（lastSyncAt が null）はフラグが立ったまま', async () => {
    syncMemos.mockResolvedValue(okResult({ lastSyncAt: null, errors: [{ kind: 'auth', message: '認証エラー' }] }))
    flagViaStore()
    const { result } = renderHook(() => useCmmSync())
    await act(async () => { await result.current.runSync({ userid: 'user' }) })
    expect(isUnsynced()).toBe(true)
    expect(localStorage.getItem(UNSYNCED_FLAG_KEY)).toBe('1')
  })
})

// localStorage 上のフラグだけ消す（モジュール状態は残す）ヘルパー
function clearFlagViaLocalStorage() {
  localStorage.removeItem(UNSYNCED_FLAG_KEY)
}