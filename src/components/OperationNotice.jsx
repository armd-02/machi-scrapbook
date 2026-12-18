import { useEffect, useState } from 'react'

const SUCCESS_DURATION_MS = 3000
const tones = {
  success: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  error: 'border-red-200 bg-red-50 text-red-800',
  info: 'border-slate-200 bg-slate-50 text-slate-700',
}

/**
 * 操作通知の状態フック。
 *
 * メッセージ表示は2種類に統一されている（2026-12-19 ユーザー決定）:
 *  1. 一時通知（トースト）: 成功・情報。transient: true なら約3秒で自動的に消える
 *  2. その場のエラー表示: 失敗・検証エラー。直らない限り残り、操作場所の近くに出す
 */
export function useOperationNotice() {
  const [notice, setNotice] = useState(null)
  useEffect(() => {
    const transient = notice?.transient && (notice.kind === 'success' || notice.kind === 'info')
    if (!transient) return
    const timer = setTimeout(() => setNotice(null), SUCCESS_DURATION_MS)
    return () => clearTimeout(timer)
  }, [notice])
  return [notice, setNotice]
}

export async function copyPublicUrlNotice(url) {
  try {
    await navigator.clipboard.writeText(url)
    return { kind: 'success', transient: true, message: '公開マップのURLをコピーしました' }
  } catch {
    return { kind: 'error', message: '公開マップのURLをコピーできませんでした' }
  }
}

export default function OperationNotice({
  kind = 'info', children, onDismiss, dismissLabel = 'メッセージを閉じる',
  className = '', inline = false,
}) {
  const color = inline
    ? (kind === 'error' ? 'text-red-800' : 'text-emerald-800')
    : `rounded-lg border px-3 py-2 ${tones[kind]}`
  return (
    <div className={`flex items-start gap-2 break-words text-sm ${color} ${className}`}>
      <div className="min-w-0 flex-1" role={kind === 'error' ? 'alert' : 'status'}>{children}</div>
      {onDismiss && (
        <button type="button" aria-label={dismissLabel} onClick={onDismiss}
          className="-my-1 grid size-9 shrink-0 place-items-center rounded-md hover:bg-black/5">
          <span aria-hidden="true">✕</span>
        </button>
      )}
    </div>
  )
}
