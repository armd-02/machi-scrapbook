import React from 'react'

/**
 * (U4) 「公開地図への反映」前の確認パネル。
 *
 * 同期対象の公開冊子（名＋件数）を列挙し、送信内容と削除の予告を表示する。
 * 「反映する」で onConfirm（認証→同期を実行する側）、
 * 「キャンセル」で onCancel（何もしない）。
 * 結果パネル（CmmSyncResultPanel）と同時に表示しないこと（表示前に閉じる）。
 *
 * （registration-sync-flow-review）スクラップブック管理画面（MemochoSection）と
 * 検索結果タブの登録冊子セレクト行（MobileListTab）の両方から使う。
 * 同期は選択中の1冊ではなく「公開設定済みの全冊子」が対象。
 *
 * props:
 * - targetBooks: 同期対象の公開冊子 `[{ book, count }]`（count = アクティブメモ件数）
 * - onConfirm / onCancel: 「反映する」「キャンセル」のクリック
 */
export default function SyncConfirmDialog({ targetBooks, onConfirm, onCancel }) {
  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center px-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="sync-confirm-title"
        className="w-full max-w-md scrap-paper shadow-lg"
      >
        <div className="px-4 py-4">
          <h2 id="sync-confirm-title" className="text-sm font-semibold text-slate-800">
            公開地図への反映を確認
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            {targetBooks.length > 1
              ? '公開設定済みの冊子すべてが対象です。'
              : '以下の公開冊子が対象です。'}
          </p>
          <ul className="mt-2 space-y-1.5">
            {targetBooks.map(({ book, count }) => (
              <li key={book.id} className="flex items-center justify-between gap-2 text-sm">
                <span className="text-slate-700">{book.name}</span>
                <span className="shrink-0 text-slate-500">{count}件</span>
              </li>
            ))}
          </ul>
          <div className="mt-3 space-y-1.5 border-t border-slate-100 pt-3">
            <p className="text-[11px] leading-relaxed text-slate-500">
              各メモの施設名・メモ・評価・OSMタグが公開マップに送られます。
            </p>
            <p className="text-[11px] leading-relaxed text-slate-500">
              ローカルで削除したメモや、非公開に変更した冊子のメモは、公開マップから削除されます。
            </p>
          </div>
          <div className="mt-4 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onCancel}
              className="min-h-[44px] px-3 text-sm font-medium text-slate-600 bg-white border border-slate-200 rounded-lg"
            >
              キャンセル
            </button>
            <button
              type="button"
              onClick={onConfirm}
              className="min-h-[44px] px-3 text-sm font-medium text-white bg-primary-600 hover:bg-primary-700 rounded-lg"
            >
              反映する
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}