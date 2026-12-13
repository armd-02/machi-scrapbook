/**
 * 公開マップの評価に使う匿名評価者トークン（localStorage 保持）。
 *
 * 未ログインでも ☆1〜5 の評価を付けられるようにする識別子。ランダムな
 * UUID 的な文字列をこの端末に発行して localStorage に保存し、評価の登録・
 * 更新（POST /api/ratings.php の rater_token）と、一覧取得時の「自分の評価」
 * 表示（GET /api/books.php の rater_token）で送る。
 *
 * サーバー側はハッシュ化して保存するため（server/lib/HttpUtil.php の
 * raterKey）、このトークンは「この端末の人間」の識別子にすぎない。
 * 形式はサーバーの検証（server/lib/HttpUtil.php の isValidRaterToken:
 * 英数と - _ の 8〜128 文字）に合わせる。
 */

const STORAGE_KEY = 'machi-scrapbook-rater-token-v1'
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{8,128}$/

/** 保存済みのトークンを返す。無効・欠落時は新規発行して保存して返す。 */
export function loadRaterToken() {
  let saved = null
  try {
    saved = localStorage.getItem(STORAGE_KEY)
  } catch {
    saved = null
  }
  if (typeof saved === 'string' && TOKEN_PATTERN.test(saved)) return saved
  const token = generateRaterToken()
  try {
    localStorage.setItem(STORAGE_KEY, token)
  } catch {
    // 保存できない環境でもこのページの評価は使える（毎回発行）
  }
  return token
}

/** テスト用: 保存されたトークンを消す。 */
export function clearRaterToken() {
  try {
    localStorage.removeItem(STORAGE_KEY)
  } catch {
    // noop
  }
}

function generateRaterToken() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  // randomUUID がない環境向けのフォールバック（128bit の hex 32 文字）
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}