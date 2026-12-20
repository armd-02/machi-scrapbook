// @vitest-environment jsdom
/**
 * （情報の間違い報告: ギルド匿名受付）FacilityCorrectionReport のテスト。
 *
 * - 「情報の間違いを報告」ボタンでフォームの開閉
 * - 種類の選択（6種）と自由記述。未入力のまま「報告を送る」を押しても
 *   無反応でなく、不足項目の理由が role="alert" で出る
 * - 送信は submitFacilityCorrectionIntake（モック）へ種類＋trimmed detail で渡る
 * - 成功時「修正依頼を受け付けました。」（role="status"）
 * - 失敗時インラインエラー（role="alert"）で再送信できる
 * - カード/行のタップに伝播しない（stopPropagation）
 */
import React from 'react'
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, fireEvent, cleanup, screen, waitFor } from '@testing-library/react'

const submitMock = vi.fn()
vi.mock('../../utils/guildApi', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, submitFacilityCorrectionIntake: (...args) => submitMock(...args) }
})

const { FacilityCorrectionReport } = await import('../FacilityCorrectionReport')
const { FacilityInfoRows } = await import('../FacilityInfoRows')

const facility = { type: 'node', id: 123456, lat: 34.8, lon: 135.5, tags: { name: 'テスト喫茶店', amenity: 'cafe' } }

afterEach(cleanup)
beforeEach(() => {
  submitMock.mockReset()
})

describe('FacilityCorrectionReport: フォームの開閉', () => {
  it('「情報の間違いを報告」ボタンが出て、タップでフォームが開く', () => {
    render(<FacilityCorrectionReport result={facility} />)
    const button = screen.getByRole('button', { name: '情報の間違いを報告' })
    expect(button.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(button)
    expect(button.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText('間違っている内容の種類')).toBeTruthy()
    expect(screen.getByLabelText('正しい情報（自由記述）')).toBeTruthy()
  })

  it('種類は6種（名前／住所／営業時間／電話／閉店・移転／その他）が並ぶ', () => {
    render(<FacilityCorrectionReport result={facility} />)
    fireEvent.click(screen.getByRole('button', { name: '情報の間違いを報告' }))
    for (const label of ['名前', '住所', '営業時間', '電話', '閉店・移転', 'その他']) {
      expect(screen.getByLabelText(label)).toBeTruthy()
    }
  })

  it('種類か記述が未入力のまま「報告を送る」を押すと、不足の理由が role="alert" で出る', async () => {
    submitMock.mockResolvedValue({ submission_id: 1 })
    render(<FacilityCorrectionReport result={facility} />)
    fireEvent.click(screen.getByRole('button', { name: '情報の間違いを報告' }))
    const submit = screen.getByRole('button', { name: '報告を送る' })
    // ボタンは無効化せず、いつでも反応する
    expect(submit.disabled).toBe(false)
    // 種類未選択 → 理由が出る（送信はされない）
    fireEvent.click(submit)
    expect(screen.getByRole('alert').textContent).toContain('種類を選んでください')
    expect(submitMock).not.toHaveBeenCalled()
    // 種類を選ぶと注意文は消える（記述がまだ空なので次は記述の理由）
    fireEvent.click(screen.getByLabelText('営業時間'))
    expect(screen.queryByRole('alert')).toBeNull()
    fireEvent.click(submit)
    expect(screen.getByRole('alert').textContent).toContain('正しい情報（自由記述）を入力してください')
    expect(submitMock).not.toHaveBeenCalled()
    // 記述を入力すると注意文は消えて送信できる
    fireEvent.change(screen.getByLabelText('正しい情報（自由記述）'), { target: { value: '火〜日 10:00〜18:00' } })
    expect(screen.queryByRole('alert')).toBeNull()
    fireEvent.click(submit)
    expect(submitMock).toHaveBeenCalledTimes(1)
    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('修正依頼を受け付けました')
    })
  })
})

