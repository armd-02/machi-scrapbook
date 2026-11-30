/**
 * CMM（community_mapmaker）公開冊子の復元（Issue #75）。
 *
 * 自分の公開 Activity を CMM から全件読み取り（fetchActivities）、
 * ローカルのまちメモ帳へ読み込みだけで復元する。読み取り専用で、
 * CMM への書き込み（作成・更新・削除）は一切行わない。
 * 墓碑リスト（cmmTombstones）・最終同期日時（lastSyncAt）も変更しない。
 *
 * 対応付け（Activity 1件ずつ）:
 *  - ローカルに同じ cmmId のメモがある → そのメモの内容を Activity の内容で
 *    更新する（冊子は移動しない）
 *  - 同じ cmmId が無く、復元先冊子に同じ OSM 型＋ID のメモがある（ごみ箱でない）
 *    → そのメモに cmmId・cmmUpdatedAt を付けて内容を更新する
 *  - ごみ箱にあるメモと cmmId または（冊子＋施設）が一致する → 復活させず、
 *    スキップとして数える
 *  - それ以外 → 新しいメモとして追加し、cmmId・cmmUpdatedAt を保持する
 *
 * 冊子は book 名で特定し、ローカルに無ければその名前で冊子を作成して
 * 公開（public: true）にする。冊子上限に達した場合はデフォルト冊子へ入れる
 *（その旨を件数に含める）。
 */

import { activityToMemoPatch, cmmToMs, cmmToRfc3339Z, CmmError, toErrorObject, fetchActivities } from './cmmSync.js'
import { addImportedMemo, isDeletedItem, memochoKeyOf, updateItemFields } from './memocho.js'
import { createBook, setBookPublic, DEFAULT_BOOK_ID, normalizeBookId } from './scrapbooks.js'

/** CMM 公開ユーザーID（セッション）の有効性を検査する */
function hasSession(session) {
  return typeof session?.userid === 'string' && session.userid !== ''
}

function finiteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/**
 * Activity の book 名をローカルブック ID へ解決する。
 * 存在しない名前は新規作成し、作成が失敗した場合はデフォルトブックへ落とす。
 * @returns {{ bookId: string, fallback: boolean }}
 */
function resolveBookId(bookName, currentBooks, createNewBook) {
  const name = typeof bookName === 'string' ? bookName : ''
  if (name === '') return { bookId: DEFAULT_BOOK_ID, fallback: false }
  const found = currentBooks.find((book) => book != null && book.name === name)
  if (found) return { bookId: found.id, fallback: false }
  const created = createNewBook(name)
  if (created) return { bookId: created.id, fallback: false }
  return { bookId: DEFAULT_BOOK_ID, fallback: true }
}

/**
 * 自分の公開 Activity を全件取得し、ローカルのまちメモ帳へ復元する。
 * 取得失敗時はローカルデータは一切変更しない（元の参照をそのまま返す）。
 *
 * @param {Object} options
 * @param {Array}  options.memos        現在のメモ帳アイテム（ごみ箱分を含む）
 * @param {Array}  options.books        スクラップブック配列（public フィールド付き）
 * @param {{userid:string}|null} options.session   OSM 認証済みセッション
 * @param {Function} [options.fetchActivities]  Activity 取得関数（テスト用オーバーライド）
 * @param {Function} [options.createBook] (name) => book|null。ローカルブックに
 *          無い名前を新規作成する（作成できた場合は public: true）。未指定の場合は
 *          scrapbooks の createBook/setBookPublic を使う
 * @returns {Promise<{
 *   books: Array, items: Array,
 *   restoredBooks: number, added: number, updated: number, skipped: number,
 *   defaultBookFallback: number, errors: Array
 * }>}
 */
