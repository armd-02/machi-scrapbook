import { CmmError, parseCmmRating, parseCmmTags } from './cmmSync.js'

const APP_ORIGIN = 'https://machi-scrapbook.openacrossbase.net'
const CALLBACK_PATH = '/oauth/callback/'
const REDIRECT_URI = APP_ORIGIN + CALLBACK_PATH
const PENDING_KEY = 'machi-cmm-oauth-v1'
// 管理画面（/admin/）へのログイン受け渡しキー。OAuth 復帰はメインアプリの
// /oauth/callback/ で行われるため、取得したトークンは sessionStorage 経由で
// /admin/ ページへ渡す（メモリ内のセッションはページを跨がないため）。
const ADMIN_HANDOFF_KEY = 'machi-admin-handoff-v1'
const ADMIN_RETURN_PATH = '/admin/'
// ログインセッションの sessionStorage 永続化キー。セッション本体（同期メソッド付き）は
// メモリ内のみにするが、トークン・身元・期限は sessionStorage に保存する。ページ遷移
// （/admin/ など別エントリへの移動）でメモリ内セッションは消えるため、管理画面が
// 通常ログインのセッションを流用できるようにするためのもの。同一タブ・同一オリジン限定で
// タブを閉じれば消える。管理者判定は従来どおりサーバー側（admin.php）が行う。
const SESSION_STORAGE_KEY = 'machi-cmm-session-v1'
const FLOW_TIMEOUT_MS = 10 * 60 * 1000
const SERVER_URL = 'https://armd-01.sakura.ne.jp/machi-scrapbook-server'
const OSM_AUTHORIZE_URL = 'https://www.openstreetmap.org/oauth2/authorize'
// OSM OAuth アプリ（公開クライアント・PKCE）の client_id。公開値。
const OSM_CLIENT_ID = 'ZSEckcZFmYKfjyugvmTDrnnG943g0FuMuhafaga6wOg'
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000
const JSON_HEADERS = { 'Content-Type': 'application/json' }
const AUTH_EXPIRED = '認証を確認できませんでした。OpenStreetMap で再度ログインしてください。'

let returnedSession = null
let activeSession = null

export function getCmmOsmSession() {
  if (activeSession && Date.now() >= activeSession.expiresAt) activeSession = null
  return activeSession?.session ?? null
}

/**
 * ログイン中のセッションの Bearer トークンを返す（期限切れ・未ログインは null）。
 * 公開マップの評価登録（POST /api/ratings.php）など、セッション外のリクエスト
 * で認証付きで送りたいときに使う。
 * 通常はメモリ内のセッションを返すが、ページ遷移後（メモリ内セッションが消えた後）は
 * sessionStorage の永続化レコード（SESSION_STORAGE_KEY）から復元する。
 * これにより通常ログイン済みのまま /admin/（管理画面）へ移っても再認証不要。
 */
export function getActiveBearerToken() {
  if (activeSession && Date.now() >= activeSession.expiresAt) activeSession = null
  if (activeSession) return activeSession.token
  return loadPersistedSession()?.token ?? null
}

/* ---------- ログインセッションの sessionStorage 永続化 ---------- */

function persistSessionRecord({ token, userid, osm_id, expiresAt }) {
  try {
    sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify({ token, userid, osm_id, expiresAt }))
  } catch {
    // ストレージが使えない場合はメモリ内セッションのみ（従来どおり）
  }
}

function clearPersistedSession() {
  try {
    sessionStorage.removeItem(SESSION_STORAGE_KEY)
  } catch {
    // 同上
  }
}

