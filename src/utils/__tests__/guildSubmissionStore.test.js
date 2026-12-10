// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SUBMISSION_STATUSES, submissionStatusInfo, loadSubmissionLinks, saveSubmissionLink, removeSubmissionLink, getSubmissionLink, restoreSubmissionLinks } from '../guildSubmissionStore'

const KEY = 'machi-guild-submissions-v1'
const emptyLink = { submissionId: null, status: null, version: null, requestId: null, osmType: null, osmId: null, reviewComment: null, updatedAt: null }

beforeEach(() => {
  const data = new Map()
  vi.stubGlobal('localStorage', {
    getItem: vi.fn((key) => data.get(key) ?? null),
    setItem: vi.fn((key, value) => data.set(key, String(value))),
  })
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('submissionStatusInfo', () => {
  const cases = [
    ['pending', '審査待ち', false, true],
    ['returned', '差戻し', true, true],
    ['rejected', '却下', false, false],
    ['approved', '承認済み・マッピング待ち', false, false],
    ['completed', 'OpenStreetMap地物確認済み', false, false],
    ['cancelled', '取消', false, false],
  ]
  it('6状態を定義する', () => expect(SUBMISSION_STATUSES).toEqual(cases.map(([status]) => status)))
  it.each(cases)('%s の表示と操作可否', (status, label, canResubmit, canCancel) => {
    expect(submissionStatusInfo(status)).toEqual({ label, description: expect.any(String), canResubmit, canCancel })
    expect(submissionStatusInfo(status).description.length).toBeGreaterThan(0)
  })
  it.each(['unknown', 'toString', '__proto__', null, undefined])('未知状態 %s は null', (status) => expect(submissionStatusInfo(status)).toBeNull())
})

describe('対応付けストア', () => {
  it('未保存なら空、見つからない施設は null', () => {
    expect(loadSubmissionLinks()).toEqual({})
    expect(getSubmissionLink('facility-a')).toBeNull()
    expect(getSubmissionLink('toString')).toBeNull()
  })
  it('全項目を保存・取得し、他施設を保持して上書き・削除する', () => {
    const link = { submissionId: 12, status: 'returned', version: 2, requestId: 'req-1', osmType: 'node', osmId: 123, reviewComment: '住所を確認してください', updatedAt: '2026-12-01T00:00:00.000Z' }
    expect(saveSubmissionLink('facility-a', link)).toEqual({ 'facility-a': link })
    expect(getSubmissionLink('facility-a')).toEqual(link)
    saveSubmissionLink('facility-b', { submissionId: 13 })
    const replaced = saveSubmissionLink('facility-a', { status: 'pending', updatedAt: link.updatedAt })
    expect(replaced['facility-a']).toEqual({ ...emptyLink, status: 'pending', updatedAt: link.updatedAt })
    expect(replaced['facility-b'].submissionId).toBe(13)
    expect(removeSubmissionLink('facility-a')).toEqual({ 'facility-b': replaced['facility-b'] })
    expect(getSubmissionLink('facility-a')).toBeNull()
    expect(removeSubmissionLink('absent')).toEqual(loadSubmissionLinks())
  })
  it('省略項目を null、updatedAt を現在の ISO 時刻にする', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-02T03:00:00Z'))
    expect(saveSubmissionLink('facility-a', {})['facility-a']).toEqual({ ...emptyLink, updatedAt: '2026-12-02T03:00:00.000Z' })
  })
  it('読み取りでは欠落項目を null にする', () => {
    localStorage.setItem(KEY, JSON.stringify({ a: { submissionId: 1 } }))
    expect(loadSubmissionLinks()).toEqual({ a: { ...emptyLink, submissionId: 1 } })
  })
  it.each(['{broken', 'null', '[]', '42', '"text"', '{"a":null}', '{"a":[]}', '{"a":"bad"}'])('不正な保存値 %s から復帰する', (raw) => {
    localStorage.setItem(KEY, raw)
    expect(loadSubmissionLinks()).toEqual({})
    expect(saveSubmissionLink('a', { status: 'pending' })).not.toBeNull()
    expect(getSubmissionLink('a').status).toBe('pending')
  })
  it('認証情報などの余分な項目と複雑な値を保存しない', () => {
    saveSubmissionLink('a', { status: 'pending', token: 'secret', csrfToken: 'secret', cookie: 'secret', requestId: { secret: true } })
    const stored = JSON.parse(localStorage.getItem(KEY)).a
    expect(Object.keys(stored).sort()).toEqual(Object.keys(emptyLink).sort())
    expect(stored.requestId).toBeNull()
    expect(localStorage.getItem(KEY)).not.toContain('secret')
  })
  it('特殊なキーも安全に保存・削除する', () => {
    expect(saveSubmissionLink('__proto__', { submissionId: 1 })).not.toBeNull()
    expect(getSubmissionLink('__proto__').submissionId).toBe(1)
    expect(removeSubmissionLink('__proto__')).toEqual({})
  })
  it('書き込み失敗を null で知らせ、既存データを成功扱いしない', () => {
    saveSubmissionLink('a', { submissionId: 1 })
    localStorage.setItem.mockImplementation(() => { throw new Error('QuotaExceededError') })
    expect(saveSubmissionLink('a', { submissionId: 2 })).toBeNull()
    expect(removeSubmissionLink('a')).toBeNull()
    expect(getSubmissionLink('a').submissionId).toBe(1)
  })
  it('読み取り失敗では空・null を返し、保存で既存データを消さない', () => {
    localStorage.getItem.mockImplementation(() => { throw new Error('SecurityError') })
    expect(loadSubmissionLinks()).toEqual({})
    expect(getSubmissionLink('a')).toBeNull()
    expect(saveSubmissionLink('a', {})).toBeNull()
    expect(removeSubmissionLink('a')).toBeNull()
    expect(localStorage.setItem).not.toHaveBeenCalled()
  })
  it('localStorage が利用できなくても例外を投げない', () => {
    vi.stubGlobal('localStorage', undefined)
    expect(loadSubmissionLinks()).toEqual({})
    expect(saveSubmissionLink('a', {})).toBeNull()
    expect(removeSubmissionLink('a')).toBeNull()
  })
  it('不正な入力を保存しない', () => {
    expect(saveSubmissionLink('', {})).toBeNull()
    expect(saveSubmissionLink('a', null)).toBeNull()
    expect(saveSubmissionLink('a', [])).toBeNull()
    expect(removeSubmissionLink(null)).toBeNull()
    expect(localStorage.setItem).not.toHaveBeenCalled()
  })
})

describe('restoreSubmissionLinks（Issue #77 第1段階-5）', () => {
  it('バックアップの対応付けをストアへ書き戻し、既存を保持する', () => {
    saveSubmissionLink('facility-a', { status: 'pending', submissionId: 1 })
    const count = restoreSubmissionLinks({
      'facility-b': { status: 'returned', submissionId: 13 },
      'facility-a': { status: 'approved', submissionId: 1 },
    })
    expect(count).toBe(2)
    expect(getSubmissionLink('facility-a').status).toBe('approved')
    expect(getSubmissionLink('facility-b').submissionId).toBe(13)
  })

  it('null・空・不正の入力は 0 を返し、ストアを触らない', () => {
    saveSubmissionLink('facility-a', { status: 'pending' })
    expect(restoreSubmissionLinks(null)).toBe(0)
    expect(restoreSubmissionLinks({})).toBe(0)
    expect(restoreSubmissionLinks(['facility-a'])).toBe(0)
    expect(restoreSubmissionLinks(42)).toBe(0)
    expect(getSubmissionLink('facility-a').status).toBe('pending')
  })

  it('不正な項目（空キー・非オブジェクトの値）は除外される', () => {
    const count = restoreSubmissionLinks({
      'facility-a': { status: 'pending' },
      '': { status: 'pending' },
      'facility-b': null,
      'facility-c': 'bad',
    })
    expect(count).toBe(1)
    expect(getSubmissionLink('facility-a').status).toBe('pending')
    expect(getSubmissionLink('facility-b')).toBeNull()
    expect(getSubmissionLink('facility-c')).toBeNull()
  })

  it('認証情報などの余分な項目は書き戻されない', () => {
    restoreSubmissionLinks({
      'facility-a': { status: 'pending', token: 'secret', csrfToken: 'secret', cookie: 'secret', requestId: { secret: true } },
    })
    const stored = JSON.parse(localStorage.getItem(KEY))['facility-a']
    expect(Object.keys(stored).sort()).toEqual(Object.keys(emptyLink).sort())
    expect(localStorage.getItem(KEY)).not.toContain('secret')
  })

  it('書き込み失敗を null で知らせ、既存データを上書きしない', () => {
    saveSubmissionLink('facility-a', { status: 'pending' })
    localStorage.setItem.mockImplementation(() => { throw new Error('QuotaExceededError') })
    expect(restoreSubmissionLinks({ 'facility-b': { status: 'pending' } })).toBeNull()
    expect(getSubmissionLink('facility-a').status).toBe('pending')
    expect(getSubmissionLink('facility-b')).toBeNull()
  })
})