export async function restoreMemos({
  memos = [], books = [], session = null,
  fetchActivities: fetchActivitiesFn = fetchActivities,
  createBook: createBookFn = null,
} = {}) {
  const result = {
    books,
    items: memos,
    restoredBooks: 0,
    added: 0,
    updated: 0,
    skipped: 0,
    defaultBookFallback: 0,
    errors: [],
  }

  if (!hasSession(session)) {
    result.errors.push(toErrorObject(new CmmError({ kind: 'auth', message: 'OpenStreetMap ログインが必要です' })))
    return result
  }

  // 本人の公開 Activity を全件取得（差分取得は使わない）
  let activities
  try {
    activities = await fetchActivitiesFn({ userid: session.userid })
  } catch (err) {
    result.errors.push(toErrorObject(err))
    return result
  }

  let currentItems = Array.isArray(memos) ? [...memos] : []
  let currentBooks = Array.isArray(books) ? [...books] : []

  const createNewBook = (name) => {
    if (createBookFn) {
      const book = createBookFn(name)
      if (book != null) currentBooks = [...currentBooks, { ...book, public: true }]
      return book
    }
    const next = createBook(currentBooks, name)
    if (next === currentBooks) return null // 上限に達している
    const created = next[next.length - 1]
    currentBooks = setBookPublic(next, created.id, true)
    return created
  }

  const restoreBookIds = new Set()
  for (const activity of activities) {
    if (activity == null || typeof activity !== 'object') continue
    const id = typeof activity.id === 'string' ? activity.id : ''
    const osmid = typeof activity.osmid === 'string' ? activity.osmid : ''
    if (id === '' || osmid === '') {
      // cmmId / osmid が無い Activity はメモに変換できない → スキップ
      result.skipped += 1
      continue
    }
    const patch = activityToMemoPatch(activity)
    const { bookId, fallback } = resolveBookId(patch.book, currentBooks, createNewBook)
    if (fallback) result.defaultBookFallback += 1
    const cmmUpdatedAt = cmmToRfc3339Z(cmmToMs(activity.updated_at) ?? Date.now())
    const key = osmid

    // ① ローカルに同じ cmmId のメモがある → そのメモの内容を更新（冊子は移動しない）
    const byCmmId = currentItems.filter((memo) => memo != null && memo.cmmId === id)
    if (byCmmId.length > 0) {
      if (byCmmId.some((memo) => isDeletedItem(memo))) {
        // ごみ箱に入っているメモは復活させず、スキップ
        result.skipped += 1
        continue
      }
      for (const memo of byCmmId) {
        currentItems = updateItemFields(currentItems, memochoKeyOf(memo), {
          name: patch.name,
          memo: patch.memo,
          rating: patch.rating,
          cmmId: id,
          cmmUpdatedAt,
          ...(patch.tags !== undefined ? { tags: patch.tags } : {}),
        }, memo.bookId)
        result.updated += 1
      }
      restoreBookIds.add(bookId)
      continue
    }

    // ② 復元先冊子に同じ OSM 型＋ID のメモがある（ごみ箱でない）
    //    → cmmId・cmmUpdatedAt を付けて内容を更新する
    const existing = currentItems.find(
      (memo) => memo != null && memochoKeyOf(memo) === key && normalizeBookId(memo.bookId) === normalizeBookId(bookId),
    )
    if (existing) {
      if (isDeletedItem(existing)) {
        // ごみ箱に入っているメモは復活させず、スキップ
        result.skipped += 1
        continue
      }
      currentItems = updateItemFields(currentItems, key, {
        name: patch.name,
        memo: patch.memo,
        rating: patch.rating,
        cmmId: id,
        cmmUpdatedAt,
        ...(patch.tags !== undefined ? { tags: patch.tags } : {}),
      }, bookId)
      result.updated += 1
      restoreBookIds.add(bookId)
      continue
    }

    // ③ それ以外 → 新しいメモとして追加（cmmId・cmmUpdatedAt を保持）
    const entry = {
      key,
      name: patch.name,
      memo: patch.memo,
      rating: patch.rating,
      bookId,
      cmmId: id,
      cmmUpdatedAt,
      lat: finiteNumber(activity.latitude),
      lon: finiteNumber(activity.longitude),
      // (ピースG0) tags 項目が無い既存の投稿は null（従来どおり tags: null）
      tags: patch.tags ?? null,
    }
    const next = addImportedMemo(currentItems, entry)
    if (next === currentItems) {
      // 対象冊子に既に登録済み（先ほどの判定で想定しないが安全に）→ スキップ
      result.skipped += 1
    } else {
      currentItems = next
      result.added += 1
      restoreBookIds.add(bookId)
    }
  }

  result.books = currentBooks
  result.items = currentItems
  result.restoredBooks = restoreBookIds.size
  return result
}

/**
 * 復元結果をHeaderMenu の既存の結果通知（role="status"）の表示に使う
 * { kind, text } を作る。
 * @param {{errors: Array, restoredBooks: number, added: number, updated: number, skipped: number, defaultBookFallback: number} | null} result
 * @returns {{ kind: 'ok' | 'err', text: string }}
 */
export function formatRestoreNotice(result) {
  if (!result || result.errors.length > 0) {
    const error = result?.errors?.[0]
    return { kind: 'err', text: `復元失敗しました: ${error ? error.message : '原因不明'}` }
  }
  const total = result.added + result.updated
  let text = `公開冊子を${result.restoredBooks}冊分復元しました（施設${total}件: 追加${result.added}件・更新${result.updated}件・スキップ${result.skipped}件）。`
  if (result.defaultBookFallback > 0) {
    text += `（${result.defaultBookFallback}件は冊子上限のためデフォルト冊子に入れました。）`
  }
  text += '非公開の冊子・まだ反映していない変更・空の冊子は CMM から復元できません。'
  return { kind: 'ok', text }
}
