import { useRef, useState } from 'react'

const clamp = (v, min, max) => Math.min(max, Math.max(min, v))

// ドラッグ中のresizeコールバックのスロットリング間隔（毎moveでの地図
// 再描画は重いので、ドラッグ中は最大100ms毎に1回。終了時は必ず呼ぶ）
const RESIZE_THROTTLE_MS = 100

// 地図高さの永続化キー（PC・モバイルで分ける）
export const MAP_HEIGHT_STORAGE_KEY_PC = 'mapHeight.pc'
export const MAP_HEIGHT_STORAGE_KEY_MOBILE = 'mapHeight.mobile'

/**
 * 保存値を読む。不正（数値でない）・範囲外（minHeight〜maxHeight を超える）
 * なら null を返す（呼び出し側は初期値を使う）。
 * localStorage が使えない環境（プライバシーモード等）でも安全に動く。
 */
function readStored(storageKey, defaultHeight, minHeight, maxHeight) {
  try {
    const raw = localStorage.getItem(storageKey)
    if (raw == null) return null
    const n = Number(raw)
    if (!Number.isFinite(n)) return null
    if (n < minHeight || n > maxHeight) return null
    return Math.round(n)
  } catch {
    return null
  }
}

function writeStored(storageKey, height) {
  try {
    localStorage.setItem(storageKey, String(height))
  } catch {
    // 保存不可（容量・プライバシーモード等）は無視
  }
}

/**
 * コンテナの高さをドラッグで変更するためのフック（マウス・タッチ両対応）
 *
 * - Pointer Events ベース（mouse/touch で実装を分けない）
 * - height: 現在の高さ(px)。保存値があればそれを、なければ defaultHeight。
 *   常に数値なので、初期状態から containerStyle に明示的な px 高さが入る
 *   （呼び出し側の既定クラス高さと defaultHeight が一致している限り、
 *   初期表示は従来と同一のまま、CSS のカスケードによる高さの上書きリスクを回避）
 * - containerStyle: インラインスタイル { height: '<n>px' }。常に存在する
 *   （呼び出し側の既定クラスは宣言上のフォールバックとして維持される）
 * - handleProps: ドラッグハンドル要素にスプレッドするprops
 *   （touch-action: none でタッチ中のページスクロールを防止、
 *    pointer capture でハンドル外れた後もドラッグを継続）
 * - storageKey（任意）: 指定するとドラッグ終了時の高さを localStorage に
 *   保存し、初回レンダリングで読み戻す（初期高さ = 保存値 ?? defaultHeight）。
 *   保存値が不正・範囲外なら defaultHeight にフォールバックする。
 * - onResize（任意）: 高さ変更の通知コールバック（引数は新しい高さpx）。
 *   ドラッグ中は RESIZE_THROTTLE_MS 間隔でスロットリング、ドラッグ終了時
 *   には最終高さで必ず呼ばれる。地図描画の追随（map.resize()等）に使う。
 * - getRenderedHeight（任意）: CSS で高さを制限する場合に、ドラッグの起点となる実際の高さを取得する。
 *
 * ドラッグ計算: ハンドルは地図の下端なので、ポインタと同方向に動く。
 * 下方向ドラッグで高さを大きく、上方向で小さくする（ポインタ1pxあたり高さ1px）。
 * 変更後の高さは minHeight〜maxHeight の範囲に丸めてクランプされる。
 */
export function useDraggableHeight({ defaultHeight, minHeight = 160, maxHeight = 800, storageKey = null, onResize = null, getRenderedHeight = null } = {}) {
  // 初期高さ = 保存値があればそれを、なければ defaultHeight（常に数値）。
  // containerStyle が初期状態から明示的な px を持つことで、既定クラスに頼らず
  // 高さが確定する（CSS レイヤによる上書きに左右されない）
  const [height, setHeight] = useState(() =>
    (storageKey ? readStored(storageKey, defaultHeight, minHeight, maxHeight) : null) ?? defaultHeight
  )
  const dragRef = useRef(null)
  // 直前に適用した高さ（pointerup 時の保存に使う。state のコミットタイミング
  // に依存せず、最後の move の値を確実に保存するため）
  const lastHeightRef = useRef(null)
  const lastResizeAtRef = useRef(0)

  const onPointerDown = (e) => {
    if (dragRef.current || e.isPrimary === false || (e.button != null && e.button !== 0)) return
    e.preventDefault()
    dragRef.current = { id: e.pointerId, startY: e.clientY, startHeight: getRenderedHeight?.() || height }
    // 前回ドラッグの高さが残ったまま終了処理に渡ると、タップ（移動なし）でも
    // 保存・地図resizeが発生するため、ドラッグ開始時にリセットする
    lastHeightRef.current = null
    e.currentTarget?.setPointerCapture?.(e.pointerId)
  }

  const onPointerMove = (e) => {
    const drag = dragRef.current
    if (!drag || drag.id !== e.pointerId) return
    // ハンドル（地図の下端）はポインタと同方向に動く: 下ドラッグで大きく、上ドラッグで小さく
    const next = clamp(Math.round(drag.startHeight + (e.clientY - drag.startY)), minHeight, maxHeight)
    // 高さが変わらなければ（クランプで頭打ち・微小移動など）何も更新しない。
    // 変更がないのに保存・resizeを発火させないためのゲート。
    if (next === (lastHeightRef.current ?? drag.startHeight)) return
    lastHeightRef.current = next
    setHeight(next)
    // 地図の描画追随: ドラッグ中はスロットリング（毎moveでのresizeを避ける）
    if (onResize) {
      const now = Date.now()
      if (now - lastResizeAtRef.current >= RESIZE_THROTTLE_MS) {
        lastResizeAtRef.current = now
        onResize(next)
      }
    }
  }

  const endDrag = (e) => {
    if (!dragRef.current || dragRef.current.id !== e.pointerId) return
    dragRef.current = null
    // lastHeightRef がある＝このドラッグ中に高さが変更された、という意味。
    // （onPointerDown でリセットし、onPointerMove は変更時のみ更新するため）
    if (storageKey && lastHeightRef.current != null) {
      writeStored(storageKey, lastHeightRef.current)
    }
    // 高さ変更があった場合、終了時は必ず最終高さで通知（描画が確実に追いつく）
    if (onResize && lastHeightRef.current != null) {
      lastResizeAtRef.current = Date.now()
      onResize(lastHeightRef.current)
    }
  }

  const onKeyDown = (e) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
    e.preventDefault()
    const current = getRenderedHeight?.() || height
    const next = clamp(current + (e.key === 'ArrowUp' ? -32 : 32), minHeight, maxHeight)
    if (next === current) return
    setHeight(next)
    if (storageKey) writeStored(storageKey, next)
    onResize?.(next)
  }

  const handleProps = {
    role: 'separator',
    'aria-orientation': 'horizontal',
    'aria-label': '地図の高さ',
    'aria-valuemin': minHeight,
    'aria-valuemax': maxHeight,
    'aria-valuenow': height,
    title: 'ドラッグまたは上下の矢印キーで高さを変更',
    onPointerDown,
    onPointerMove,
    onPointerUp: endDrag,
    onPointerCancel: endDrag,
    onLostPointerCapture: endDrag,
    onKeyDown,
  }

  // height は常に数値なので、containerStyle は常に明示的な px 高さを持つ
  const containerStyle = { height: `${height}px` }

  return { height, containerStyle, handleProps }
}

export default useDraggableHeight
