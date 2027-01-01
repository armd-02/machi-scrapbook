import React from 'react'
import { useUnsyncedFlag } from '../../hooks/useUnsyncedFlag'
import { BookPickerButton, BookPickerList } from './BookPicker'
import MemoIcon from './MemoIcon'

export default function BookToolbar({
  picker, books, value, book, placeholder, label, theme, includeAll,
  onSelect, onEdit, onCreate, onSync, syncing, children,
}) {
  return (
    <>
      <BookPickerButton picker={picker} value={value} book={book}
        placeholder={placeholder} label={label} theme={theme} />
      {children}
      {onSync && <SyncButton books={books} syncing={syncing} onSync={onSync} />}
      {picker.open && (
        <BookPickerList picker={picker} books={books} value={value} includeAll={includeAll} floating
          onSelect={onSelect} onEdit={onEdit}
          onCreate={() => {
            picker.close()
            onCreate()
          }} />
      )}
    </>
  )
}

function SyncButton({ books, syncing, onSync }) {
  const unsynced = useUnsyncedFlag()
  const showUnsynced = unsynced && books.some((entry) => entry?.public === true)
  const syncLabel = showUnsynced ? '未同期の変更があります。同期' : '同期'

  return (
    <button type="button" className="memo-tool relative w-12 shrink-0 flex-col rounded-lg border border-slate-200 bg-white disabled:opacity-40"
      onClick={onSync}
      disabled={syncing}
      aria-label={syncLabel}
      aria-busy={syncing}
      title={syncLabel}>
      {syncing ? (
        <span className="w-4 h-4 border-2 border-primary-600 border-t-transparent rounded-full animate-spin" aria-hidden="true" />
      ) : (
        <MemoIcon name="sync" />
      )}
      <span className="memo-tool-label">同期</span>
      {/* (design-fix-unsynced-dot) 未同期の変更があることを表す小さな丸（ドット）。
          意味はボタン自身の aria-label / title（「未同期の変更があります」）で
          伝えるため、ドット自体は aria-hidden。絶対配置なので
          ボタンサイズ・配置は変わらない */}
      {showUnsynced && (
        <span aria-hidden="true" className="memo-unsynced-dot absolute right-1 top-1 size-2 rounded-full bg-primary-600" />
      )}
    </button>
  )
}
