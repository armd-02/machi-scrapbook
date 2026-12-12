import { useRef } from 'react'

// タッチはブラウザの慣性スクロールに任せ、マウスの左ドラッグだけを補う。
export default function useListDragScroll() {
  const drag = useRef(null)
  const suppressClick = useRef(false)

  function start(event) {
    suppressClick.current = false
    if (event.pointerType !== 'mouse' || event.button !== 0) return
    if (!event.target.closest('.public-map-list') || event.target.closest('a, button, input, select, textarea')) return

    // 通常クリックは施設見出しに届くようにし、画像ドラッグと文字選択を防ぐ。
    event.preventDefault()
    const target = event.target.closest('.pm-row-head') ?? event.currentTarget
    target.setPointerCapture(event.pointerId)
    drag.current = { id: event.pointerId, y: event.clientY, top: event.currentTarget.scrollTop }
  }

  function move(event) {
    const active = drag.current
    if (!active || active.id !== event.pointerId) return
    const distance = active.y - event.clientY
    if (!suppressClick.current && Math.abs(distance) < 5) return
    suppressClick.current = true
    event.currentTarget.dataset.dragging = 'true'
    event.currentTarget.scrollTop = active.top + distance
  }

  function end(event) {
    if (drag.current?.id !== event.pointerId) return
    drag.current = null
    delete event.currentTarget.dataset.dragging
  }

  return {
    onPointerDown: start,
    onPointerMove: move,
    onPointerUp: end,
    onPointerCancel: end,
    onLostPointerCapture: end,
    onClickCapture(event) {
      if (!suppressClick.current || event.detail === 0) return
      suppressClick.current = false
      event.stopPropagation()
    },
  }
}
