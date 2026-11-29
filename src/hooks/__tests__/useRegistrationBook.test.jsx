// @vitest-environment jsdom
/**
 * useRegistrationBook フックのテスト
 *
 * 検証内容:
 * - 初期状態は既定冊子（'default'）。localStorage に保存があれば復元される
 * - setRegistrationBookId: 登録先を変え、localStorage に保存する
 * - 不正値（空文字・非文字列）は 'default' に正規化する
 * - 複数フック間で状態が同期する（他のコンポーネントでも反映される）
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { renderHook, act, cleanup } from '@testing-library/react'
import { useRegistrationBook, resetRegistrationBookStore, REGISTRATION_BOOK_STORAGE_KEY } from '../useRegistrationBook'

describe('useRegistrationBook', () => {
  beforeEach(() => {
    localStorage.clear()
    resetRegistrationBookStore()
  })

  afterEach(() => {
    cleanup()
    localStorage.clear()
    resetRegistrationBookStore()
  })

  it('初期状態は既定冊子（default）', () => {
    const { result } = renderHook(() => useRegistrationBook())
    expect(result.current.registrationBookId).toBe('default')
  })

  it('localStorage に保存あれば復元される', () => {
    localStorage.setItem(REGISTRATION_BOOK_STORAGE_KEY, 'sb_travel')
    resetRegistrationBookStore()
    const { result } = renderHook(() => useRegistrationBook())
    expect(result.current.registrationBookId).toBe('sb_travel')
  })

  it('setRegistrationBookId は登録先を変え localStorage に保存する', () => {
    const { result } = renderHook(() => useRegistrationBook())
    act(() => {
      result.current.setRegistrationBookId('sb_travel')
    })
    expect(result.current.registrationBookId).toBe('sb_travel')
    expect(localStorage.getItem(REGISTRATION_BOOK_STORAGE_KEY)).toBe('sb_travel')
  })

  it('不正値（空文字・非文字列）は default に正規化する', () => {
    const { result } = renderHook(() => useRegistrationBook())
    act(() => {
      result.current.setRegistrationBookId('')
    })
    expect(result.current.registrationBookId).toBe('default')
    act(() => {
      result.current.setRegistrationBookId(null)
    })
    expect(result.current.registrationBookId).toBe('default')
    act(() => {
      result.current.setRegistrationBookId(123)
    })
    expect(result.current.registrationBookId).toBe('default')
  })

  it('複数フック間で状態が同期する（他のコンポーネントでも反映される）', () => {
    const a = renderHook(() => useRegistrationBook())
    const b = renderHook(() => useRegistrationBook())
    expect(a.result.current.registrationBookId).toBe('default')
    expect(b.result.current.registrationBookId).toBe('default')
    act(() => {
      a.result.current.setRegistrationBookId('sb_travel')
    })
    expect(a.result.current.registrationBookId).toBe('sb_travel')
    expect(b.result.current.registrationBookId).toBe('sb_travel')
  })
})
