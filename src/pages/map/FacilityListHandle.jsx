import React, { useRef } from 'react'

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

export default function FacilityListHandle({ count, collapsed, setCollapsed }) {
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
      <div
        className="pm-grip" role="group" tabIndex={0}
        aria-label="施設リストの移動（ドラッグまたは矢印キー）"
        title="ドラッグまたは矢印キーで移動"
        onPointerDown={begin} onPointerMove={move}
        onPointerUp={() => { drag.current = null }}
        onPointerCancel={() => { drag.current = null }}
        onLostPointerCapture={() => { drag.current = null }}
        onKeyDown={keyDown}
      >
        <svg aria-hidden="true" width="16" height="20" viewBox="0 0 16 20" fill="currentColor">
          <path stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeDasharray="0 6" d="M5 4v13M11 4v13" />
        </svg>
        施設リスト <span className="text-xs font-normal">{count}</span>
      </div>
      <button type="button" onClick={reset} title="最初の位置と大きさに戻す" aria-label="施設リストの位置を戻す">
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M3 4v6h6M3 10a9 9 0 1 1 2 8" />
        </svg>
      </button>
      <button type="button" onClick={() => setCollapsed(!collapsed)} aria-expanded={!collapsed}
        aria-controls="pm-facilities" aria-label={collapsed ? '施設リストを開く' : '施設リストを折りたたむ'}>
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d={collapsed ? 'M5 12h14M12 5v14' : 'M5 12h14'} />
        </svg>
      </button>
    </div>
  )
}
