import React from 'react'

export default function WorkspaceHeading({ title, children }) {
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 px-3 pt-3">
      <h2 className="text-sm font-bold text-slate-800">{title}</h2>
      <div className="text-xs text-slate-500">{children}</div>
    </div>
  )
}
