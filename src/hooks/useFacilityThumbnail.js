import { useEffect, useMemo, useRef, useState } from 'react'
import { photoSources } from '../utils/facilityPhotos'
import { getCachedThumb, queueThumb } from '../utils/resultThumbs'
import { memochoKeyOf } from '../utils/memocho'

/**
 * 施設の写真／地図サムネイルの読み込み（アプリの施設カード MobileFacilityCard と
 * 公開マップの施設行 PublicMapRow で共有する共通ロジック）。
 *
 * - 写真: photoSources（image / wikimedia_commons / wikidata P18 / wikipedia の順）
 *   を逐次に試す。 loadImage エラー時に次の出典へ進む（nextPhoto）
 * - 地図サムネイル: 写真と並行して resultThumbs の queueThumb（逐次キュー）で
 *   遅延生成。写真が無ければこちらに落ちる
 * - 生成は遅延: IntersectionObserver で要素が画面に入って開始（未対応環境は
 *   マウント時）。全行一斉に取得しない
 * - サムネイルはメモリキャッシュのみ（resultThumbs）。再生成しても即返る
 * - enabled=false の間は写真・サムネイルとも何もしない
 *   （公開マップの行は選択＝展開されるまで生成しない）
 *
 * @param {{ type?: string, id?: number|string, lat?: number|null, lon?: number|null, tags?: object }} result
 * @param {{ enabled?: boolean, mapImage?: string|null }} [options]
 *   enabled: 読み込みを行うかどうか（既定 true）。
 *   mapImage: 保存済み画像を使う場合の dataURL など。undefined のときだけ
 *   サムネイルの遅延生成を行う（null は「保存済み画像が無い」意味）。
 * @returns {{
 *   rootRef: import('react').RefObject,
 *   activePhoto: object|null,   // 表示中の写真（photoSources の結果要素）。無ければ null
 *   thumbnail: string|undefined, // 表示に使う画像URL（写真＞サムネイル）。無ければ undefined
 *   hasThumbnail: boolean,
 * }}
 */
export function useFacilityThumbnail(result, { enabled = true, mapImage } = {}) {
  const tags = result.tags || {}
  const commons = tags.wikimedia_commons || tags.wikimedic_commons
  const sources = useMemo(() => enabled
    ? photoSources(tags.image, commons, tags.wikidata, tags.wikipedia)
    : [], [enabled, tags.image, commons, tags.wikidata, tags.wikipedia])
  const [photo, setPhoto] = useState(null)
  const activePhoto = photo?.sources === sources ? photo : null
  const [thumb, setThumb] = useState(undefined) // undefined=未生成・null=失敗・string=dataURL
  const thumbnail = activePhoto?.url ?? (mapImage === undefined ? thumb : mapImage)
  const hasThumbnail = enabled && typeof thumbnail === 'string' && Boolean(thumbnail)
  const rootRef = useRef(null)
  const thumbKey = memochoKeyOf(result)
  const thumbLat = typeof result.lat === 'number' && Number.isFinite(result.lat) ? result.lat : null
  const thumbLon = typeof result.lon === 'number' && Number.isFinite(result.lon) ? result.lon : null
  const hasThumbCoords = enabled && mapImage === undefined && thumbLat !== null && thumbLon !== null

  useEffect(() => {
    setPhoto(null)
    const cached = hasThumbCoords ? getCachedThumb(thumbKey) : undefined
    if (hasThumbCoords) setThumb(cached)
    const needsMap = hasThumbCoords && cached === undefined
    if (!sources.length && !needsMap) return
    let cancelled = false
    const attempted = new Set()
    const remaining = sources.values()
    const nextPhoto = async () => {
      if (cancelled) return
      setPhoto(null)
      for (const load of remaining) {
        const image = await load()
        if (cancelled) return
        if (!image || attempted.has(image.url)) continue
        attempted.add(image.url)
        setPhoto({ ...image, sources, nextPhoto })
        return
      }
    }
    const start = () => {
      if (sources.length) nextPhoto()
      if (needsMap) {
        queueThumb(thumbKey, thumbLat, thumbLon).then(url => {
          if (!cancelled) setThumb(url)
        })
      }
    }
    // IntersectionObserver 未対応環境（テスト・旧ブラウザ）はマウント時に即生成
    if (typeof IntersectionObserver !== 'function') {
      start()
      return () => { cancelled = true }
    }
    const el = rootRef.current
    if (!el) return
    const io = new IntersectionObserver((entries) => {
      if (cancelled) return
      if (entries.some((e) => e.isIntersecting)) {
        io.disconnect()
        start()
      }
    }, { threshold: 0.1 })
    io.observe(el)
    return () => { cancelled = true; io.disconnect() }
  }, [sources, hasThumbCoords, thumbKey, thumbLat, thumbLon])

  return { rootRef, activePhoto, thumbnail, hasThumbnail }
}