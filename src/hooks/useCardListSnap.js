import { useLayoutEffect, useRef } from 'react'

// 最後の行もリスト上端まで動かせるよう、行の高さを除いた分だけ末尾を空ける。
// カード全件を監視せず、列数や詳細の開閉によって伸縮するグリッドだけを監視する。
export function useCardListSnap(listRef, items, selection, cardId, { snapAfterScroll = false } = {}) {
  const manualScroll = useRef(false)

  useLayoutEffect(() => {
    const list = listRef.current
    if (!list) return
    const grids = list.querySelectorAll('.card-grid')
    const grid = grids[grids.length - 1]
    if (!grid) return
    const measure = () => {
      const last = grid.lastElementChild
      if (!last) return
      const height = grid.getBoundingClientRect().bottom - last.getBoundingClientRect().top
      list.style.setProperty('--last-row-height', Math.ceil(height) + 'px')
    }
    measure()
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null
    observer?.observe(grid)
    return () => {
      observer?.disconnect()
      list.style.removeProperty('--last-row-height')
    }
  }, [listRef, items])

  useLayoutEffect(() => {
    const list = listRef.current
    if (!list || !snapAfterScroll) return

    const markManualScroll = () => { manualScroll.current = true }
    const onKeyDown = (event) => {
      if (event.target === list && ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) {
        markManualScroll()
      }
    }

    const snap = (event) => {
      if (event.target !== list || !manualScroll.current) return
      manualScroll.current = false
      if (list.scrollTop <= 0) return
      const padding = parseFloat(getComputedStyle(list).scrollPaddingTop) || 0
      const top = list.getBoundingClientRect().top + list.clientTop + padding
      let closestOffset = null
      for (const row of list.querySelectorAll('.card-grid > *, :scope > :first-child:not(.card-grid)')) {
        const offset = row.getBoundingClientRect().top - top
        if (Math.abs(offset) < 48 && (closestOffset === null || Math.abs(offset) < Math.abs(closestOffset))) {
          closestOffset = offset
        }
      }
      if (closestOffset !== null && Math.abs(closestOffset) >= 1) {
        list.scrollTop += closestOffset
      }
    }

    list.addEventListener('touchmove', markManualScroll, { passive: true })
    list.addEventListener('wheel', markManualScroll, { passive: true })
    list.addEventListener('keydown', onKeyDown)
    list.addEventListener('scrollend', snap)
    return () => {
      manualScroll.current = false
      list.removeEventListener('touchmove', markManualScroll)
      list.removeEventListener('wheel', markManualScroll)
      list.removeEventListener('keydown', onKeyDown)
      list.removeEventListener('scrollend', snap)
    }
  }, [listRef, snapAfterScroll])

  // 地図を開いた後の位置で揃える。同じピンの再選択にも対応する。
  useLayoutEffect(() => {
    if (!cardId) return
    const list = listRef.current
    const card = list?.ownerDocument.getElementById(cardId)
    if (!card || !list.contains(card)) return
    manualScroll.current = false
    card.scrollIntoView?.({
      block: 'start',
      inline: 'nearest',
      container: 'nearest',
      behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    })
  }, [listRef, selection, cardId])
}
