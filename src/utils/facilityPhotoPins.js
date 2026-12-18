/**
 * 施設写真ピン（2026-12-18 ユーザー依頼）。
 *
 * 地図上の施設ピンで、施設カードと同じく写真（image / wikimedia_commons /
 * wikidata P18 / wikipedia）を取得できる施設は、写真を丸く切り抜いた
 * アイコンピンとして表示する。写真が無い・取得に失敗した施設は呼び出し側で
 * 従来の種別アイコン（getFacilityIcon）にフォールバックする。
 *
 * - 写真の取得元判定は施設カード・サムネイルと同一の photoSources
 *   （utils/facilityPhotos.js）を使う。tags の読み間違い
 *   （wikimedic_commons）も useFacilityThumbnail と同じように拾う。
 * - URL解決の結果（「写真なし」の null も含む）をモジュールレベルで
 *   キャッシュする。地図をまたいで同じ施設を二度解決しないため。
 *   「なし」も恒久キャッシュするのは、写真の在無は基本的に変わらず、
 *   毎回の移動更新で失敗ピンを再解決して通信を増やさないため。
 * - 丸アイコンは canvas に中心切り抜き（cover）＋円形クリップで描き、
 *   ImageData（px×px・pixelRatio 指定）として返す。MapLibre の
 *   map.addImage(name, imageData, { pixelRatio }) で登録する。
 *   canvas 2D が使えない環境（jsdom など）では null を返し、呼び出し側の
 *   フォールバック（種別アイコン）に任せる。
 */
import { photoSources } from './facilityPhotos'

// 写真URL解決のキャッシュ（キー → Promise<url|null>）。
// キーはピンを識別する安定した文字列（type/id など）を呼び出し側が渡す。
const urlCache = new Map()

// 施設カード（useFacilityThumbnail）と同じ順・同じtags読みで取得元を作る。
// photoSources は thunk を返すだけで通信は thunk 呼び出し時まで発生しない。
function photoSourcesOf(tags) {
  const t = tags || {}
  const commons = t.wikimedia_commons || t.wikimedic_commons
  return photoSources(t.image, commons, t.wikidata, t.wikipedia)
}

/** 写真の取得元（image / wikimedia_commons / wikidata P18 / wikipedia）があるか。 */
export function hasPhotoSource(tags) {
  return photoSourcesOf(tags).length > 0
}

/**
 * 施設の写真URLを解決する（取得元の順に試し、最初の成功を使う）。
 * 全滅・取得元なしの場合は null。結果はキャッシュされる（通信は1施設1回）。
 */
export function resolvePhotoUrl(key, tags) {
  if (!urlCache.has(key)) {
    const sources = photoSourcesOf(tags)
    const pending = (async () => {
      for (const load of sources) {
        try {
          const photo = await load()
          if (photo && photo.url) return photo.url
        } catch {
          // 失敗した取得元は無いものとして次の取得元を試す
        }
      }
      return null
    })()
    urlCache.set(key, pending)
  }
  return urlCache.get(key)
}

/** テスト用のキャッシュ解除。 */
export function clearPhotoUrlCache() {
  urlCache.clear()
}

/**
 * 画像を丸く切り抜いた ImageData を作る（addImage 登録用）。
 * 画像を正方形に中心切り抜き（cover）してから円形にクリップして描く。
 * 円の外側は透明のまま。canvas 2D が使えない環境では null。
 */
export function circularPhotoImageData(image, { size = 64, pixelRatio = 2 } = {}) {
  if (!image) return null
  const px = Math.max(1, Math.round(size * pixelRatio))
  let canvas
  try {
    canvas = document.createElement('canvas')
  } catch {
    return null
  }
  canvas.width = px
  canvas.height = px
  const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null
  if (!ctx || typeof ctx.drawImage !== 'function' || typeof ctx.getImageData !== 'function') return null
  const w = image.width || px
  const h = image.height || px
  const side = Math.min(w, h)
  try {
    ctx.save()
    ctx.beginPath()
    ctx.arc(px / 2, px / 2, px / 2, 0, Math.PI * 2)
    ctx.clip()
    ctx.drawImage(image, (w - side) / 2, (h - side) / 2, side, side, 0, 0, px, px)
    ctx.restore()
    return ctx.getImageData(0, 0, px, px)
  } catch {
    return null
  }
}