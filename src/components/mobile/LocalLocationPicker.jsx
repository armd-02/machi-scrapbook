import { withMapFallback } from '../MapFallback'
import React, { useEffect, useRef } from 'react'
import * as maplibregl from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import { BASEMAP_STYLE } from '../../utils/mapStyle'

// 既定中心: 大阪（MapLibreは[経度, 緯度]順）
const DEFAULT_CENTER = [135.5023, 34.6937]

/**
 * ローカル施設追加フローの位置選択マップ（Issue #77 第1段階-2）。
 *
 * - 初期は initialCenter（[経度, 緯度]）を中心に表示する。
 *   未指定・不正なら既定中心（大阪）を使う。
 * - 地図中心にマーカーを置き、パン/ズーム（move）で中心に追従させる。
 *   マーカーは常に「地図中心」なので、「この位置で登録」は常に中心を登録する。
 * - インタラクティブ: ドラッグで移動、ピンチ/ホイールでズーム。
 *   回転（bearing）と傾き（pitch）は全地図の方針どおり無効化
 *   （dragRotate: false + touchZoomRotate.disableRotation() + maxPitch: 0 / pitchWithRotate: false）。
 * - 右下の GeolocateControl で現在地へ移動できる（locate イベントで中心・マーカーを更新）。
 * - onCenterChange は load 時と move ごとに [経度, 緯度] で呼び出す（親が最新中心を保持）。
 * - アンマウント時に map を破棄する。
 */
function LocalLocationPicker({ initialCenter = null, onCenterChange = null }) {
  const containerRef = useRef(null)
  const mapRef = useRef(null)
  const markerRef = useRef(null)
  const onCenterChangeRef = useRef(onCenterChange)
  const initialCenterRef = useRef(initialCenter)
  useEffect(() => { onCenterChangeRef.current = onCenterChange })

  useEffect(() => {
    const el = containerRef.current
    if (!el) return undefined

    const c0 = initialCenterRef.current
    const center = Array.isArray(c0) && c0.length === 2 &&
      typeof c0[0] === 'number' && Number.isFinite(c0[0]) &&
      typeof c0[1] === 'number' && Number.isFinite(c0[1])
      ? [c0[0], c0[1]]
      : DEFAULT_CENTER

    const map = new maplibregl.Map({
      container: el,
      style: BASEMAP_STYLE,
      center,
      zoom: 15,
      attributionControl: false, // 既定の（広い）attrib bar の代わりに compact 版を明示追加
      // インタラクティブ: ドラッグで移動、ピンチ/ホイールでズーム
      dragPan: true,
      scrollZoom: true,
      touchZoomRotate: true, // ピンチズーム有効。捻り回転は下方の disableRotation で無効化
      dragRotate: false, // 回転（bearing）は無効
      keyboard: false, // インセット地図はキーボード操作（矢印キー等）を奪わない
      // 平面地図のため pitch を常に0に固定（回転での連動ピッチも無効化）
      maxPitch: 0,
      pitchWithRotate: false
    })
    // 2指タッチの「捻り回転」部分のみ無効化（ピンチズームは残す）。
    map.touchZoomRotate.disableRotation()
    map.addControl(new maplibregl.AttributionControl({ compact: true }))
    // 現在地ボタン: タップで現在地へ移動する（全地図共通。ユーザー指示 2026-12-01）
    map.addControl(new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: false }), 'bottom-right')
    // 現在地ボタンで現在地へ移動したら、中心・マーカーを更新する
    map.on('locate', (e) => {
      const ll = e && e.lngLat
      if (!ll) return
      const newCenter = [ll.lng, ll.lat]
      markerRef.current?.setLngLat(newCenter)
      onCenterChangeRef.current?.(newCenter)
    })
    const marker = new maplibregl.Marker().setLngLat(center).addTo(map)
    markerRef.current = marker
    mapRef.current = map

    // move イベントで中心を取得し、マーカー・親への通知を同期する
    const updateCenter = () => {
      const c = map.getCenter()
      const newCenter = [c.lng, c.lat]
      markerRef.current?.setLngLat(newCenter)
      onCenterChangeRef.current?.(newCenter)
    }
    map.on('move', updateCenter)
    // load 時に中心を同期し、親に初期中心を通知する
    map.on('load', () => updateCenter())

    return () => {
      map.remove()
      mapRef.current = null
      markerRef.current = null
    }
  }, [])

  return (
    <div
      ref={containerRef}
      role="img"
      aria-label="位置選択マップ"
      className="overflow-hidden rounded-lg border border-slate-200"
      style={{ height: 260 }}
    />
  )
}

export default withMapFallback(LocalLocationPicker)
