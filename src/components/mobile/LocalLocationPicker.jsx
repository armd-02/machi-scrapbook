import { withMapFallback } from '../MapFallback'
import React, { useEffect, useRef } from 'react'
import * as maplibregl from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import { BASEMAP_STYLE } from '../../utils/mapStyle'

// 中心が取れないときのフォールバック: 日本全体（ユーザー指示 2026-12-18。
// 従来の大阪固定フォールバックは廃止した）
const JAPAN_CENTER = [138, 36]
const JAPAN_ZOOM = 4
// initialCenter はあるがズームを引き継げないときの既定ズーム
const DEFAULT_ZOOM = 15

function isValidCenter(c) {
  return Array.isArray(c) && c.length === 2 &&
    typeof c[0] === 'number' && Number.isFinite(c[0]) &&
    typeof c[1] === 'number' && Number.isFinite(c[1])
}

function isValidZoom(z) {
  return typeof z === 'number' && Number.isFinite(z)
}

/**
 * ローカル施設追加フローの位置選択マップ（Issue #77 第1段階-2）。
 *
 * - 初期は initialCenter（[経度, 緯度]）を中心に表示する。
 *   ズームは initialZoom を引き継ぐ（不正・未指定なら 15）。
 * - initialCenter が無い場合のフォールバック（ユーザー指示 2026-12-18）:
 *   ① 現在地（OS の現在地許可が既に与えられている場合のみ。許可ダイアログを
 *      強制しない。navigator.permissions で 'granted' を確認してから取得する）
 *   ② 日本全体（[138, 36] zoom 4）
 *   マウント時はまず日本全体から始め、現在地が取れたらそちらに寄せる。
 * - 地図中心にマーカーを置き、パン/ズーム（move）で中心に追従させる。
 *   マーカーは常に「地図中心」なので、「この位置で登録」は常に中心を登録する。
 * - インタラクティブ: ドラッグで移動、ピンチ/ホイールでズーム。
 *   回転（bearing）と傾き（pitch）は全地図の方針どおり無効化
 *   （dragRotate: false + touchZoomRotate.disableRotation() + maxPitch: 0 / pitchWithRotate: false）。
 * - 右下の GeolocateControl で現在地へ移動できる（locate イベントで中心・マーカーを更新）。
 * - onCenterChange は load 時と move ごとに [経度, 緯度] で呼び出す（親が最新中心を保持）。
 * - アンマウント時に map を破棄する。
 */
function LocalLocationPicker({ initialCenter = null, initialZoom = null, onCenterChange = null }) {
  const containerRef = useRef(null)
  const mapRef = useRef(null)
  const markerRef = useRef(null)
  const onCenterChangeRef = useRef(onCenterChange)
  const initialCenterRef = useRef(initialCenter)
  const initialZoomRef = useRef(initialZoom)
  useEffect(() => { onCenterChangeRef.current = onCenterChange })

  useEffect(() => {
    const el = containerRef.current
    if (!el) return undefined
    let cancelled = false

    const c0 = initialCenterRef.current
    const z0 = initialZoomRef.current
    const hasCenter = isValidCenter(c0)
    const center = hasCenter ? [c0[0], c0[1]] : JAPAN_CENTER
    // 初期位置のズーム: 見ていた地図のズームを引き継ぐ（無ければ 15。
    // 日本全体フォールバックなら 4）
    const zoom = hasCenter
      ? (isValidZoom(z0) ? z0 : DEFAULT_ZOOM)
      : JAPAN_ZOOM

    const map = new maplibregl.Map({
      container: el,
      style: BASEMAP_STYLE,
      center,
      zoom,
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

    // initialCenter が無いとき: 現在地（既に許可済みの場合のみ）を試みる。
    // 許可ダイアログを強制しないため navigator.permissions の状態が
    // 'granted' のときだけ getCurrentPosition を呼ぶ（API 非対応環境はスキップ）
    if (!hasCenter) {
      const nav = typeof navigator !== 'undefined' ? navigator : null
      if (nav && nav.permissions && typeof nav.permissions.query === 'function') {
        nav.permissions
          .query({ name: 'geolocation' })
          .then((status) => {
            if (cancelled || !status || status.state !== 'granted') return
            const geo = nav.geolocation
            if (!geo || typeof geo.getCurrentPosition !== 'function') return
            geo.getCurrentPosition(
              (pos) => {
                if (cancelled || !pos || !pos.coords) return
                const newCenter = [pos.coords.longitude, pos.coords.latitude]
                map.jumpTo({ center: newCenter })
                markerRef.current?.setLngLat(newCenter)
                onCenterChangeRef.current?.(newCenter)
              },
              () => { /* 失敗しても日本全体のまま */ },
              { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 },
            )
          })
          .catch(() => { /* permissions API 失敗時は日本全体のまま */ })
      }
    }

    return () => {
      cancelled = true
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
      className="overflow-hidden rounded-lg border border-slate-200 h-[360px] sm:h-[480px]"
    />
  )
}

export default withMapFallback(LocalLocationPicker)
