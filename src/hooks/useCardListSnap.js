import { useLayoutEffect } from 'react'

// 最後の行もリスト上端まで動かせるよう、行の高さを除いた分だけ末尾を空ける。
// カード全件を監視せず、列数や詳細の開閉によって伸縮するグリッドだけを監視する。
export function useCardListSnap(listRef, items, selection, cardId, { snapAfterScroll = false } = {}) {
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

    const snap = () => {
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
      // 補正によって再発火する scrollend は、1px 未満の誤差なら無視する。
      if (closestOffset !== null && Math.abs(closestOffset) >= 1) {
        list.scrollTop += closestOffset
      }
    }

    list.addEventListener('scrollend', snap)
    return () => list.removeEventListener('scrollend', snap)
  }, [listRef, snapAfterScroll])

  // 地図を開いた後の位置で揃える。同じピンの再選択にも対応する。
  useLayoutEffect(() => {
    if (!cardId) return
    const list = listRef.current
    const card = list?.ownerDocument.getElementById(cardId)
    if (!card || !list.contains(card)) return
    card.scrollIntoView?.({
      block: 'start',
      inline: 'nearest',
      container: 'nearest',
      behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    })
  }, [listRef, selection, cardId])
}
