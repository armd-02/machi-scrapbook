import { bookTheme, mergeBookTheme } from './bookThemes.js'
/** 同期差分の計画と送信。公開マップ向けの旧 CMM 読み取りも提供する。 */
import { bookNameOf, DEFAULT_BOOK_ID, normalizeBookId } from './scrapbooks.js'
import { memochoKeyOf, isLocalFacility } from './memocho.js'
import { isValidCmmId } from './cmmTombstones.js'

export const CMM_BASE_URL = 'https://cmapmaker.openacrossbase.net'
export const CMM_APP_KEY = 'machi-scrapbook'
/** 1 トランザクションあたりの変更数の上限（後端仕様） */
export const CMM_MAX_BATCH_CHANGES = 1000

/** 名称が未設定のメモの保存名（memocho.js の addMemocho と同じセンチネル） */
const NAME_SENTINEL = '名称なし'

/**
 * CMM 通信・検証エラー。kind は
 * 'auth'（401）/ 'permission'（403）/ 'validation'（422）/
 * 'network'（それ以外の HTTP エラーとネットワーク失敗）のいずれか。
 */
export class CmmError extends Error {
  constructor({ kind = 'network', status = null, code = null, message = 'CMM 通信エラー', details = null } = {}) {
    super(message)
    this.name = 'CmmError'
    this.kind = kind
    this.status = status
    this.code = code
    this.details = details
  }
}

/* ---------------------------------------------------------------------------
 * 日付ヘルパー
 * ------------------------------------------------------------------------- */

/**
 * CMM の日時文字列をミリ秒へ変換。
 * 'YYYY-MM-DD HH:MM:SS'（UTC）と RFC3339（'Z' またはオフセット付き）を扱う。
 * 時区記号のない場合は UTC とする。解析できない場合は null。
 */
export function cmmToMs(value) {
  if (typeof value !== 'string' || value === '') return null
  let s = value.trim()
  if (s.includes(' ')) s = s.replace(' ', 'T')
  if (!/(Z|[+-]\d{2}:?\d{2})$/.test(s)) s += 'Z'
  const t = Date.parse(s)
  return Number.isNaN(t) ? null : t
}

/** ミリ秒を RFC3339（UTC・'Z' 付き）文字列へ。小数秒が 0 なら省略する。 */
export function cmmToRfc3339Z(ms) {
  return new Date(ms).toISOString().replace('.000Z', 'Z')
}

/* ---------------------------------------------------------------------------
 * メモ ⇔ Activity 変換
 * ------------------------------------------------------------------------- */

/**
 * メモの保存名を Activity の name へ。
 * 保存名をそのまま送り、空の場合は空文字列を送る（表示用のフォールバック
 * 名称「名称なし」は送らない）。
 */
export function cmmNameOf(memo) {
  const name = memo && typeof memo.name === 'string' ? memo.name : ''
  return name === '' || name === NAME_SENTINEL ? '' : name
}

/**
 * Activity の rating 値（'1'..'5' / 1..5）を 0..5 の整数へ。
 * 未設定・不正値は 0（未評価）。
 */
export function parseCmmRating(value) {
  const n = typeof value === 'string' ? Number(value) : typeof value === 'number' ? value : NaN
  return Number.isInteger(n) && n >= 1 && n <= 5 ? n : 0
}

function finiteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/**
 * メモ 1 件を Activity 入力値に変換する。
 * 戻り値: { osmid, name, memo, book, [book_key], [rating], [latitude, longitude], [tags] }
 * - osmid: メモの key（type/id）そのまま
 * - book: 所属ブック名（bookNameOf）。従来通り送る
 * - book_key: メモの属するブックに bookKey があれば送る（book（名前）と併用して
 *   端末間で冊子を安定して識別する）。bookKey が無い（未補完）ブックは送らない
 * - rating: 1..5 のときだけ "1".."5" 文字列として含める（0 は省略）
 * - 座標: lat/lon が両方揃っているときだけ含める
 * - tags: (ピースG0) OSM タグの JSON 文字列。空・未定義の tags は送らない
 *   （rating の「0 なら送らない」と同じく、意味のない値は送らない）
 * 更新用の id は含めない（saveBatch 側で付ける）。
 */
export function memoToActivity(memo, books = []) {
  const activity = {
    osmid: memochoKeyOf(memo),
    name: cmmNameOf(memo),
    memo: memo && typeof memo.memo === 'string' ? memo.memo : '',
    book: bookNameOf(books, memo ? memo.bookId : null),
  }
  // bookKey を持ち、book_key フィールドを追加する。book（名前）は従来通り送る
  const book = findBook(books, memo ? memo.bookId : null)
  if (book != null && typeof book.bookKey === 'string' && book.bookKey !== '') {
    activity.book_key = book.bookKey
  }
  const rating = parseCmmRating(memo ? memo.rating : null)
  if (rating > 0) activity.rating = String(rating)
  // (ピースG0) OSM タグを JSON 文字列として送る。空オブジェクト・未定義・
  // 非オブジェクトは項目自体を送らない
  const tags = memo && memo.tags != null && typeof memo.tags === 'object' && !Array.isArray(memo.tags)
    ? memo.tags
    : null
  if (tags !== null && Object.keys(tags).length > 0) {
    activity.tags = JSON.stringify(tags)
  }
  const lat = finiteNumber(memo ? memo.lat : null)
  const lon = finiteNumber(memo ? memo.lon : null)
  if (lat !== null && lon !== null) {
    activity.latitude = lat
    activity.longitude = lon
  }
  return activity
}

