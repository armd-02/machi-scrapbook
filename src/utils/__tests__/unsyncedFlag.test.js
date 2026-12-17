// @vitest-environment jsdom
/**
 * (unsynced-indicator) 未同期フラグ（utils/unsyncedFlag.js）のユニットテスト
 *
 * 検証内容:
 * - markUnsynced / clearUnsynced で isUnsynced が切り替わる
 * - localStorage（machi-cmm-unsynced-v1）に永続化される
 * - 同じ方向の操作を繰り返しても購読者に通知しない（変化のあるときだけ通知）
 * - 購読の解除后可以に通知が飛ばない
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import {
  UNSYNCED_FLAG_KEY,
  isUnsynced,
  markUnsynced,
  clearUnsynced,
  subscribeUnsynced,
  resetUnsyncedState,
} from '../unsyncedFlag'

beforeEach(() => {
  localStorage.clear()
  resetUnsyncedState()
})

afterEach(() => {
  localStorage.clear()
  resetUnsyncedState()
})

describe('未同期フラグの単体挙動（unsynced-indicator）', () => {
  it('初期状態は未同期でない', () => {
    expect(isUnsynced()).toBe(false)
  })

  it('markUnsynced で立て、clearUnsynced で下りる', () => {
    markUnsynced()
    expect(isUnsynced()).toBe(true)
    clearUnsynced()
    expect(isUnsynced()).toBe(false)
  })

  it('localStorage に永続化され、再読み込み（モジュール状態リセット）後も残る', () => {
    markUnsynced()
    expect(localStorage.getItem(UNSYNCED_FLAG_KEY)).toBe('1')
    // モジュール状態だけ忘れて読み直させる（アプリ再起動相当于）
    resetUnsyncedState()
    expect(isUnsynced()).toBe(true)
    clearUnsynced()
    expect(localStorage.getItem(UNSYNCED_FLAG_KEY)).toBeNull()
    resetUnsyncedState()
    expect(isUnsynced()).toBe(false)
  })

  it('既に立っているとき markUnsynced、既に下りのとき clearUnsynced は通知しない', () => {
    let calls = 0
    const unsubscribe = subscribeUnsynced(() => { calls += 1 })
    markUnsynced()
    expect(calls).toBe(1)
    markUnsynced()
    expect(calls).toBe(1) // 変化なし → 通知しない
    clearUnsynced()
    expect(calls).toBe(2)
    clearUnsynced()
    expect(calls).toBe(2) // 変化なし → 通知しない
    unsubscribe()
    markUnsynced()
    expect(calls).toBe(2) // 購読解除後は通知されない
  })

  it('購読者への変化通知は markUnsynced と clearUnsynced の両方である', () => {
    const seen = []
    const unsubscribe = subscribeUnsynced(() => { seen.push(isUnsynced()) })
    markUnsynced()
    clearUnsynced()
    unsubscribe()
    expect(seen).toEqual([true, false])
  })

  it('不正な localStorage 値は未同期でない扱いにする', () => {
    localStorage.setItem(UNSYNCED_FLAG_KEY, 'true')
    expect(isUnsynced()).toBe(false)
  })
})