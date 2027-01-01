import React, { forwardRef } from 'react'
import MemoIcon from './MemoIcon'

const WorkspaceToolButton = forwardRef(function WorkspaceToolButton({ icon, label, accessibleLabel = label, expanded, controls, applied = false, onClick }, ref) {
  return (
    <button type="button" ref={ref}
      className="memo-tool relative w-12 shrink-0 flex-col rounded-lg border border-slate-200 bg-white"
      aria-label={accessibleLabel} title={accessibleLabel} aria-expanded={expanded}
      aria-controls={controls} aria-description={applied ? '絞り込み条件を適用中' : undefined} onClick={onClick}>
      <MemoIcon name={icon} />
      <span className="memo-tool-label">{label}</span>
      {applied && <span aria-hidden="true" className="absolute right-1 top-1 size-2 rounded-full bg-primary-600" />}
    </button>
  )
})

export default WorkspaceToolButton
