/**
 * 匿名評価者トークン（raterToken.js）のテスト。
 * localStorage のみを使う（ネットワーク・DOM の他機能には触れない）。
 */
// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest'
import { loadRaterToken, clearRaterToken } from '../raterToken'

const KEY = 'machi-scrapbook-rater-token-v1'

beforeEach(() => {
  localStorage.clear()
})

describe('loadRaterToken', () => {
  it('初回はトークンを発行して localStorage に保存する', () => {
    const token = loadRaterToken()
    expect(typeof token).toBe('string')
    expect(token).toMatch(/^[A-Za-z0-9_-]{8,128}$/)
    expect(localStorage.getItem(KEY)).toBe(token)
  })

  it('2回目は同じトークンを返す（保存済みの値再利用）', () => {
    const first = loadRaterToken()
    expect(loadRaterToken()).toBe(first)
  })

  it('保存値が不正（短すぎる・不正文字）なら新規発行して上書きする', () => {
    localStorage.setItem(KEY, 'bad token!')
    const token = loadRaterToken()
    expect(token).not.toBe('bad token!')
    expect(localStorage.getItem(KEY)).toBe(token)

    localStorage.setItem(KEY, 'short')
    const token2 = loadRaterToken()
    expect(token2).toMatch(/^[A-Za-z0-9_-]{8,128}$/)
  })

  it('トークンの形式はサーバー検証（英数と - _ の 8〜128 文字）に収まる', () => {
    // server/lib/HttpUtil.php の isValidRaterToken と同じ制約
    for (let i = 0; i < 20; i++) {
      clearRaterToken()
      const token = loadRaterToken()
      expect(token).toMatch(/^[A-Za-z0-9_-]{8,128}$/)
    }
  })
})

describe('clearRaterToken', () => {
  it('保存されたトークンを消す', () => {
    loadRaterToken()
    clearRaterToken()
    expect(localStorage.getItem(KEY)).toBeNull()
  })
})