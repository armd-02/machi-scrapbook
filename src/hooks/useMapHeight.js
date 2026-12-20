import { useCallback, useRef } from 'react'
import { useDraggableHeight } from './useDraggableHeight'

// 地図高さの調整範囲（全画面の地図高さハンドルで共通: 検索タブ・検索結果・
// バリアフリー・メモ・公開マップ）。汎用フック useDraggableHeight の既定
// （max 800）は施設リストシート等との共用向けで、地図はこちらで上書きする。
export const MAP_HEIGHT_MIN = 160
export const MAP_HEIGHT_MAX = 480

// 高さドラッグハンドルの共通className（グリップのみの最小ハンドル。
// mapDragHandle.css の .map-height-handle 参照）。このフックが返す
// handleProps に含めておくことで、<MapDragHandle {...handleProps} /> と
// スプレッドするだけでハンドル見た目を全画面共通にできる。
// （MapDragHandle 側で base クラス map-drag-handle と合成される）
export const MAP_HEIGHT_HANDLE_CLASS = 'map-height-handle'

/**
 * 地図高さ調整の共通フック（ハンドル・高さ状態・保存を統一する）。
 *
 * useDraggableHeight を地図向けの配線でラップしたもの。地図高さのドラッグ
 * ハンドルを持つすべての画面から使う:
 *   - 検索タブの地図（useLocationSearch → LocationSearchBlock）
 *   - 検索結果マップ／バリアフリーマップ（MobileResultsMap kind='poi'/'barrier_free'）
 *   - まちメモ帳のマップ（MobileResultsMap heightStorageKey='mapHeight.memocho'）
 *   - 公開マップ（MobileResultsMap heightStorageKey='mapHeight.publicmap'）
 *
 * 共通化されるもの:
 *   - 高さ状態と保存: useDraggableHeight（storageKey → localStorage。不正・
 *     範囲外値は defaultHeight にフォールバック。既存の保存値はそのまま有効）
 *   - 調整範囲: 160〜480px（MAP_HEIGHT_MIN / MAP_HEIGHT_MAX）
 *   - ハンドル: handleProps に role/aria/ポインタハンドラと共通className
 *     （MAP_HEIGHT_HANDLE_CLASS）を含む。<MapDragHandle {...mapHeight.handleProps} />
 *   - 描画追随: 高さ変更時に mapRef.current.resize() を呼ぶ
 *     （useDraggableHeight 内で100msスロットリング、終了時は最終高さで必ず呼ぶ）
 *
 * @param {object} opts
 * @param {number} opts.defaultHeight 保存値が無いときの既定高さ（px）
 * @param {string} [opts.storageKey] localStorage の保存キー（画面ごとに独立させる）
 * @param {{current: object|null}} [opts.mapRef] MapLibre のマップインスタンスref（resize追随用）
 * @param {boolean} [opts.measureRendered=false] true なら containerRef を作成して返す。
 *   マップコンテナ要素に ref として付けると、CSS で高さ制限されている場合に
 *   実際の高さ（clientHeight）をドラッグの起点として使う（検索結果マップ向け）
 * @returns {{height:number, containerStyle:{height:string}, handleProps:object,
 *   containerRef:{current:HTMLElement|null}, handleMapResize:Function}}
 */
export function useMapHeight({ defaultHeight, storageKey = null, mapRef = null, measureRendered = false }) {
  const containerRef = useRef(null)
  // 高さ変更 → MapLibre の描画追随（drag中はuseDraggableHeightがスロットリング）
  const handleMapResize = useCallback(() => {
    const map = mapRef?.current
    if (map && typeof map.resize === 'function') map.resize()
  }, [mapRef])
  const { handleProps, ...heightState } = useDraggableHeight({
    defaultHeight,
    minHeight: MAP_HEIGHT_MIN,
    maxHeight: MAP_HEIGHT_MAX,
    storageKey,
    getRenderedHeight: measureRendered ? () => containerRef.current?.clientHeight : null,
    onResize: handleMapResize
  })
  return {
    ...heightState,
    handleProps: { ...handleProps, className: MAP_HEIGHT_HANDLE_CLASS },
    containerRef,
    handleMapResize
  }
}

export default useMapHeight