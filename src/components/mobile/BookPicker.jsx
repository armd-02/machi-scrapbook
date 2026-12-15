import React, { useRef, useState } from 'react'
import BookOptions from './BookOptions'
import MemoIcon from './MemoIcon'

export function useBookPicker() {
  const buttonRef = useRef(null)
  const [open, setOpen] = useState(false)
  const close = () => {
    setOpen(false)
    buttonRef.current?.focus()
  }
  return { buttonRef, open, setOpen, close }
}

export function BookPickerButton({ picker, value, book, placeholder, label, theme }) {
  const name = book?.name ?? placeholder
  return (
    <button type="button" ref={picker.buttonRef} value={value} data-book-theme={theme}
      aria-label={`${label}：${name}`}
      aria-expanded={picker.open}
      onClick={() => picker.setOpen(!picker.open)}
      onKeyDown={(event) => { if (event.key === 'Escape') picker.close() }}
      className="book-picker flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg border px-3 text-sm font-medium">
      <span className="flex-1 truncate text-left">{name}</span>
      {book?.public && <span aria-label="公開">🌐</span>}
      <span aria-hidden="true">{picker.open ? '▴' : '▾'}</span>
    </button>
  )
}

export function BookPickerList({ picker, books, value, onSelect, onEdit, onCreate, floating = false, includeAll = false }) {
  const renderBook = (book, name) => {
    const active = book.id === value
    return (
      <div key={book.id} className={`flex border-b border-slate-200/70 last:border-b-0 ${active ? 'bg-amber-50' : ''}`}>
        {onEdit && (book.id === 'all' ? <span className="w-11 shrink-0" /> : (
          <button type="button" className="memo-tool min-h-11 w-11 shrink-0 self-stretch hover:bg-slate-100"
            aria-label={`「${book.name}」を編集`}
            onClick={() => {
              onEdit(book.id)
              picker.close()
            }}>
            <MemoIcon name="pencil" />
          </button>
        ))}
        <button type="button" value={book.id} aria-pressed={active}
          className="flex w-full min-h-11 items-center gap-2 px-3 text-left text-sm hover:bg-slate-50 aria-pressed:bg-amber-50"
          onClick={() => {
            onSelect(book.id)
            picker.close()
          }}>
          <span aria-hidden="true" className="w-4">{active && '✓'}</span>
          <span className="flex-1 break-all">{name}</span>
          {book.public && <span><span aria-hidden="true">🌐</span><span className="sr-only">（公開）</span></span>}
        </button>
      </div>
    )
  }

  return (
    <div className={`memo-book-options rounded-lg border border-slate-200 bg-white ${floating ? "absolute inset-x-0 top-full mt-1 shadow-lg" : "basis-full"}`}
      onKeyDown={(event) => { if (event.key === 'Escape') picker.close() }}>
      {onCreate && (
        <button type="button" onClick={onCreate}
          className="flex min-h-11 w-full items-center gap-2 rounded-t-lg border-b border-slate-200 px-3 text-sm font-medium text-primary-700 hover:bg-amber-50">
          <MemoIcon name="bookAdd" />
          新しい冊子を作成
        </button>
      )}
      <div role="group" aria-label="冊子一覧" className="max-h-[35dvh] overflow-y-auto">
        {includeAll && renderBook({ id: 'all' }, 'すべての冊子')}
        <BookOptions books={books}>{renderBook}</BookOptions>
      </div>
    </div>
  )
}