/** 永続化レコードを読み検証する。期限切れ・不正なレコードは null。 */
function loadPersistedSession() {
  let raw
  try {
    raw = sessionStorage.getItem(SESSION_STORAGE_KEY)
  } catch {
    return null
  }
  if (!raw) return null
  let data
  try {
    data = JSON.parse(raw)
  } catch {
    return null
  }
  if (!data || typeof data !== 'object') return null
  if (typeof data.token !== 'string' || !/^[a-f0-9]{64}$/.test(data.token)) return null
  if (typeof data.userid !== 'string' || data.userid.trim() === '') return null
  if (!Number.isSafeInteger(data.osm_id) || data.osm_id <= 0) return null
  if (!Number.isSafeInteger(data.expiresAt) || Date.now() >= data.expiresAt) return null
  return { token: data.token, userid: data.userid, osm_id: data.osm_id, expiresAt: data.expiresAt }
}

function randomHex(length) {
  return Array.from(crypto.getRandomValues(new Uint8Array(length)), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('')
}

function authError(message = AUTH_EXPIRED) {
  return new CmmError({ kind: 'auth', message })
}

/** 認証フローの目的（'sync' = 通常同期 / 'restore' = 公開冊子の復元 / 'admin' = 管理画面ログイン） */
const VALID_PURPOSES = ['sync', 'restore', 'admin']

function normalizePurpose(purpose) {
  return VALID_PURPOSES.includes(purpose) ? purpose : 'sync'
}

/**
 * OSM ログインを開始する。
 * @param {{ purpose?: 'sync' | 'restore' | 'admin' }} [options]
 *   purpose: 認証後の処理の種別（'sync' = 通常同期、'restore' = 公開冊子の復元のみ、
 *   'admin' = 管理画面ログイン。成功でトークンを sessionStorage に受け渡し /admin/ へ戻す）。
 *   保留レコード（sessionStorage）に保存し、OAuth 復帰時に消費する。
 */
export async function startCmmOsmLogin({ purpose = 'sync' } = {}) {
  if (window.location.origin !== APP_ORIGIN) {
    throw authError('現在のURLでは同期できません。公開サイトからお試しください。')
  }
  const verifier = randomHex(32)
  const state = randomHex(24)
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  const challenge = btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')

  const authorize = new URL(OSM_AUTHORIZE_URL)
  authorize.search = new URLSearchParams({
    client_id: OSM_CLIENT_ID,
    redirect_uri: REDIRECT_URI,
    response_type: 'code',
    scope: 'read_prefs',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state,
  })
  sessionStorage.setItem(PENDING_KEY, JSON.stringify({
    verifier, state, startedAt: Date.now(), search: window.location.search,
    purpose: normalizePurpose(purpose),
  }))
  window.location.assign(authorize.href)
}

async function apiRequest(path, options = {}) {
  let response
  let body
  try {
    response = await fetch(SERVER_URL + path, {
      ...options,
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      headers: { Accept: 'application/json', ...options.headers },
    })
    body = await response.json()
  } catch {
    throw new CmmError({ message: 'まちのスクラップブックのサーバーに接続できませんでした。再度お試しください。' })
  }
  if (response.ok) return body

  const code = body?.code ?? body?.error
  const kind = { 401: 'auth', 403: 'permission', 400: 'validation', 422: 'validation' }[response.status] ?? 'network'
  throw new CmmError({
    kind: code === 'invalid_grant' ? 'auth' : kind,
    status: response.status,
    code,
    message: code === 'invalid_grant' || kind === 'auth' ? AUTH_EXPIRED
      : kind === 'permission' ? '同期の操作が許可されていません。'
        : body?.message ?? body?.error ?? '同期APIでエラーが発生しました。',
    details: body?.errors,
  })
}

async function finishLogin(callback, pending) {
  const age = Date.now() - pending?.startedAt
  if (!pending || !(age >= 0 && age <= FLOW_TIMEOUT_MS)
    || !/^[a-f0-9]{64}$/.test(pending.verifier) || !/^[a-f0-9]{48}$/.test(pending.state)
    || callback.getAll('state').length !== 1 || callback.get('state') !== pending.state) {
    throw authError()
  }
  if (callback.has('error')) {
    if (callback.get('error') === 'access_denied') throw authError('OpenStreetMap のログインまたは連携がキャンセルされました。')
    throw authError()
  }
  const code = callback.get('code')
  if (!code || callback.getAll('code').length !== 1) throw authError()

  const requestedAt = Date.now()
  const profile = await apiRequest('/api/auth.php', {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ code, code_verifier: pending.verifier, redirect_uri: REDIRECT_URI }),
  })
  if (!/^[a-f0-9]{64}$/.test(profile?.token ?? '') || typeof profile.userid !== 'string'
    || !profile.userid.trim() || !Number.isSafeInteger(profile.osm_id) || profile.osm_id <= 0) {
    throw authError()
  }
  const session = buildSession(profile)
  activeSession = { session, expiresAt: requestedAt + SESSION_TTL_MS, token: profile.token }
  // 管理画面など別ページでのセッション流用用にトークンを sessionStorage へ永続化する
  persistSessionRecord({
    token: profile.token,
    userid: profile.userid,
    osm_id: profile.osm_id,
    expiresAt: activeSession.expiresAt,
  })
  return session
}

