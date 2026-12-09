/**
 * CMM（community_mapmaker）同期エンジン。
 *
 * まちメモ帳のアイテムと、community_mapmaker 後端の Activity を同期する
 * 純粋なエンジン層。UI や localStorage への lastSyncAt 保存は行わない
 *（呼び出し側が result.lastSyncAt を保存する）。
 *
 * 後端: https://cmapmaker.openacrossbase.net（community_mapmaker_backend）
 * アプリキー: machi-scrapbook（スキーマ: name / memo / rating / book / tags）
 * - tags: OSM タグの JSON 文字列（(ピースG0)）。空・未定義なら項目を送らない
 *
 * 構成:
 *  - API クライアント: fetchActivities（一覧取得・認証不要）/
 *    saveBatch（一括書き込み・OSM 認証済みセッション）
 *  - 変換: memoToActivity（メモ → Activity 値）/
 *    activityToMemoPatch（Activity → メモ更新パッチ）
 *  - syncMemos: ①取得 → ②取り込み → ③作成/更新 → ④削除 → ⑤書き込み → ⑥結果返却
 *
 * 同期ルール（syncMemos）:
 *  - 同期対象は「公開ブックに属するアクティブなメモ」のみ。
 *  - （Issue #77）ローカル施設（type 'local'）は同期対象から除外する（作成・更新・削除の
 *    いずれのバッチにも含めない）。すでに cmmId を持つローカル施設のリモートコピーは
 *    削除候補にして取り下げる。除外された施設の案内表示用の表示名を result.excludedLocal に含む。
 *  - 対応付けは cmmId が優先。cmmId が無いメモは osmid（= メモの key）で
 *    取得した Activity と対応付ける。
 *  - （マルチユーザー対応・所有の基準は「作成者」）
 *    認証済みの公開ユーザーIDを userid に指定し、作成者で絞り込む。
 *  - 削除候補はローカル由来のみ（トンブストーン＋公開ブックから外れた
 *    cmmId 付きメモ）。取得できなかった他人の投稿は削除対象にしない。
 *  - 取り込み（imported）: リモート側の updated_at が新しい場合、または
 *    リモートにだけ存在する Activity を、ローカルメモの更新・新規メモとして返す。
 *    リモートの book（ブック名）がローカルに無い場合は createBook: true で
 *    「同名のブックを新規作成し公開にする」旨を伝える。
 *  - 作成（created）: cmmId 無しでリモートにも対応 Activity の無い公開メモ。
 *  - 更新（updated）: cmmId ありでローカル内容がリモートと異なる公開メモ。
 *    増分取得でリモート記録が見えない場合（最後に同期してから変更が無い）は
 *    比較できないため、ローカル内容を送る（冪等的・安全側）。
 *  - 削除（deleted）: トンブストーン、非公開ブックへ移動した cmmId 付きメモ、
 *    ごみ箱に入った cmmId 付きメモ。
 *  - バッチが 1000 件を超える場合は分割送信し、バッチごとに成功/失敗を
 *    区別して返す（成功済みの部分を失わない。認証/権限エラーでその後は中断）。
 */

import { bookNameOf, DEFAULT_BOOK_ID, normalizeBookId } from './scrapbooks.js'
import { memochoKeyOf, isLocalFacility } from './memocho.js'
import { isValidCmmId } from './cmmTombstones.js'
import { facilityName } from './facilityLabels.js'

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
  return typeof session?.userid === 'string' && session.userid !== '' && !session.userid.includes('@')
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
 * created/updated はサーバー応答の Activity 記録、deleted は要求した ID 配列
 *（バッチ成功=全て適用）を返す。
 * @returns {Promise<{created: Array, updated: Array, deleted: Array, errors: Array}>}
 */
