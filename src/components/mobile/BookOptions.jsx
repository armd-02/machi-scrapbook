import React from 'react'

const collator = new Intl.Collator('ja', { numeric: true })

// 表示だけを整理する。保存名や冊子ID、同期データの順序は変えない。
function bookSections(books) {
  const groups = new Map()
  const sections = []
  for (const book of books) {
    const index = book.name.search(/[\\/]/)
    const group = index > 0 ? book.name.slice(0, index).trim() : ''
    const label = book.name.slice(index + 1).trim()
    if (!group || !label) {
      sections.push({ name: book.name, book })
      continue
    }
    if (!groups.has(group)) {
      const section = { name: group, entries: [] }
      groups.set(group, section)
      sections.push(section)
    }
    groups.get(group).entries.push({ book, name: label })
  }
  const byName = (a, b) => collator.compare(a.name, b.name)
  for (const group of groups.values()) group.entries.sort(byName)
  return sections.sort(byName)
}

export default function BookOptions({ books, children }) {
  const renderBook = children ?? ((book, name) => (
    <option key={book.id} value={book.id}>{name}</option>
  ))
  return bookSections(books).map(section => {
    if (section.book) return renderBook(section.book, section.name)
    const options = section.entries.map(({ book, name }) => renderBook(book, name))
    const key = 'group:' + section.name
    if (!children) return <optgroup key={key} label={section.name}>{options}</optgroup>
    return (
      <div key={key} role="group" aria-label={section.name}>
        <div className="break-all bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">{section.name}</div>
        {options}
      </div>
    )
  })
}