/** Bearer トークンで使えるセッションオブジェクトを作る（finishLogin と復元用で共有）。 */
function buildSession(profile) {
  const { token, userid, osm_id } = profile
  const request = (path, options = {}) => apiRequest(path, {
    ...options,
    headers: { ...options.headers, Authorization: `Bearer ${token}` },
  }).catch((error) => {
    if (error.kind === 'auth' && activeSession?.token === token) {
      activeSession = null
      clearPersistedSession()
    }
    throw error
  })
  return {
    userid,
    osm_id,
    async readSnapshot() {
      const result = await request('/api/memos.php')
      if (!Array.isArray(result?.books) || !Array.isArray(result?.memos)
        || !result.books.every((book) => typeof book?.book_key === 'string')
        || !result.memos.every((memo) => Number.isSafeInteger(memo?.id) && memo.id > 0)) {
        throw new CmmError({ message: '同期一覧の応答形式が不正です。' })
      }
      return {
        books: result.books,
        ...(Array.isArray(result.deleted_books) && { deletedBookKeys: result.deleted_books }),
        activities: result.memos.map(({ id, book_name, tags, ...memo }) => ({
          ...memo, id: localSyncId(id), book: book_name,
          tags: tags == null ? undefined : JSON.stringify(tags),
        })),
      }
    },
    async writeBatch({ books = [], creates, updates, deletes, deleted_books = [] }) {
      const result = await request('/api/sync.php', {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({
          books,
          ...(deleted_books.length > 0 && { deleted_books }),
          creates: creates.map(memoPayload),
          updates: updates.map((entry) => ({ ...memoPayload(entry), id: serverSyncId(entry.id) })),
          deletes: deletes.map(serverSyncId),
        }),
      })
      if (!Array.isArray(result?.created) || !Array.isArray(result.updated) || !Array.isArray(result.deleted)) {
        throw new CmmError({ message: '一括同期の応答形式が不正です。' })
      }
      const normalize = ({ id, osmid, book_key }) => ({ id: localSyncId(id), osmid, book_key })
      return {
        created: result.created.map(normalize),
        updated: result.updated.map(normalize),
        deleted: result.deleted.map(localSyncId),
      }
    },
  }
}

// SQLite の ID を旧 CMM の投稿 ID と同じ保存欄で安全に区別する。
function localSyncId(id) {
  if (!Number.isSafeInteger(id) || id <= 0) throw new CmmError({ message: '同期IDが不正です。' })
  return `sqlite:${id}`
}

function serverSyncId(id) {
  if (typeof id !== 'string' || !/^sqlite:[1-9][0-9]*$/.test(id)) {
    throw new CmmError({ message: '同期IDが不正です。' })
  }
  const numericId = Number(id.slice('sqlite:'.length))
  if (!Number.isSafeInteger(numericId)) throw new CmmError({ message: '同期IDが不正です。' })
  return numericId
}

