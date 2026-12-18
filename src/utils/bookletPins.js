/**
 * 冊子ピン（2026-12-18 ユーザー依頼）。
 *
 * 公開スクラップマップ（冊子モード）の冊子ピンは、冊子のテーマ色の円に
 * 所有者ユーザー名の頭文字（最初の1文字）を白文字で入れたアイコンにする。
 * 円の色は冊子ポリゴンのテーマ色（bookletPolygons.js の properties.color =
 * bookThemeAccent(theme)）と一致させる。
 *
 * - 所有者名（userid = owner_display_name）が無い冊子は冊子名の頭文字に
 *   フォールバックし、どちらも無ければ文字なしの単色円にする。
 * - アイコンは canvas にテーマ色の円＋頭文字を描き、ImageData として返す
 *   （丸写真アイコン facilityPhotoPins.js と同じ流儀）。MapLibre の
 *   map.addImage(name, imageData, { pixelRatio }) で登録する。
 *   canvas 2D が使えない環境（jsdom など）では null を返し、呼び出し側の
 *   フォールバック（従来の種別アイコン）に任せる。
 */
import { bookThemeAccent } from './bookThemes.js'

/** 冊子ピンの頭文字。所有者名の最初の1文字（無ければ冊子名の先頭、それも無ければ ''）。 */
export function bookletPinInitial(group) {
  const owner = typeof group?.userid === 'string' ? group.userid.trim() : ''
  const book = typeof group?.book === 'string' ? group.book.trim() : ''
  const name = owner || book
  // [...name] でサロゲートペア（絵文字・拡張漢字など）を1文字として扱う
  return [...name][0] ?? ''
}

/** 冊子ピンの円の色。冊子ポリゴンと同じテーマアクセント色。 */
export function bookletPinColor(group) {
  return bookThemeAccent(group?.theme)
}

/**
 * テーマ色の円＋白い頭文字の ImageData を作る（addImage 登録用）。
 * 円は px×px 全面、頭文字は中央に太字で描く。initial が空なら単色円のみ。
 * canvas 2D が使えない環境では null。
 */
export function bookletPinImageData(initial, { color = '#a76821', size = 64, pixelRatio = 2 } = {}) {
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
  if (!ctx || typeof ctx.arc !== 'function' || typeof ctx.fill !== 'function' || typeof ctx.getImageData !== 'function') return null
  const text = typeof initial === 'string' ? initial.trim() : ''
  try {
    // テーマ色の円（ポリゴンの輪郭色と同じ色）
    ctx.beginPath()
    ctx.arc(px / 2, px / 2, px / 2, 0, Math.PI * 2)
    ctx.fillStyle = color
    ctx.fill()
    if (text) {
      // 所有者名の頭文字を白太字で中央に（1文字のみ描く）
      ctx.fillStyle = '#ffffff'
      ctx.font = `bold ${Math.round(px * 0.5)}px system-ui, sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(text[0], px / 2, px / 2)
    }
    return ctx.getImageData(0, 0, px, px)
  } catch {
    return null
  }
}