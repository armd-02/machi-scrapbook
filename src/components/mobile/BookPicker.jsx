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
      {/* (design-fix-book-button) ボタン本体は中立色。冊子のテーマ色は
          小さな丸スウォッチだけで示す（data-book-theme から CSS 変数が解決される） */}
      {book && (
        <span aria-hidden="true" data-book-theme={theme ?? book.theme} className="book-picker-swatch" />
      )}
      <span className="flex-1 truncate text-left">{name}</span>
      {/* (design-p1) 公開中の冊子 selects ボタンには 🌐 ではなく「公開」の文字バッジを添える */}
      {book?.public && (
        <span className="shrink-0 rounded-full bg-primary-600 px-1.5 py-px text-[10px] font-bold leading-4 text-white">公開</span>
      )}
      <span aria-hidden="true">{picker.open ? '▴' : '▾'}</span>
    </button>
  )
}

export function BookPickerList({ picker, books, value, onSelect, onEdit, onCreate, floating = false, includeAll = false }) {
  const renderBook = (book, name) => {
    const active = book.id === value
    return (
      <div key={book.id} className={`flex border-b border-slate-200/70 last:border-b-0 ${active ? 'bg-primary-100' : ''}`}>
        <button type="button" value={book.id} aria-pressed={active}
          className="flex w-full min-h-11 items-center gap-2 px-3 text-left text-sm hover:bg-slate-50 aria-pressed:bg-primary-100"
          onClick={() => {
            onSelect(book.id)
            picker.close()
          }}>
          <span aria-hidden="true" className="w-4">{active && '✓'}</span>
          <span className="flex-1 break-all">{name}</span>
          {book.public && <span><span aria-hidden="true">🌐</span><span className="sr-only">（公開）</span></span>}
        </button>
        {/* (design-p4) 編集ボタンは行末（右端）へ。操作列の並びを画面間で固定し、
            選択（行本体のタップ）を邪魔しない。『すべての冊子』行は幅合わせのスペーサー */}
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
      </div>
    )
  }

  return (
    <div className={`memo-book-options rounded-lg border border-slate-200 bg-white ${floating ? "memo-book-options-floating absolute inset-x-0 top-full mt-1 shadow-lg" : "basis-full"}`}
      onKeyDown={(event) => { if (event.key === 'Escape') picker.close() }}>
      {onCreate && (
        <button type="button" onClick={onCreate}
          className="flex min-h-11 w-full items-center gap-2 rounded-t-lg border-b border-slate-200 px-3 text-sm font-medium text-primary-700 hover:bg-primary-100">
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