/**
 * memoToActivity に送信元メモの bookId（localBookId）を付した Activity を作る。
 * (Issue #76 W3) 同期結果のエントリに保持して書き戻し先を特定するために使う。
 * API ペイロードには含めない（送信前に stripLocalBookId で除去する）。
 */
function memoActivity(memo, books) {
  return { ...memoToActivity(memo, books), localBookId: memo.bookId }
}

/**
 * (ピースG0) Activity の tags（JSON 文字列）をメモの tags オブジェクトへ解釈する。
 * - 項目が無い（undefined / null）: undefined を返す（パッチに含めない＝従来どおり）
 * - 文字列: JSON として解釈し、プレーンオブジェクトならそれを返す。
 *   不正な JSON・オブジェクト以外（配列・スカラー等）は空オブジェクト {}
 * - 文字列でない（オブジェクト等）: 空オブジェクト {}
 * 同期全体を失敗させない（例外を捕捉する）。
 */
export function parseCmmTags(value) {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') return {}
  try {
    const parsed = JSON.parse(value)
    if (parsed != null && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
  } catch {
    // 不正な JSON は空オブジェクト
  }
  return {}
}

/**
 * Activity 1 件をメモ更新用のパッチに変換する（memoToActivity の逆）。
 * 戻り値: { name, memo, rating, book, [tags] }
 * - name: 空・null のときは保存名センチネル「名称なし」
 * - rating: '1'..'5' を 1..5 の整数に（未設定は 0）
 * - book: ブック名（空・null は ''）
 * - tags: (ピースG0) 項目があるときだけ含む（parseCmmTags）。無い既存の投稿は
 *   パッチに tags を含めず、ローカル側の tags はそのまま維持する
 */
export function activityToMemoPatch(activity) {
  const a = activity && typeof activity === 'object' ? activity : {}
  const patch = {
    name: typeof a.name === 'string' && a.name !== '' ? a.name : NAME_SENTINEL,
    memo: a.memo == null ? '' : String(a.memo),
    rating: parseCmmRating(a.rating),
    book: typeof a.book === 'string' ? a.book : '',
  }
  const tags = parseCmmTags(a.tags)
  if (tags !== undefined) patch.tags = tags
  return patch
}

/* ---------------------------------------------------------------------------
 * API クライアント
 * ------------------------------------------------------------------------- */

function errorKindForStatus(status) {
  if (status === 401) return 'auth'
  if (status === 403) return 'permission'
  if (status === 422) return 'validation'
  return 'network'
}

/** CmmError（または未知のエラー）を result.errors 用の通常オブジェクトへ。 */
export function toErrorObject(err) {
  if (err instanceof CmmError) {
    return { kind: err.kind, status: err.status, code: err.code, message: err.message, details: err.details }
  }
  return { kind: 'network', status: null, code: null, message: String(err && err.message ? err.message : err), details: null }
}

function hasSession(session) {
  return typeof session?.userid === 'string' && session.userid.trim() !== ''
    && typeof session.writeBatch === 'function'
}

function asArray(value) {
  return Array.isArray(value) ? value : []
}

/** CMM 後端への HTTP リクエスト。非 2xx とネットワーク失敗で CmmError を投げる。 */
async function cmmRequest(path) {
  let res
  try {
    res = await fetch(`${CMM_BASE_URL}${path}`, { headers: { Accept: 'application/json' } })
  } catch (err) {
    throw new CmmError({ kind: 'network', message: `ネットワークエラー: ${err && err.message ? err.message : err}` })
  }
  const text = await res.text()
  let payload = null
  if (text) {
    try {
      payload = JSON.parse(text)
    } catch {
      payload = null
    }
  }
  if (!res.ok) {
    const code = payload && typeof payload.code === 'string' ? payload.code : null
    throw new CmmError({
      kind: errorKindForStatus(res.status),
      status: res.status,
      code,
      message: (payload && payload.message) || code || `HTTP ${res.status}`,
      details: payload && typeof payload === 'object' && payload.errors ? payload.errors : null,
    })
  }
  return payload
}

/**
 * リモートの Activity 一覧を取得する（認証不要）。
 * @param {{ since?: string|null, userid?: string|null, book?: string|null }} options
 *   since: 増分取得の境界（RFC3339・時区付き・境界値を含む）。
 *   null/空・解析不能なら全件取得。
 *   userid: 作成者（初回投稿者）のログイン用ユーザーIDで絞り込む
 *   （大文字・小文字は区別しない）。updated_since と併用できる。
 *   ユーザーID専用（メールアドレスには使えない）。
 *   book: 公開スクラップブック名で完全一致検索する。
 * @returns {Promise<Array>} Activity 配列（スキーマフィールドはトップレベルに展開）
 */
export async function fetchActivities({ since = null, userid = null, book = null, bookKey = null } = {}) {
  let sinceValue = typeof since === 'string' && since !== '' ? since : null
  if (sinceValue !== null && cmmToMs(sinceValue) === null) sinceValue = null
  const params = new URLSearchParams({ app: CMM_APP_KEY })
  if (sinceValue !== null) params.set('updated_since', sinceValue)
  if (typeof userid === 'string' && userid !== '') params.set('userid', userid)
  if (typeof book === 'string' && book !== '') params.set('filter[book]', book)
  if (typeof bookKey === 'string' && bookKey !== '') params.set('filter[book_key]', bookKey)
  const payload = await cmmRequest(`/api/activities.php?${params.toString()}`)
  if (!Array.isArray(payload)) {
    throw new CmmError({ kind: 'network', message: 'CMM 一覧の応答形式が不正です' })
  }
  return payload
}

/**
 * 変更（creates/updates/deletes）を一括送信する。
 * 1000 件を超える場合は分割して順次送信し、バッチごとに成功/失敗を区別して返す。
 * 認証・権限エラー（401/403）の後はその後のバッチを送らない。
 * created / updated / deleted はサーバーが適用した変更から構成する。
 * @returns {Promise<{created: Array, updated: Array, deleted: Array, errors: Array}>}
 */
export async function saveBatch({ books = [], creates = [], updates = [], deletes = [], deletedBookKeys = [] } = {}, session = null) {
  // (Issue #76 W3) localBookId は API ペイロードには含めない（送信前に除去）
  const createsList = asArray(creates).map((entry) => stripLocalBookId(entry))
  const updatesList = asArray(updates).map((entry) => stripLocalBookId(entry))
  const deletesList = asArray(deletes)
  const result = { created: [], updated: [], deleted: [], errors: [] }
  const total = createsList.length + updatesList.length + deletesList.length
  if (total === 0 && books.length === 0 && deletedBookKeys.length === 0) return result
  if (!hasSession(session)) {
    result.errors.push(toErrorObject(new CmmError({ kind: 'auth', message: 'OpenStreetMap ログインが必要です' })))
    return result
  }
  const chunks = chunkBatch(createsList, updatesList, deletesList)
  if (chunks.length === 0) chunks.push({ creates: [], updates: [], deletes: [] })
  for (const chunk of chunks) {
    try {
      // SQLite の upsert は移動先の行を作るので、同じ要求で移動元を取り下げる。
      const movedIds = chunk.updates.filter((entry) => entry.replaceBook).map((entry) => entry.id)
      const payload = await session.writeBatch({
        ...chunk,
        ...(books.length > 0 ? { books } : {}),
        ...(deletedBookKeys.length > 0 ? { deleted_books: deletedBookKeys } : {}),
        updates: chunk.updates.map(({ replaceBook, ...entry }) => entry),
        deletes: [...new Set([...chunk.deletes, ...movedIds])],
      })
      result.created.push(...asArray(payload && payload.created))
      result.updated.push(...asArray(payload && payload.updated))
      result.deleted.push(...asArray(payload?.deleted))
    } catch (err) {
      const e = err instanceof CmmError ? err : new CmmError({ kind: 'network', message: String(err && err.message ? err.message : err) })
      result.errors.push(toErrorObject(e))
      if (e.kind === 'auth' || e.kind === 'permission') break
    }
  }
  return result
}

/** 変更を 1000 件以下のバッチに分割する（creates/updates/deletes の順に並べる）。 */
function chunkBatch(creates, updates, deletes) {
  const flat = [
    ...creates.map((value) => ({ kind: 'create', value })),
    ...updates.map((value) => ({ kind: 'update', value })),
    ...deletes.map((value) => ({ kind: 'delete', value })),
  ]
  const chunks = []
  for (let i = 0; i < flat.length; i += CMM_MAX_BATCH_CHANGES) {
    const slice = flat.slice(i, i + CMM_MAX_BATCH_CHANGES)
    chunks.push({
      creates: slice.filter((c) => c.kind === 'create').map((c) => c.value),
      updates: slice.filter((c) => c.kind === 'update').map((c) => c.value),
      deletes: slice.filter((c) => c.kind === 'delete').map((c) => c.value),
    })
  }
  return chunks
}

/* ---------------------------------------------------------------------------
 * 同期オーケストレーション
 * ------------------------------------------------------------------------- */

export function isSyncableMemo(memo) {
  // (local-facilities-public) 手動追加施設（type 'local'、文字列 UUID）も同期対象。
  // バックエンドは osmid 'local/<UUID>' を受け取る（サーバー側の手動追加施設保存）。
  // OSM 施設は従来どおり数値 id（node/way/relation）のみを同期する。
  if (isLocalFacility(memo)) return true
  return (
    memo != null &&
    typeof memo === 'object' &&
    typeof memo.type === 'string' &&
    typeof memo.id === 'number' &&
    Number.isFinite(memo.id)
  )
}

/** 同期経路で受け付ける OSM osmid の型（'local/' はローカル施設なので含めない） */
const SYNC_OSM_TYPES = new Set(['node', 'way', 'relation'])

/**
 * 'node/123' 形式の OSM osmid を { type, id } に分解する。
 * OSM 型でなければ（'local/...' など）または ID が正の整数でなければ null。
 */
function parseSyncOsmId(osmid) {
  if (typeof osmid !== 'string') return null
  const slash = osmid.indexOf('/')
  if (slash <= 0 || slash === osmid.length - 1) return null
  const type = osmid.slice(0, slash)
  if (!SYNC_OSM_TYPES.has(type)) return null
  const idPart = osmid.slice(slash + 1)
  if (!/^[1-9][0-9]*$/.test(idPart)) return null
  return { type, id: idPart }
}

/**
 * サーバー側（または他の端末）で osmid が OSM ID に切り替わったローカル施設の
 * 付け替え（migrate-local）エントリを生成する。
 * type/id 以外の項目はリモートの内容を使う（座標はリモートに無い場合ローカルを維持）。
 */
function localMigrationEntry(memo, activity, tid, books) {
  const patch = activityToMemoPatch(activity)
  const entry = {
    type: 'migrate-local',
    uuid: memo.id,
    localKey: memochoKeyOf(memo),
    osmType: tid.type,
    osmId: tid.id,
    key: `${tid.type}/${tid.id}`,
    cmmId: activity.id,
    cmmUpdatedAt: cmmUpdatedAtOf(activity, Date.now()),
    name: patch.name,
    memo: patch.memo,
    rating: patch.rating,
    bookId: memo.bookId,
    bookName: patch.book,
  }
  if (patch.tags !== undefined) entry.tags = patch.tags
  const lat = finiteNumber(activity.latitude)
  const lon = finiteNumber(activity.longitude)
  if (lat !== null) entry.lat = lat
  if (lon !== null) entry.lon = lon
  return entry
}

function isDeleted(memo) {
  return typeof memo.deletedAt === 'string' && memo.deletedAt !== ''
}

function findBook(books, bookId) {
  const id = normalizeBookId(bookId)
  const list = Array.isArray(books) ? books : []
  return list.find((book) => book != null && book.id === id) ?? null
}

function isPublicBook(book) {
  return book != null && book.public === true
}

/**
 * Activity の book_key / book（ブック名）をローカルブックへ解決する。
 *
 * 優先順:
 *  1. book_key がローカルブックと一致する → そのブック。リモートの名前がローカル名と
 *     違う場合は「冊子の名前変更が届いた」とし、エントリに改名情報（renameBookName）を付ける。
 *     book_key は一意なので保留（ambiguous）にしない。
 *  2. book_key は一致しないが、名前の一致するブックがある → そのブック。リモートの
 *     book_key をそのブックに引き継ぐ（inheritBookKey）。同名が複数ある場合は推測せず
 *     保留（ambiguous）に保持（既存の Issue #76 ガード）。
 *  3. どちらも一致しない → 新規作成（createBook: true）。リモートの book_key と名前を持たせる
 *     （inheritBookKey にリモートの book_key を付ける）。
 * @returns {{ bookId: string|null, createBook: boolean, ambiguous: boolean, renameBookName: string|null, inheritBookKey: string|null }}
 */
function resolveRemoteBook(bookName, bookKey, books) {
  const name = typeof bookName === 'string' ? bookName : ''
  const key = typeof bookKey === 'string' ? bookKey : ''
  const list = Array.isArray(books) ? books : []

  // 1. book_key の一致（一意なので保留にしない）
  if (key !== '') {
    const byKey = list.find((book) => book != null && book.bookKey === key)
    if (byKey != null) {
      const renameBookName = byKey.name !== name && name !== '' ? name : null
      return { bookId: byKey.id, createBook: false, ambiguous: false, renameBookName, inheritBookKey: null }
    }
  }

  // 名前は空ならデフォルトブック
  if (name === '') {
    return { bookId: DEFAULT_BOOK_ID, createBook: false, ambiguous: false, renameBookName: null, inheritBookKey: null }
  }

  // 2. 名の一致（同名が複数ある場合は保留に保持）
  const matches = list.filter((book) => book != null && book.name === name)
  if (matches.length === 0) {
    // 3. 一致しない → 新規作成（リモートの book_key を引き継ぐ）
    return { bookId: null, createBook: true, ambiguous: false, renameBookName: null, inheritBookKey: key || null }
  }
  if (matches.length === 1) {
    // book_key は一致しないが名前一致 → リモートの book_key を引き継ぐ
    const inheritBookKey = key !== '' ? key : null
    return { bookId: matches[0].id, createBook: false, ambiguous: false, renameBookName: null, inheritBookKey }
  }
  // (Issue #76) 同名のブックが複数ある場合は先頭を推測で選ばず、曖昧（ambiguous）として返す
  return { bookId: null, createBook: false, ambiguous: true, renameBookName: null, inheritBookKey: null }
}

/**
 * 対応した Activity とメモの内容を比較して取るべき行動を返す。
 * 'import'（リモートが新しい）/ 'update'（ローカルが新しい・異なる）/ 'none'。
 */
function pairAction(memo, activity, books) {
  const remoteMs = cmmToMs(activity.updated_at)
  const localMs = cmmToMs(memo.cmmUpdatedAt)
  if ((remoteMs ?? -Infinity) > (localMs ?? -Infinity)) return 'import'
  return memoContentDiffers(memo, activity, books) ? 'update' : 'none'
}

/** メモと Activity の内容（name/memo/rating/book/book_key/座標）に差があるかを判定する。 */
function memoContentDiffers(memo, activity, books) {
  const patch = activityToMemoPatch(activity)
  if (patch.name !== cmmNameOf(memo)) return true
  const localMemo = memo.memo == null ? '' : String(memo.memo)
  if (patch.memo !== localMemo) return true
  if (patch.rating !== parseCmmRating(memo.rating)) return true
  if (patch.book !== bookNameOf(books, memo.bookId)) return true
  const aLat = finiteNumber(activity.latitude)
  const aLon = finiteNumber(activity.longitude)
  const mLat = finiteNumber(memo.lat)
  const mLon = finiteNumber(memo.lon)
  if (aLat !== mLat || aLon !== mLon) return true
  // book_key の補完: ローカルブックに bookKey があり、Activity 側の book_key が
  // それと異なる（未設定を含む）場合は差分ありとする。公開地図は book_key で
  // 絞り込むため、book_key 導入前に登録された投稿は、この更新で補完しないと
  // 地図に表示されない。
  const book = findBook(books, memo.bookId)
  if (book != null && typeof book.bookKey === 'string' && book.bookKey !== '') {
    const remoteKey = typeof activity.book_key === 'string' ? activity.book_key : ''
    if (remoteKey !== book.bookKey) return true
  }
  return false
}

function withId(activity, id) {
  return { ...activity, id }
}

function cmmUpdatedAtOf(activity, fallbackMs) {
  const ms = cmmToMs(activity.updated_at)
  return cmmToRfc3339Z(ms !== null ? ms : fallbackMs)
}

/** 既存メモのリモート値取り込み（update-memo）エントリを生成する。 */
function memoImportEntry(memo, activity, books) {
  const patch = activityToMemoPatch(activity)
  const book = resolveRemoteBook(patch.book, activity.book_key, books)
  const entry = {
    type: 'update-memo',
    key: memochoKeyOf(memo),
    cmmId: activity.id,
    cmmUpdatedAt: cmmUpdatedAtOf(activity, Date.now()),
    name: patch.name,
    memo: patch.memo,
    rating: patch.rating,
    bookName: patch.book,
    // (Issue #76) 同名のブックが複数ある場合は先頭を推測で選ばない:
    // このエントリはこのメモ自身への更新なので、メモの所属 bookId が書き戻し先
    bookId: book.ambiguous ? memo.bookId : book.bookId,
    createBook: book.createBook,
  }
  // リネーム・bookKey引き継ぎは必要な場合だけエントリに含める（無い場合はキー自体を出さない）
  if (book.renameBookName != null) entry.renameBookName = book.renameBookName
  if (book.inheritBookKey != null) entry.inheritBookKey = book.inheritBookKey
  // (ピースG0) tags 項目がある Activity だけ tags をエントリに含める。
  // 無い場合はキー自体を出さず、ローカル側の tags を維持する
  if (patch.tags !== undefined) entry.tags = patch.tags
  return entry
}

/** リモートにだけ存在する Activity の新規メモ（new-memo）エントリを生成する。 */
function newMemoEntry(activity, books) {
  const patch = activityToMemoPatch(activity)
  const book = resolveRemoteBook(patch.book, activity.book_key, books)
  const entry = {
    type: 'new-memo',
    key: typeof activity.osmid === 'string' ? activity.osmid : '',
    cmmId: activity.id,
    cmmUpdatedAt: cmmUpdatedAtOf(activity, Date.now()),
    name: patch.name,
    memo: patch.memo,
    rating: patch.rating,
    bookName: patch.book,
    bookId: book.bookId,
    createBook: book.createBook,
    lat: finiteNumber(activity.latitude),
    lon: finiteNumber(activity.longitude),
    // (ピースG0) tags: 解釈できたオブジェクトをそのまま持つ。項目が無い
    // 既存の投稿は null（スナップショット側で従来どおり tags: null）
    tags: patch.tags ?? null,
  }
  // リネーム・bookKey引き継ぎは必要な場合だけエントリに含める（無い場合はキー自体を出さない）
  if (book.renameBookName != null) entry.renameBookName = book.renameBookName
  if (book.inheritBookKey != null) entry.inheritBookKey = book.inheritBookKey
  return entry
}

/**
 * Activity から localBookId プロパティだけを除去した shallow コピーを返す。
 * (Issue #76 W3) API ペイロードには localBookId を含めないための補助。
 */
function stripLocalBookId(entry) {
  if (entry == null || typeof entry !== 'object') return entry
  const { localBookId, ...rest } = entry
  return rest
}

/**
 * server 応答の created / updated エントリに、送信元ローカルメモの bookId（localBookId）を
 * 付与する。既存行の更新は ID、作成と冊子移動は osmid と冊子キーで対応付ける。
 * 冊子キーがない従来形式は冊子名を使う。
 */
function attachLocalBookId(serverEntries, localCreates, localUpdates) {
  const bookIdById = new Map()
  for (const entry of localUpdates ?? []) {
    if (entry != null && typeof entry.id === 'string' && entry.id !== '') {
      bookIdById.set(entry.id, entry.localBookId)
    }
  }
  const bookIdByKey = new Map()
  for (const entry of [...(localCreates ?? []), ...(localUpdates ?? [])]) {
    const key = JSON.stringify([entry.osmid, entry.book_key ?? entry.book])
    if (!bookIdByKey.has(key)) bookIdByKey.set(key, [])
    bookIdByKey.get(key).push(entry.localBookId)
  }
  const usedByKey = new Map()
  return (serverEntries ?? []).map((entry) => {
    if (entry == null || typeof entry !== 'object') return entry
    let bookId = null
    if (typeof entry.id === 'string' && entry.id !== '' && bookIdById.has(entry.id)) {
      bookId = bookIdById.get(entry.id)
    } else if (typeof entry.osmid === 'string' && entry.osmid !== '') {
      const key = JSON.stringify([entry.osmid, entry.book_key ?? entry.book])
      const list = bookIdByKey.get(key)
      if (list != null && list.length > 0) {
        const index = usedByKey.get(key) ?? 0
        usedByKey.set(key, index + 1)
        bookId = list[index]
      }
    }
    return bookId != null ? { ...entry, localBookId: bookId } : entry
  })
}

/**
 * Activity 一覧を index する（cmmId → Activity、osmid → Activity 配列、最新 updated_at）。
 */
function indexActivities(list) {
  const remoteById = new Map()
  const remoteByOsmid = new Map()
  let maxRemoteMs = null
  for (const activity of list) {
    if (activity == null || typeof activity !== 'object') continue
    if (typeof activity.id === 'string' && activity.id !== '') remoteById.set(activity.id, activity)
    const osmid = typeof activity.osmid === 'string' ? activity.osmid : ''
    if (osmid !== '') {
      // (Issue #76 V4) 同じ osmid が複数の冊子に存在し得るため、Activity を配列で保持する。
      if (!remoteByOsmid.has(osmid)) remoteByOsmid.set(osmid, [])
      remoteByOsmid.get(osmid).push(activity)
    }
    const ms = cmmToMs(activity.updated_at)
    if (ms !== null && (maxRemoteMs === null || ms > maxRemoteMs)) maxRemoteMs = ms
  }
  return { remoteById, remoteByOsmid, maxRemoteMs }
}

/**
 * Bearer で取得した全件スナップショットから同期差分を計画する。
 * 旧投稿 ID が見つからない場合は冊子と osmid で再リンクする。
 */
export async function syncMemos({ memos = [], books = [], tombstones = [], deletedBookKeys = [], session = null } = {}) {
  const result = { created: [], updated: [], deleted: [], imported: [], importedBooks: [],
    migrated: [], errors: [], unresolved: 0, lastSyncAt: null }

  if (!hasSession(session) || typeof session.readSnapshot !== 'function') {
    result.errors.push(toErrorObject(new CmmError({ kind: 'auth', message: 'OpenStreetMap ログインが必要です' })))
    return result
  }

  let snapshot
  try {
    snapshot = await session.readSnapshot()
  } catch (err) {
    result.errors.push(toErrorObject(err))
    return result
  }
  result.accountVerified = true
  if (deletedBookKeys.length > 0 && !Array.isArray(snapshot.deletedBookKeys)) {
    result.errors.push(toErrorObject(new CmmError({ message: '同期サーバーが冊子の削除に対応していません。' })))
    return result
  }
  const confirmed = asArray(snapshot.deletedBookKeys)
  const deletedKeys = new Set([...deletedBookKeys, ...confirmed])
  const pending = deletedBookKeys.filter((key) => !confirmed.includes(key))
  if (confirmed.length > 0) result.deletedBookKeys = confirmed
  const deletedLocalIds = new Set(books.filter((book) => deletedKeys.has(book.bookKey)).map((book) => book.id))
  books = books.filter((book) => !deletedLocalIds.has(book.id))
  memos = asArray(memos).filter((memo) => !deletedLocalIds.has(memo?.bookId))
  const activeRemoteBooks = snapshot.books.filter((book) => !deletedKeys.has(book.book_key))
  const remote = snapshot.activities.filter((memo) => !deletedKeys.has(memo?.book_key))
  const idx = indexActivities(remote)
  const remoteBooks = new Map(activeRemoteBooks.map((book) => [book.book_key, book]))
  const localBooksByKey = new Map(books.filter((book) => book.bookKey).map((book) => [book.bookKey, book]))
  const claimedBookIds = new Set(books.filter((book) => remoteBooks.has(book.bookKey)).map((book) => book.id))
  for (const book of activeRemoteBooks) {
    const matches = books.filter((local) => local.name === book.name)
    const uniqueName = activeRemoteBooks.filter((other) => other.name === book.name).length === 1
    const keyed = localBooksByKey.get(book.book_key)
    const named = uniqueName && matches.length === 1 && !claimedBookIds.has(matches[0].id) ? matches[0] : null
    const remotePublic = book.is_public === 1
    const emptyDefault = named?.id === DEFAULT_BOOK_ID
      && !memos.some((memo) => memo && normalizeBookId(memo.bookId) === DEFAULT_BOOK_ID)
    const local = keyed ?? (named && (emptyDefault || isPublicBook(named) === remotePublic) ? named : null)
    if (!local && matches.length > 1 && !matches.every((item) => claimedBookIds.has(item.id))) continue
    if (local) claimedBookIds.add(local.id)
    const remoteDescription = book.description ?? ''
    const locallyEdited = local?.description !== undefined && local.description !== local.cmmDescription
    // 初回はどちらかで非公開の冊子を自動で公開しない。
    const locallyEditedPublic = local && !emptyDefault && (local.cmmPublic === undefined
      ? !local.public && remotePublic
      : local.public !== local.cmmPublic)
    result.importedBooks.push({
      id: local?.id,
      bookKey: book.book_key,
      name: book.name,
      description: locallyEdited ? local.description : remoteDescription,
      cmmDescription: remoteDescription,
      ...mergeBookTheme(local, book),
      public: locallyEditedPublic ? local.public === true : remotePublic,
      cmmPublic: remotePublic,
    })
  }
  const newBookKeys = new Set(result.importedBooks.filter((book) => !book.id).map((book) => book.bookKey))
  const importsById = new Map(result.importedBooks.filter((book) => book.id).map((book) => [book.id, book]))
  books = books.map((book) => {
    const imported = importsById.get(book.id)
    return imported ? { ...book, bookKey: imported.bookKey, description: imported.description, theme: imported.theme ?? book.theme, public: imported.public } : book
  })

  const validMemos = (Array.isArray(memos) ? memos : []).filter(isSyncableMemo)
  const memosByOsmid = new Map()
  for (const memo of validMemos) {
    const key = memochoKeyOf(memo)
    // (Issue #76 V4) 同じ osmid が複数の冊子に存在し得るため、メモを配列で保持する。
    if (!memosByOsmid.has(key)) memosByOsmid.set(key, [])
    memosByOsmid.get(key).push(memo)
  }

  // 削除セット: トンブストーン ＋ 非公開ブック/ごみ箱の cmmId 付きメモ
  const deleteSet = new Set()
  for (const t of Array.isArray(tombstones) ? tombstones : []) {
    if (isValidCmmId(t)) deleteSet.add(t)
  }
  for (const memo of validMemos) {
    if (!isValidCmmId(memo.cmmId)) continue
    const shared = !isDeleted(memo) && isPublicBook(findBook(books, memo.bookId))
    const remoteBook = remoteBooks.get(idx.remoteById.get(memo.cmmId)?.book_key)
    if (!shared && (isDeleted(memo) || remoteBook?.is_public !== 0)) deleteSet.add(memo.cmmId)
  }
  const creates = []
  const updates = []
  const matchedActivityIds = new Set()

  for (const memo of validMemos) {
    if (isDeleted(memo)) continue
    const book = findBook(books, memo.bookId)
    const byId = deleteSet.has(memo.cmmId) ? null : idx.remoteById.get(memo.cmmId)
    if (!isPublicBook(book)) {
      if (byId && !matchedActivityIds.has(byId.id) && pairAction(memo, byId, books) === 'import') {
        matchedActivityIds.add(byId.id)
        result.imported.push(memoImportEntry(memo, byId, books))
      }
      continue
    }

    let paired = byId
    if ((byId && matchedActivityIds.has(byId.id)) || deleteSet.has(memo.cmmId)) {
      creates.push(memoActivity(memo, books))
      continue
    }
    if (!paired) {
      const candidates = (idx.remoteByOsmid.get(memochoKeyOf(memo)) ?? [])
        .filter((activity) => !deleteSet.has(activity.id) && !matchedActivityIds.has(activity.id))
      const exact = candidates.filter((activity) => remoteBooks.has(book?.bookKey)
        && activity.book_key === book.bookKey)
      const byBook = exact.length > 0 ? exact : candidates.filter((activity) =>
        activity.book === bookNameOf(books, memo.bookId) && !newBookKeys.has(activity.book_key)
        && !(remoteBooks.has(activity.book_key) && localBooksByKey.has(activity.book_key)))
      if (byBook.length === 1) {
        paired = byBook[0]
      } else if (byBook.length > 1) {
        const sameContent = byBook.filter((activity) => !memoContentDiffers(memo, activity, books))
        if (sameContent.length !== 1) {
          result.unresolved += 1
          continue
        }
        paired = sameContent[0]
      }
    }
    if (!paired) {
      creates.push(memoActivity(memo, books))
      continue
    }

    matchedActivityIds.add(paired.id)
    // (local-facilities-public) サーバー側（または他の端末）で osmid が OSM ID に
    // 切り替わった手動追加施設 → ローカルを OSM ID へ付け替える。
    // update/create を送らない（local/<UUID> へ戻って二重表示の原因になるため）。
    if (isLocalFacility(memo)) {
      const tid = parseSyncOsmId(typeof paired.osmid === 'string' ? paired.osmid : '')
      if (tid != null) {
        result.migrated.push(localMigrationEntry(memo, paired, tid, books))
        continue
      }
    }
    const replaceBook = book?.bookKey && remoteBooks.has(paired.book_key) && paired.book_key !== book.bookKey
    const action = replaceBook ? 'update' : pairAction(memo, paired, books)
    if (action === 'import' || (action === 'none' && memo.cmmId !== paired.id)) {
      result.imported.push(memoImportEntry(memo, paired, books))
    } else if (action === 'update') {
      updates.push({ ...withId(memoActivity(memo, books), paired.id), ...(replaceBook ? { replaceBook } : {}) })
    }
  }

  // ② 取り込み: リモートにだけ存在する Activity を新規メモとして返す
  for (const activity of remote) {
    if (activity == null || typeof activity !== 'object') continue
    if (typeof activity.id !== 'string' || activity.id === '') continue
    if (matchedActivityIds.has(activity.id)) continue
    if (deleteSet.has(activity.id)) continue
    const osmid = typeof activity.osmid === 'string' ? activity.osmid : ''
    // (local-facilities-public) ローカル施設（osmid = 'local/...'）も通常どおり
    // 新規メモとして取り込む（addImportedMemo が 'local/<uuid>' キーに対応）。
    if (newBookKeys.has(activity.book_key)) {
      result.imported.push({
        ...newMemoEntry(activity, []),
        bookId: null,
        createBook: true,
        inheritBookKey: activity.book_key,
        bookFromSnapshot: true,
      })
      continue
    }
    // ローカルに同じ osmid のメモ（非公開/ごみ箱含む）が在る場合は対応済み・
    // 非同期対象なので、取り込まない。
    // (Issue #76 V4) 冊子単位：同じ osmid でも冊子が違えば別登録として取り込む。
    if (osmid !== '') {
      const localMemos = memosByOsmid.get(osmid) ?? []
      const bookResolution = resolveRemoteBook(activity.book, activity.book_key, books)
      let skipImport = false
      if (bookResolution.ambiguous) {
        // (Issue #76) 同名のブックが複数ある場合は先頭を推測で選ばない。
        // 同じ osmid のローカルメモが同名ブックにあれば対応付け段階で処理済み（または保留）なので
        // 取り込まない。無い場合は取り込み先が特定できないため、取り込みをスキップして保留として数える。
        const inSameNameBook = localMemos.some((memo) => bookNameOf(books, memo.bookId) === activity.book)
        if (!inSameNameBook) result.unresolved += 1
        skipImport = true
      } else {
        const activityBookId = bookResolution.bookId
        skipImport = activityBookId !== null && localMemos.some((memo) => normalizeBookId(memo.bookId) === activityBookId)
      }
      if (skipImport) continue
    }
    result.imported.push(newMemoEntry(activity, books))
  }

  const renamedBooks = new Map(result.imported.filter((entry) => entry.renameBookName)
    .map((entry) => [entry.bookId, entry.renameBookName]))
  const bookChanges = books.filter((book) => book.bookKey).map((book) => ({
    book_key: book.bookKey,
    name: renamedBooks.get(book.id) ?? book.name,
    description: book.description ?? '',
    ...(book.theme != null && { theme: bookTheme(book.theme) }),
    is_public: book.public === true,
  })).filter((book) => {
    const remoteBook = remoteBooks.get(book.book_key)
    return !remoteBook || book.name !== remoteBook.name || book.description !== (remoteBook.description ?? '')
      || (remoteBook.theme != null && bookTheme(book.theme) !== bookTheme(remoteBook.theme))
      || book.is_public !== (remoteBook.is_public === 1)
  })
  const deletes = [...deleteSet].filter((id) => idx.remoteById.has(id))
  if (bookChanges.length || creates.length || updates.length || deletes.length || pending.length) {
    const batch = await saveBatch({ books: bookChanges, creates, updates, deletes, deletedBookKeys: pending }, session)
    // (Issue #76 W3) server 応答のエントリに送信元メモの bookId（localBookId）を
    // 付与する（API ペイロードには含めない。送信前に stripLocalBookId で除去済み）
    result.created.push(...attachLocalBookId(batch.created, creates, updates))
    result.updated.push(...attachLocalBookId(batch.updated, creates, updates))
    result.deleted.push(...batch.deleted)
    result.errors.push(...batch.errors)
  }

  // ⑥ 次の同期境界（取得済み Activity の最新 updated_at、無ければ現在時刻）
  if (result.errors.length === 0) {
    for (const book of result.importedBooks) {
      if (book.theme != null) book.cmmTheme = book.theme
      book.cmmDescription = book.description
      book.cmmPublic = book.public
    }
    result.lastSyncAt = cmmToRfc3339Z(idx.maxRemoteMs ?? Date.now())
  }
  return result
}
