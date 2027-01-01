import React from 'react'

/** 一覧とスクラップブックで共通の一括選択操作。 */
export default function SelectionControls({ count, canSelectAll, onSelectAll, onClear, selectAllLabel = '全て選択' }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-2 text-sm text-slate-700">
      <span className="font-semibold tabular-nums" aria-live="polite">{count}件選択中</span>
      <div className="flex gap-1">
        <button type="button" onClick={onSelectAll} disabled={!canSelectAll}
          className="min-h-11 whitespace-nowrap px-2 text-primary-700 disabled:opacity-40">{selectAllLabel}</button>
        <button type="button" onClick={onClear} disabled={count === 0}
          className="min-h-11 whitespace-nowrap px-2 text-primary-700 disabled:opacity-40">全て解除</button>
      </div>
    </div>
  )
}
