import { useLayoutEffect } from 'react'

// 最後の行もリスト上端まで動かせるよう、行の高さを除いた分だけ末尾を空ける。
// カード全件を監視せず、列数や詳細の開閉によって伸縮するグリッドだけを監視する。
export function useCardListSnap(listRef, items, selection, cardId) {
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
