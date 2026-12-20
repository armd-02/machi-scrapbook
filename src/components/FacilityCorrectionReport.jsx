import React, { useState } from 'react'
import {
  FACILITY_CORRECTION_KINDS,
  FACILITY_CORRECTION_DETAIL_MAX,
  submitFacilityCorrectionIntake,
} from '../utils/guildApi'

/**
 * 施設情報の「間違いを報告」（ギルド匿名受付・未ログインでも送信可）。
 *
 * 施設情報の共通ブロック（FacilityInfoRows）の最後に置き、
 * アプリ側の施設カード（MobileFacilityCard）と公開マップの施設行
 * （PublicMapRow）の両方から使えるようにする。
 *
 * 流れ:
 * - 「情報の間違いを報告」ボタン → タップでフォーム開閉
 * - フォーム: 間違っている内容の種類（名前／住所／営業時間／電話／
 *   閉店・移転／その他）の選択＋正しい情報の自由記述
 * - 送信は匿名受付（submitFacilityCorrectionIntake）。施設名・座標に加え、
 *   報告対象（OSMの型とID）と報告内容を source_info に含めて送る。
 *   external_id は報告ごとに一意（correction-{type}-{id}-<uuid>）
 * - 成功時: 「修正依頼を受け付けました。」（role="status"）
 * - 失敗時: インラインエラー（role="alert"）
 * - 種類か記述が未入力で「報告を送る」を押しても無反応にせず、
 *   不足している項目の理由を role="alert" で表示する（ボタンは無効化しない）
 *
 * カードや行のタップ（詳細を開く等）に伝播しないよう、
 * コンテナ全体で stopPropagation する。
 */
export function FacilityCorrectionReport({ result }) {
  const [open, setOpen] = useState(false)
  const [kind, setKind] = useState('')
  const [detail, setDetail] = useState('')
  // idle: 初期 / sending: 送信中 / success: 受付済み / error: 失敗
  const [phase, setPhase] = useState('idle')
  // 未入力の理由（kind未選択 / detail未入力）。押して無反応になるのを防ぐ
  const [validationError, setValidationError] = useState(null)

  async function handleSubmit(e) {
    e.preventDefault()
    if (phase === 'sending') return
    if (kind === '') {
      setValidationError('kind')
      return
    }
    if (detail.trim() === '') {
      setValidationError('detail')
      return
    }
    setValidationError(null)
    setPhase('sending')
    const res = await submitFacilityCorrectionIntake(result, { kind, detail: detail.trim() })
    setPhase(res != null ? 'success' : 'error')
  }

  if (phase === 'success') {
    return (
      <div onClick={(e) => e.stopPropagation()}>
        <p role="status" className="text-xs text-emerald-700">
          ✓ 修正依頼を受け付けました。
        </p>
      </div>
    )
  }

  return (
    <div className="pt-1" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex min-h-11 items-center gap-1 self-start rounded-full border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
      >
        <span aria-hidden="true">{open ? '▾' : '▸'}</span>
        情報の間違いを報告
      </button>
      {open && (
        <form onSubmit={handleSubmit} className="mt-2 space-y-2">
          <fieldset>
            <legend className="text-xs text-slate-500">間違っている内容の種類</legend>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {FACILITY_CORRECTION_KINDS.map((k) => (
                <label
                  key={k.value}
                  className={`inline-flex min-h-11 cursor-pointer items-center gap-1 rounded-full border px-3 text-xs font-medium transition-colors ${
                    kind === k.value
                      ? 'border-primary-600 bg-primary-600 text-white'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <input
                    type="radio"
                    name="correction-kind"
                    value={k.value}
                    checked={kind === k.value}
                    onChange={() => {
                      setKind(k.value)
                      if (validationError === 'kind') setValidationError(null)
                    }}
                    className="sr-only"
                  />
                  {k.label}
                </label>
              ))}
            </div>
            {validationError === 'kind' && (
              <p role="alert" className="mt-1 text-xs text-red-600">
                ⚠️ 間違っている内容の種類を選んでください。
              </p>
            )}
          </fieldset>
          <div>
            <label htmlFor="correction-detail" className="text-xs text-slate-500">
              正しい情報（自由記述）
            </label>
            <textarea
              id="correction-detail"
              value={detail}
              onChange={(e) => {
                setDetail(e.target.value)
                if (validationError === 'detail') setValidationError(null)
              }}
              maxLength={FACILITY_CORRECTION_DETAIL_MAX}
              rows={3}
              placeholder="例: 営業時間は火〜日の 10:00〜18:00 のはずです"
              className="mt-1 w-full rounded-md border border-slate-200 px-2 py-1.5 text-xs text-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
            />
          </div>
          {validationError === 'detail' && (
            <p role="alert" className="text-xs text-red-600">
              ⚠️ 正しい情報（自由記述）を入力してください。
            </p>
          )}
          {phase === 'error' && (
            <p role="alert" className="text-xs text-red-600">
              ⚠️ 報告を送れませんでした。少し時間を置いてから再試行してください。
            </p>
          )}
          <button
            type="submit"
            disabled={phase === 'sending'}
            className="inline-flex min-h-11 items-center rounded-full bg-primary-600 px-4 text-xs font-medium text-white transition-colors hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
          >
            {phase === 'sending' ? '送信中…' : '報告を送る'}
          </button>
        </form>
      )}
    </div>
  )
}