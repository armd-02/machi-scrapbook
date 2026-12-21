import React, { useId } from 'react'
import MemoIcon from './MemoIcon'

export default function WorkspaceToolPanel({ tools, activeTool, onToolClick, children }) {
  const panelId = useId()

  return (
    <div className="memo-tools scrap-paper mx-3 mt-2 shrink-0">
      <div className="memo-tool-tabs relative" role="group" aria-label="一覧の操作">
        {tools.filter((tool) => tool.available !== false).map(({ key, label, icon = key, applied }) => (
          <button key={key} type="button" className="memo-tool"
            aria-expanded={activeTool === key} aria-controls={panelId}
            aria-label={label}
            aria-description={applied ? '絞り込み条件を適用中' : undefined}
            onClick={() => onToolClick(key)}>
            <MemoIcon name={icon} />
            <span className="relative">
              {label}
              {applied && <span aria-hidden="true" className="absolute -right-2 top-0 size-1.5 rounded-full bg-primary-600" />}
            </span>
          </button>
        ))}
      </div>
      <div id={panelId} className="memo-tool-panel" hidden={!children}>
        {children}
      </div>
    </div>
  )
}