export async function saveBatch({ creates = [], updates = [], deletes = [] } = {}, session = null) {
  // (Issue #76 W3) localBookId は API ペイロードには含めない（送信前に除去）
  const createsList = asArray(creates).map((entry) => stripLocalBookId(entry))
  const updatesList = asArray(updates).map((entry) => stripLocalBookId(entry))
  const deletesList = asArray(deletes)
  const result = { created: [], updated: [], deleted: [], errors: [] }
  const total = createsList.length + updatesList.length + deletesList.length
  if (total === 0) return result
  if (!hasSession(session)) {
    result.errors.push(toErrorObject(new CmmError({ kind: 'auth', message: 'OpenStreetMap ログインが必要です' })))
    return result
  }
  for (const chunk of chunkBatch(createsList, updatesList, deletesList)) {
    try {
      const payload = await session.writeBatch(chunk)
      result.created.push(...asArray(payload && payload.created))
      result.updated.push(...asArray(payload && payload.updated))
      // バッチは全か無かのトランザクションなので、成功すれば要求した削除 ID が
      // 全て適用されている（サーバー応答の echo に依存しない）
      result.deleted.push(...chunk.deletes)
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
  // (Issue #77) ローカル施設（type 'local'、文字列 UUID）は CMM 同期の対象外。
  // バックエンドの osmid 検証は node/way/relation のみなので、ローカル施設は作成・更新・削除の
  // いずれのバッチにも含めない。OSM 施設（数値 id）のみを従来どおり同期する。
  return (
    memo != null &&
    typeof memo === 'object' &&
    typeof memo.type === 'string' &&
    typeof memo.id === 'number' &&
    Number.isFinite(memo.id)
  )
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
 * 付与する。
 * (Issue #76 W3) server 応答のエントリは localBookId を持たないため、送信したローカル側
 * エントリとの一致で付与する。updated は id で、created は (osmid, book) で一致
 * （同一キーの複数件は送信順で対応付ける）。
 */
function attachLocalBookId(serverEntries, localCreates, localUpdates) {
  const bookIdById = new Map()
  for (const entry of localUpdates ?? []) {
    if (entry != null && typeof entry.id === 'string' && entry.id !== '') {
      bookIdById.set(entry.id, entry.localBookId)
    }
  }
  const bookIdByKey = new Map()
  for (const entry of localCreates ?? []) {
    const key = `${entry.osmid ?? ''}::${entry.book ?? ''}`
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
      const key = `${entry.osmid}::${entry.book ?? ''}`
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
 * 取得セットが「全件」か「増分」かは表さないので、実在判定は呼び出し側で verified フラグを持つこと。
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
 * まちメモ帳と CMM の同期を実行する。入力を変更せず（mutate せず）、
 * ローカル側に適用すべき変更（imported）とリモートへの書き込み結果
 * （created/updated/deleted）を返す。localStorage には触れない。
 *
 * @param {Object} options
 * @param {Array}  options.memos        メモ帳アイテム配列（ごみ箱分を含む）
 * @param {Array}  options.books        スクラップブック配列（public フィールド付き）
 * @param {Array}  options.tombstones   トンブストーンの cmmId 配列
 * @param {{userid:string,writeBatch:Function}|null} options.session
 * @param {string|null} options.lastSyncAt  前回の同期境界（RFC3339）。null で全件取得。
 * @returns {Promise<{created:Array,updated:Array,deleted:Array,imported:Array,errors:Array,unresolved:number,lastSyncAt:(string|null)}>}
 *   lastSyncAt が null のときは「変更しない」意味（取得失敗など）。
 *   unresolved は、同名冊子の曖昧さで対応付けも新規作成もできないメモ・取り込み
 *   活動の件数（対応付けも取り込みもせず保留する）。
 *
 * 死んだIDガード（2026-12-08 障害対応）: サーバーに存在しない投稿ID（activity_key）
 * への更新・削除を送ると、サーバー側一括保存全体が 403 でロールバックするため、
 * 実在確認なしに死んだIDを送らない。
 * - 実在しない判定は「自分の投稿の全件取得（since なし）」に対してのみ行う。
 *   増分取得セットに無いことは存在しない証拠にならない。
 * - 計画上の更新・削除に取得セット外 ID が含まれ、かつ今回の同期で全件取得が
 *   行われていない場合、全件取得し直して計画を組み直す。
 * - 全件セットにも無い ID: 削除は送らない（数えない）。更新は osmid＋冊子で
 *   再リンク（Issue #76 の曖昧性ルールに従う）して試み、先が無ければ新規作成
 *   として送る（返ってきた新しい cmmId が従来通り書き戻される）。
 * - 全件取得の失敗時は推測で何も落とさず、従来どおり元の計画をそのまま送る。
 * - 疑わしい ID が無い通常の増分同期では全件取得を行わない。
 */
export async function syncMemos({ memos = [], books = [], tombstones = [], session = null, lastSyncAt = null } = {}) {
  const result = { created: [], updated: [], deleted: [], imported: [], errors: [], unresolved: 0, lastSyncAt: null }
  // (Issue #77) 除外したローカル施設（公開ブックに属するアクティブなローカル施設）の表示名。
  // 送信する変更が無くても表示される情報表示用のリスト（UI は CmmSyncResultPanel で表示）
  result.excludedLocal = (Array.isArray(memos) ? memos : [])
    .filter((memo) => isLocalFacility(memo) && !isDeleted(memo) && isPublicBook(findBook(books, memo.bookId)))
    .map((memo) => facilityName(memo, '（名称無し）'))

  if (!hasSession(session)) {
    result.errors.push(toErrorObject(new CmmError({ kind: 'auth', message: 'OpenStreetMap ログインが必要です' })))
    return result
  }

  // 作成者の公開ユーザーIDで絞り込む。最終編集者が別人でも対象に含める。
  let remote
  try {
    remote = await fetchActivities({ since: lastSyncAt, userid: session.userid })
  } catch (err) {
    result.errors.push(toErrorObject(err))
    return result
  }
  // 死んだIDガード: 取得が「全件」だったか（lastSyncAt が null / 解析不能なら全件取得）。
  // 全件取得済みなら取得セット外 ID は「サーバーに存在しない」ことを意味する。
  const incremental = typeof lastSyncAt === 'string' && lastSyncAt !== '' && cmmToMs(lastSyncAt) !== null
  let verified = !incremental
  let idx = indexActivities(remote)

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
    if (!shared) deleteSet.add(memo.cmmId)
  }
  // (Issue #77) ローカル施設は通常削除ロジックの対象にしない（同期対象外）。
  // ただし、第1段階-6 ですでに送信済み（cmmId あり）のローカル施設は、リモート側コピーが
  // 残り続かないよう、既存の削除（deleteSet）の流れで取り下げる。
  for (const memo of (Array.isArray(memos) ? memos : [])) {
    if (!isLocalFacility(memo)) continue
    if (isValidCmmId(memo.cmmId)) deleteSet.add(memo.cmmId)
  }

  // ②③④ 与えられた取得セット（remoteList）と index（remoteIdx）から
  //  作成/更新/取り込みの計画を組み立てる。死んだIDガードのため、全件取得後の
  // 再計画でこの関数を 2 回呼ぶ可能性がある（結果は上書きで使う）。
  const planChanges = (remoteList, remoteIdx, isVerified) => {
    const planCreates = []
    const planUpdates = []
    const planImported = []
    let planUnresolved = 0
    const matchedActivityIds = new Set()

    for (const memo of validMemos) {
      if (isDeleted(memo)) continue
      if (!isPublicBook(findBook(books, memo.bookId))) continue

      // cmmId が削除セットに入っている（トンブストーン済み、または非同期メモが
      // 所有している）場合は stale 扱い → 新規作成に降格する
      if (isValidCmmId(memo.cmmId) && deleteSet.has(memo.cmmId)) {
        planCreates.push(memoActivity(memo, books))
        continue
      }

      // 対応付け: cmmId 優先、次いで osmid。
      // 既に別のメモが対応付け済みの Activity には対応付けない（先着順）。
      let paired = null
      if (isValidCmmId(memo.cmmId)) {
        const byId = remoteIdx.remoteById.get(memo.cmmId)
        if (byId && !matchedActivityIds.has(byId.id)) {
          paired = byId
        } else if (byId) {
          // cmmId 指向の Activity が既に別のメモに対応付け済み → stale 扱い
          planCreates.push(memoActivity(memo, books))
          continue
        }
      } else {
        const osmid = memochoKeyOf(memo)
        const candidates = remoteIdx.remoteByOsmid.get(osmid) ?? []
        // 削除セット（トンブストーン等）に入っている Activity や、既に別のメモに
        // 対応付け済みの Activity は除外する。
        const usable = candidates.filter((a) => !deleteSet.has(a.id) && !matchedActivityIds.has(a.id))
        // (Issue #76 W2) cmmId なしメモの対応付けは、book（冊子名）が一致する Activity
        // だけに対応付ける。一致しない候補だけの場合は対応付けない（新規作成に降格）。
        // 従来は未対応の Activity がちょうど1件だけなら対応付けていたが、他冊子の
        // Activity を誤って取得・更新してしまうため、この推測対応（「第3」）を廃止する。
        const memoBookName = bookNameOf(books, memo.bookId)
        const byBook = usable.filter((a) => a.book === memoBookName)
        if (byBook.length === 1) {
          paired = byBook[0]
        } else if (byBook.length > 1) {
          // (Issue #76) 同名の候補が複数ある場合は先頭を推測で選ばない。
          // 内容（name/memo/rating/book/座標）が一致する候補がちょうど 1 件のときだけ対応付ける。
          const sameContent = byBook.filter((a) => !memoContentDiffers(memo, a, books))
          if (sameContent.length === 1) {
            paired = sameContent[0]
          } else {
            // 内容で特定できない場合は対応付けも新規作成もせず、保留として数える
            planUnresolved += 1
            continue
          }
        }
      }

      if (paired) {
        matchedActivityIds.add(paired.id)
        const action = pairAction(memo, paired, books)
        if (action === 'import') {
          planImported.push(memoImportEntry(memo, paired, books))
        } else if (action === 'update') {
          planUpdates.push(withId(memoActivity(memo, books), paired.id))
        }
        continue
      }

      if (!isValidCmmId(memo.cmmId)) {
        planCreates.push(memoActivity(memo, books))
        continue
      }

      // cmmId ありだが取得セットに無い。
      // - 増分取得で未確認（全件取得が済んでいない、または全件取得が失敗した）:
      //   存在しないことの証拠にならないため、従来どおりローカル内容を送る（冪等）。
      // - 全件確認済み: 「サーバーに存在しない」と判定できる。死んだIDでの更新送信は
      //   一括保存全体をロールバックさせるためやめ、まず osmid＋冊子で再リンクを
      //   試みる（Issue #76 の曖昧性ルールに従う）。再リンク先が無ければ新規作成として
      //   送る（返ってきた新しい cmmId が従来通り書き戻される）。
      if (!isVerified) {
        planUpdates.push(withId(memoActivity(memo, books), memo.cmmId))
        continue
      }
      const osmid = memochoKeyOf(memo)
      const candidates = (remoteIdx.remoteByOsmid.get(osmid) ?? [])
        .filter((a) => !deleteSet.has(a.id) && !matchedActivityIds.has(a.id))
      const memoBookName = bookNameOf(books, memo.bookId)
      const byBook = candidates.filter((a) => a.book === memoBookName)
      let relinked = null
      if (byBook.length === 1) {
        relinked = byBook[0]
      } else if (byBook.length > 1) {
        // (Issue #76) 同名の候補が複数ある場合は先頭を推測で選ばない。
        // 内容が一致する候補がちょうど 1 件のときだけ対応付ける。
        const sameContent = byBook.filter((a) => !memoContentDiffers(memo, a, books))
        if (sameContent.length === 1) relinked = sameContent[0]
      }
      if (relinked) {
        matchedActivityIds.add(relinked.id)
        const action = pairAction(memo, relinked, books)
        if (action === 'import') {
          planImported.push(memoImportEntry(memo, relinked, books))
        } else if (action === 'update') {
          planUpdates.push(withId(memoActivity(memo, books), relinked.id))
        }
        continue
      }
      if (byBook.length > 0) {
        // 内容でも特定できない → 対応付けも新規作成もせず、保留として数える
        planUnresolved += 1
        continue
      }
      // 再リンク先が無い → 新規作成として送る（死んだIDは送らない）
      planCreates.push(memoActivity(memo, books))
    }

    // ② 取り込み: リモートにだけ存在する Activity を新規メモとして返す
    for (const activity of remoteList) {
      if (activity == null || typeof activity !== 'object') continue
      if (typeof activity.id !== 'string' || activity.id === '') continue
      if (matchedActivityIds.has(activity.id)) continue
      if (deleteSet.has(activity.id)) continue
      const osmid = typeof activity.osmid === 'string' ? activity.osmid : ''
      // (Issue #77) ローカル施設（osmid = 'local/...'）は同期対象外なので取り込まない。
      // リモートにローカル施設の Activity が残っている場合は削除候補で消すだけ（再取り込みはしない）
      if (osmid.startsWith('local/')) continue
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
          if (!inSameNameBook) planUnresolved += 1
          skipImport = true
        } else {
          const activityBookId = bookResolution.bookId
          skipImport = activityBookId !== null && localMemos.some((memo) => normalizeBookId(memo.bookId) === activityBookId)
        }
        if (skipImport) continue
      }
      planImported.push(newMemoEntry(activity, books))
    }

    return { creates: planCreates, updates: planUpdates, imported: planImported, unresolved: planUnresolved }
  }

  let plan = planChanges(remote, idx, verified)

  // （死んだIDガード）計画した更新・削除に取得セット外 ID が1件でもあり、かつ
  // 今回の同期で全件取得がまだなら、自分の投稿を全件取得し直して計画を組み直す。
  // 増分セットに無いことは存在しない証拠にならないため、存在判定は全件でのみ行う。
  const hasDeadIdCandidate =
    plan.updates.some((a) => !idx.remoteById.has(a.id)) || [...deleteSet].some((id) => !idx.remoteById.has(id))
  if (!verified && hasDeadIdCandidate) {
    try {
      remote = await fetchActivities({ since: null, userid: session.userid })
      verified = true
      idx = indexActivities(remote)
      plan = planChanges(remote, idx, verified)
    } catch (err) {
      // 全件取得に失敗した場合は推測で何も落とさない: 元の計画をそのまま送り、
      // 取得失敗はエラーとして表示する（lastSyncAt は null のままで変更しない）
      result.errors.push(toErrorObject(err))
    }
  }

  result.imported.push(...plan.imported)
  result.unresolved += plan.unresolved

  // ③④⑤ リモートへ書き込む。
  // （死んだIDガード）全件確認で存在しないことが判明した削除は送らない
  // （サーバー側で既に消えており目的は達成済み。削除できた件数にも数えない）。
  const deletes = verified ? [...deleteSet].filter((id) => idx.remoteById.has(id)) : [...deleteSet]
  if (plan.creates.length > 0 || plan.updates.length > 0 || deletes.length > 0) {
    const batch = await saveBatch({ creates: plan.creates, updates: plan.updates, deletes }, session)
    // (Issue #76 W3) server 応答のエントリに送信元メモの bookId（localBookId）を
    // 付与する（API ペイロードには含めない。送信前に stripLocalBookId で除去済み）
    result.created.push(...attachLocalBookId(batch.created, plan.creates, plan.updates))
    result.updated.push(...attachLocalBookId(batch.updated, plan.creates, plan.updates))
    result.deleted.push(...batch.deleted)
    result.errors.push(...batch.errors)
  }

  // ⑥ 次の同期境界（取得済み Activity の最新 updated_at、無ければ現在時刻）
  if (result.errors.length === 0) {
    result.lastSyncAt = cmmToRfc3339Z(idx.maxRemoteMs ?? Date.now())
  }
  return result
}