describe('FacilityCorrectionReport: 送信', () => {
  async function openAndFill(detail = '営業時間は火〜日の 10:00〜18:00 のはずです') {
    render(<FacilityCorrectionReport result={facility} />)
    fireEvent.click(screen.getByRole('button', { name: '情報の間違いを報告' }))
    fireEvent.click(screen.getByLabelText('営業時間'))
    fireEvent.change(screen.getByLabelText('正しい情報（自由記述）'), { target: { value: detail } })
    fireEvent.click(screen.getByRole('button', { name: '報告を送る' }))
  }

  it('施設と（種類・trimmed した記述）で submitFacilityCorrectionIntake を呼ぶ', async () => {
    submitMock.mockResolvedValue({ submission_id: 1 })
    await openAndFill('  火〜日 10:00〜18:00  ')
    expect(submitMock).toHaveBeenCalledTimes(1)
    expect(submitMock).toHaveBeenCalledWith(facility, { kind: 'opening_hours', detail: '火〜日 10:00〜18:00' })
  })

  it('成功時は「修正依頼を受け付けました。」を出す（role="status"）', async () => {
    submitMock.mockResolvedValue({ submission_id: 1 })
    await openAndFill()
    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('修正依頼を受け付けました')
    })
    // フォームは閉じ、受付済みの表示に置きわる
    expect(screen.queryByRole('button', { name: '情報の間違いを報告' })).toBeNull()
  })

  it('失敗時はインラインエラー（role="alert"）を出し、フォームは残って再送信できる', async () => {
    submitMock.mockResolvedValue(null)
    await openAndFill()
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('報告を送れませんでした')
    })
    // フォームは残っている（種類・記述は保持）
    expect(screen.getByLabelText('正しい情報（自由記述）').value).toBe('営業時間は火〜日の 10:00〜18:00 のはずです')
    // もう一度送信できる
    submitMock.mockResolvedValue({ submission_id: 2 })
    fireEvent.click(screen.getByRole('button', { name: '報告を送る' }))
    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('修正依頼を受け付けました')
    })
    expect(submitMock).toHaveBeenCalledTimes(2)
  })

  it('送信中はボタンが「送信中…」になり無効になる', async () => {
    let resolveSend
    submitMock.mockReturnValue(new Promise((resolve) => { resolveSend = resolve }))
    await openAndFill()
    const sending = await screen.findByRole('button', { name: '送信中…' })
    expect(sending.disabled).toBe(true)
    resolveSend({ submission_id: 1 })
    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('修正依頼を受け付けました')
    })
  })
})

describe('FacilityInfoRows との統合（施設カード・公開マップ行の共通部品）', () => {
  it('施設情報の共通ブロックの最後に「情報の間違いを報告」が出る', () => {
    render(<FacilityInfoRows result={facility} />)
    const button = screen.getByRole('button', { name: '情報の間違いを報告' })
    // 施設情報の行と同じブロック内にある（共通部品一份で両方から使える）
    expect(button.closest('.space-y-1')).toBeTruthy()
    expect(screen.getByText('種別')).toBeTruthy()
  })

  it('施設情報を渡さなくても（tags が無い施設でも）ボタンは出て開ける', () => {
    render(<FacilityInfoRows result={{ type: 'node', id: 1, lat: 35, lon: 135 }} />)
    fireEvent.click(screen.getByRole('button', { name: '情報の間違いを報告' }))
    expect(screen.getByLabelText('正しい情報（自由記述）')).toBeTruthy()
  })
})

describe('FacilityCorrectionReport: イベント伝播', () => {
  it('カードや行のタップ（詳細を開く等）に伝播しない', () => {
    const onOuterClick = vi.fn()
    render(
      <div onClick={onOuterClick}>
        <FacilityCorrectionReport result={facility} />
      </div>,
    )
    fireEvent.click(screen.getByRole('button', { name: '情報の間違いを報告' }))
    expect(onOuterClick).not.toHaveBeenCalled()
    fireEvent.click(screen.getByLabelText('名前'))
    expect(onOuterClick).not.toHaveBeenCalled()
  })
})