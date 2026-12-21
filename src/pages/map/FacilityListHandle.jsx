import React, { useRef } from 'react'
import MapDragHandle from '../../components/MapDragHandle'

const desktop = () => window.matchMedia('(min-width: 1024px)').matches

// ドラッグ中は位置だけを更新し、施設カードと地図の再レンダリングを避ける。
function movePanel(panel, start, dx, dy) {
  if (start.desktop) {
    panel.style.setProperty('--panel-x', `${start.x + dx}px`)
    panel.style.setProperty('--panel-y', `${start.y + dy}px`)
  } else {
    panel.style.setProperty('--sheet-height', `${start.height - dy}px`)
  }
}

function position(panel) {
  return { desktop: desktop(), x: panel.offsetLeft, y: panel.offsetTop, height: panel.offsetHeight }
}

export default function FacilityListHandle({
  count, collapsed, setCollapsed, title = '施設リスト', listId = 'pm-facilities',
}) {
  const drag = useRef(null)
  const panelRef = useRef(null)

  function begin(event) {
    if (event.button !== 0 || !event.isPrimary) return
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = {
      id: event.pointerId, x: event.clientX, y: event.clientY,
      start: position(panelRef.current.parentElement),
    }
  }

  function move(event) {
    const active = drag.current
    if (!active || active.id !== event.pointerId) return
    const dy = event.clientY - active.y
    if (!active.start.desktop && collapsed) {
      if (dy >= -4) return
      setCollapsed(false)
    }
    movePanel(panelRef.current.parentElement, active.start, event.clientX - active.x, dy)
  }

  function reset() {
    const panel = panelRef.current.parentElement
    for (const key of ['--panel-x', '--panel-y', '--sheet-height']) panel.style.removeProperty(key)
    setCollapsed(false)
  }

  function keyDown(event) {
    const delta = { ArrowUp: [0, -32], ArrowDown: [0, 32], ArrowLeft: [-32, 0], ArrowRight: [32, 0] }[event.key]
    if (!delta) return
    event.preventDefault()
    const panel = panelRef.current.parentElement
    if (!desktop() && collapsed && event.key === 'ArrowUp') return reset()
    movePanel(panel, position(panel), ...delta)
  }

  return (
    <div ref={panelRef} className="pm-toolbar">
      {/* (drag-handle-cmm-height) ハンドルはCMM風の薄い帯（可见部分=gripのみ）。
          タイトルとボタンは下の行（.pm-toolbar-row）に置く */}
      <MapDragHandle
        className="pm-grip" role="group" tabIndex={0}
        aria-label={`${title}の移動（ドラッグまたは矢印キー）`}
        title="ドラッグまたは矢印キーで移動"
        onPointerDown={begin} onPointerMove={move}
        onPointerUp={() => { drag.current = null }}
        onPointerCancel={() => { drag.current = null }}
        onLostPointerCapture={() => { drag.current = null }}
        onKeyDown={keyDown}
      />
      <div className="pm-toolbar-row">
        <span className="pm-toolbar-title">
          {title} <span className="text-xs font-normal">{count}</span>
        </span>
        <button type="button" onClick={reset} title="最初の位置と大きさに戻す" aria-label={`${title}の位置を戻す`}>
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M3 4v6h6M3 10a9 9 0 1 1 2 8" />
          </svg>
        </button>
        <button type="button" onClick={() => setCollapsed(!collapsed)} aria-expanded={!collapsed}
          aria-controls={listId} aria-label={`${title}を${collapsed ? '開く' : '折りたたむ'}`}>
          {/* (design-p1) 開閉記号はシェブロン1系統（▸/▾）。旧＋/−は廃止 */}
          <span aria-hidden="true" className="text-sm leading-none">{collapsed ? '▸' : '▾'}</span>
        </button>
      </div>
    </div>
  )
}
