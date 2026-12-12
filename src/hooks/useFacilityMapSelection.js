import { useCallback, useEffect, useMemo, useState } from 'react'
import { memochoKeyOf } from '../utils/memocho'

// 施設カードと地図のピンで、選択状態を共有する。
// keyOf はアイテムの「選択用キー」を返す関数。デフォルトは memochoKeyOf（type/id）。
// 同一施設が複数冊子に登録されている場合（Issue #76 多冊子登録）、
// bookId を含む複合キー（例: 'default/node/123'）を渡すことで、
// 冊子単位で選択を区別する。
export function useFacilityMapSelection(visibleItems, resetKey, keyOf = memochoKeyOf) {
  const [selection, setSelection] = useState(null)
  const visibleKeys = useMemo(() => new Set(visibleItems.map(keyOf)), [visibleItems, keyOf])
  const visibleSelection = visibleKeys.has(selection?.key) ? selection : null

  useEffect(() => {
    setSelection(null)
  }, [resetKey])
  useEffect(() => {
    if (selection && !visibleSelection) setSelection(null)
  }, [selection, visibleSelection])

  const selectFacility = (item, geometry, { centerOnly = false } = {}) => {
    const key = keyOf(item)
    const next = geometry ? { key, geometry } : { key, lon: item.lon, lat: item.lat, ...(centerOnly && { centerOnly }) }
    setSelection((previous) => previous?.key === key ? null : next)
  }
  const selectPin = useCallback((item) => {
    const key = keyOf(item)
    if (!visibleKeys.has(key)) return null
    setSelection({ key })
    return key
  }, [visibleKeys, keyOf])
  // (ピースB) リストスクロール連動用: 指定アイテムを unconditional に選択する
  // （selectFacility と違い同一選択のタップで解除しない）。
  // 座標（lon/lat）も渡すので、MobileResultsMap 側の選択追随（画面外ならパン）が発火する。
  // すでに同じキーが選択済みなら同一参照を戻し、状態変更（＝カメラ移動）を起こさない。
  const selectRow = useCallback((item) => {
    const key = keyOf(item)
    if (!visibleKeys.has(key)) return
    setSelection((previous) => (
      previous?.key === key ? previous : { key, lon: item.lon, lat: item.lat }
    ))
  }, [visibleKeys, keyOf])

  return { selection: visibleSelection, selectedKey: visibleSelection?.key, selectFacility, selectPin, selectRow }
}
