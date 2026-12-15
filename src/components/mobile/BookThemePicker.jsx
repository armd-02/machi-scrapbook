import React, { useEffect, useId, useRef, useState } from 'react'
import { BOOK_THEMES, bookTheme } from '../../utils/bookThemes'
import MemoIcon from './MemoIcon'

export function BookThemePicker({ value, onChange, disabled = false }) {
  const name = useId()
  return (
    <fieldset disabled={disabled} className="min-w-0">
      <legend className="mb-2 text-xs font-semibold text-slate-600">冊子のテーマ</legend>
      <div className="book-themes">
        {Object.entries(BOOK_THEMES).map(([id, label]) => (
          <label key={id} data-book-theme={id} className="book-swatch">
            <input className="sr-only" type="radio" name={name} value={id}
              checked={bookTheme(value) === id} onChange={() => onChange(id)} />
            <span aria-hidden="true" className="book-sample" />
            {label}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

export function NewBookDialog({ onCreate, onClose, atLimit, limit, error }) {
  const dialog = useRef(null)
  const [name, setName] = useState('')
  const [theme, setTheme] = useState('natural')
  const title = useId()
  useEffect(() => {
    const element = dialog.current
    if (element.showModal) element.showModal()
    else element.open = true
    element.querySelector('input:not(:disabled)')?.focus()
    return () => element.close?.()
  }, [])

  return (
    <dialog ref={dialog} aria-labelledby={title} data-book-theme={theme}
      onCancel={onClose} className="new-book-dialog scrapbook-bg">
      <form className="space-y-5" onSubmit={(event) => {
        event.preventDefault()
        if (!atLimit && name.trim()) onCreate(name.trim(), theme)
      }}>
        <div className="flex items-center justify-between">
          <h2 id={title} className="scrapbook-title text-lg font-bold">新しい冊子を作成</h2>
          <button type="button" aria-label="閉じる" onClick={onClose} className="grid size-10 place-items-center rounded-full bg-white/70">
            <MemoIcon name="close" />
          </button>
        </div>
        <label className="block text-sm font-medium text-slate-700">
          冊子名
          <input type="text" value={name} onChange={(event) => setName(event.target.value)}
            placeholder="例：休日のカフェ巡り" aria-label="新規冊子の名前" disabled={atLimit}
            className="mt-1.5 block w-full min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-base" />
        </label>
        <BookThemePicker value={theme} onChange={setTheme} disabled={atLimit} />
        {error && !atLimit && <p role="alert" className="text-sm text-red-700">{error}</p>}
        {atLimit && <p role="alert" className="text-sm text-red-700">冊子の上限（{limit}冊）に達しているため、新しい冊子を作成できません。</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="min-h-11 rounded-lg bg-white px-4 text-sm" onClick={onClose}>キャンセル</button>
          <button type="submit" disabled={atLimit || !name.trim()} className="min-h-11 rounded-lg bg-[var(--book-ink)] px-6 text-sm font-bold text-white disabled:opacity-40">作成</button>
        </div>
      </form>
    </dialog>
  )
}
