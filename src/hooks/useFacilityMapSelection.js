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

  const selectFacility = useCallback((item, geometry, { centerOnly = false } = {}) => {
    const key = keyOf(item)
    const next = geometry ? { key, geometry } : { key, lon: item.lon, lat: item.lat, ...(centerOnly && { centerOnly }) }
    setSelection((previous) => previous?.key === key ? null : next)
  }, [keyOf])
  const selectPin = useCallback((item) => {
    const key = keyOf(item)
    if (!visibleKeys.has(key)) return null
    setSelection({ key })
    return key
  }, [visibleKeys, keyOf])
  return { selection: visibleSelection, selectedKey: visibleSelection?.key, selectFacility, selectPin }
}