function memoPayload({ book_key, osmid, name, memo, rating, tags, latitude, longitude }) {
  return {
    book_key, osmid, name, memo, latitude, longitude,
    rating: parseCmmRating(rating),
    tags: parseCmmTags(tags),
  }
}

/** Start exchanging the callback before React mounts, and immediately remove its parameters. */
export function resumeCmmOsmSync() {
  if (window.location.pathname !== CALLBACK_PATH) return
  const callback = new URLSearchParams(window.location.search)
  let pending = null
  try {
    const saved = sessionStorage.getItem(PENDING_KEY)
    sessionStorage.removeItem(PENDING_KEY)
    pending = JSON.parse(saved)
  } catch {
    // An unreadable or already consumed flow is handled like an invalid callback.
  }
  const search = new URLSearchParams(typeof pending?.search === 'string' ? pending.search : '')
  const purpose = normalizePurpose(pending?.purpose)
  if (purpose === 'admin') {
    // 管理画面ログイン: 通常フロー（/?view=memo への復帰＋takeCmmOsmReturn）ではなく、
    // 取得したトークンを sessionStorage に受け渡して /admin/ へ戻る。
    const back = () => window.location.replace(adminReturnPath())
    finishLogin(callback, pending).then(
      (session) => {
        try {
          saveAdminLoginHandoff({
            token: getActiveBearerToken(),
            userid: session.userid,
            osm_id: session.osm_id,
            expiresAt: activeSession?.expiresAt ?? Date.now(),
          })
        } catch {
          // ストレージが使えない場合は /admin/ 側で未ログインとして扱う
        }
        back()
      },
      (error) => {
        try {
          saveAdminLoginHandoff({ error: error?.message ?? AUTH_EXPIRED })
        } catch {
          // 同上
        }
        back()
      },
    )
    return
  }
  search.set('view', 'memo')
  window.history.replaceState(null, '', `/?${search}`)
  returnedSession = finishLogin(callback, pending).then(
    (session) => ({ session, purpose }),
    (error) => ({ error, purpose }),
  )
}

export function takeCmmOsmReturn() {
  const result = returnedSession
  returnedSession = null
  return result
}

/**
 * 管理画面ログインの受け渡しを取り出す（読み取り同時に sessionStorage から削除）。
 * 成功時の { token, userid, osm_id }、認証エラー時の { error } を返す。
 * 何もしなかった（または壊れた/期限切れの）レコードは null。
 * /admin/ ページの初回マウントで1回だけ消費する。
 */
export function takeAdminLoginHandoff() {
  let raw
  try {
    raw = sessionStorage.getItem(ADMIN_HANDOFF_KEY)
    sessionStorage.removeItem(ADMIN_HANDOFF_KEY)
  } catch {
    return null
  }
  if (!raw) return null
  let data
  try {
    data = JSON.parse(raw)
  } catch {
    return null
  }
  if (!data || typeof data !== 'object') return null
  if (typeof data.error === 'string' && data.error !== '') return { error: data.error }
  if (typeof data.token === 'string' && /^[a-f0-9]{64}$/.test(data.token)
    && typeof data.userid === 'string' && data.userid.trim() !== ''
    && Number.isSafeInteger(data.osm_id) && data.osm_id > 0
    && Number.isSafeInteger(data.expiresAt) && Date.now() < data.expiresAt) {
    return { token: data.token, userid: data.userid, osm_id: data.osm_id }
  }
  return null
}

/** 管理画面ログインの受け渡しを sessionStorage に書いて /admin/ へ戻す（テスト容易化のため閉じない）。 */
export function saveAdminLoginHandoff(entry) {
  sessionStorage.setItem(ADMIN_HANDOFF_KEY, JSON.stringify(entry))
}

export function adminReturnPath() {
  return ADMIN_RETURN_PATH
}
