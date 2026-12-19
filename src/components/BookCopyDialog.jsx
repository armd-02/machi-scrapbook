import React, { useState } from 'react'
import { facilityTypeLabel } from '../utils/facilityLabels'

/**
 * (Issue #76 第2段階) 「このスクラップブックを複製する」確認ダイアログ。
 *
 * 公開データの一冊子（全施設）を新しい非公開のブックへ複製するための確認画面。
 *
 * - 新しいブック名の入力欄（初期値: 「元の冊子名のコピー」）
 * - 取り込む施設数
 * - そのうち、すでに自分のスクラップブックに登録済みの施設数（冊子を問わず）
 * - 取り込む施設の一覧（名前・メモ・評価・タグ/種別）
 * - 新しいブックは非公開。元の冊子・既存登録は変更しない、という案内
 * - 「複製する」/「キャンセル」
 *
 * 親コンポーネント側で {open && <BookCopyDialog ... />} のように条件描画すると、
 * 開くたびに useState(defaultBookName) が再初期化されて名前欄がリセットされる。
 */
export default function BookCopyDialog({
  defaultBookName,
  totalToImport,
  alreadyRegistered,
  facilities,
  onCopy,
  onCancel,
}) {
  const [name, setName] = useState(defaultBookName || '')
  const trimmed = name.trim()

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center px-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="book-copy-title"
        className="w-full max-w-md bg-white border border-slate-200 rounded-xl shadow-lg"
      >
        <div className="px-4 py-4">
          <h2 id="book-copy-title" className="text-sm font-semibold text-slate-800">
            このスクラップブックを複製する
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            以下の施設を新しい（非公開）ブックにコピーします。
          </p>

          <div className="mt-3 space-y-1.5 text-xs">
            <p className="text-slate-600">
              取り込む施設: <span className="font-semibold text-slate-800">{totalToImport}件</span>
            </p>
            {alreadyRegistered > 0 && (
              <p className="text-slate-500">
                そのうち、自分のスクラップブックにすでに登録済みの施設が{' '}
                <span className="font-semibold text-slate-800">{alreadyRegistered}件</span> です（他の冊子でも登録済みですが、新しいブックにも追加されます）。
              </p>
            )}
          </div>

          <label className="mt-3 block text-xs font-medium text-slate-600" htmlFor="book-copy-name">
            新しいブックの名前
          </label>
          <input
            id="book-copy-name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="名前を入力（「元の冊子名のコピー」）"
            className="mt-1 w-full min-h-[40px] px-2 py-1 text-sm text-slate-800 bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-primary-500"
          />

          <div className="mt-3 border-t border-slate-100 pt-3">
            <p className="text-xs font-medium text-slate-600">
              取り込む施設（{totalToImport}件）
            </p>
            <ul className="mt-2 max-h-64 overflow-y-auto space-y-2 border border-slate-100 rounded-lg p-2">
              {facilities.map((f) => (
                <li key={`${f.type}/${f.id}`} className="text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium text-slate-800">{f.name}</span>
                    {f.rating > 0 && <span className="shrink-0 text-[10px] text-amber-400" aria-label={`評価 ${f.rating}点`}>{'★'.repeat(f.rating)}</span>}
                  </div>
                  <p className="mt-0.5 flex items-center gap-1.5">
                    <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500">
                      {facilityTypeLabel(f)}
                    </span>
                    {f.memo && <span className="truncate text-slate-500">{f.memo}</span>}
                  </p>
                </li>
              ))}
            </ul>
          </div>

          <div className="mt-3 space-y-1.5 border-t border-slate-100 pt-3">
            <p className="text-[11px] leading-relaxed text-slate-500">
              新しいブックは非公開で、元のブックや既存のスクラップブック登録は変更されません。
            </p>
            <p className="text-[11px] leading-relaxed text-slate-500">
              複製されたメモは cmmId を持たず、後から「公開地図へ反映」すると再登録されます。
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
              onClick={() => onCopy(trimmed)}
              disabled={!trimmed}
              className="min-h-[44px] px-3 text-sm font-medium text-white bg-primary-600 hover:bg-primary-700 rounded-lg disabled:cursor-not-allowed disabled:opacity-40"
            >
              複製する
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
