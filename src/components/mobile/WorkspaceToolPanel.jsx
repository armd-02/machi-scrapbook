import React, { useId } from 'react'
import MemoIcon from './MemoIcon'

export default function WorkspaceToolPanel({ tools, activeTool, onToolClick, children }) {
  const panelId = useId()

  return (
    <div className="memo-tools scrap-paper mx-3 mt-2 shrink-0">
      <div className="memo-tool-tabs" role="group" aria-label="一覧の操作">
        {tools.filter((tool) => tool.available !== false).map(({ key, label, icon = key }) => (
          <button key={key} type="button" className="memo-tool"
            aria-expanded={activeTool === key} aria-controls={panelId}
            onClick={() => onToolClick(key)}>
            <MemoIcon name={icon} />
            <span>{label}</span>
          </button>
        ))}
      </div>
      <div id={panelId} className="memo-tool-panel" hidden={!children}>
        {children}
      </div>
    </div>
  )
}
