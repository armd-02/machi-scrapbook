import { mergeBookTheme } from './bookThemes.js'
/**
 * 公開冊子の復元（Issue #75）。
 *
 * 専用サーバーから自分の公開冊子のメモを読み取り、
 * ローカルのまちメモ帳へ読み込みだけで復元する。読み取り専用で、
 * 読み取り専用の処理。
 * 墓碑リスト（cmmTombstones）・最終同期日時（lastSyncAt）も変更しない。
 *
 * 対応付け（Activity 1件ずつ）:
 *  - ローカルに同じ cmmId のメモがある → cmmUpdatedAt と updated_at が一致する
 *    ときだけ内容を更新する（冊子は移動しない）。不一致は競合としてスキップ
 *  - 同じ cmmId が無く、復元先冊子に同じ OSM 型＋ID のメモがある（ごみ箱でない）
 *    → cmmId を持たず、かつ内容（名前・メモ・評価・タグ）がすべて一致する場合に
 *      cmmId・cmmUpdatedAt を付けて更新する。1つでも異なる場合は競合でスキップ。
 *    解決先が非公開冊子の場合は cmmId を付けず内容も変えずスキップ（privateSkipped）
 *  - ごみ箱にあるメモと cmmId または（冊子＋施設）が一致する → 復活させず、
 *    スキップとして数える
 *  - それ以外 → 新しいメモとして追加し、cmmId・cmmUpdatedAt を保持する。
 *    解決先が非公開冊子の場合は cmmId・cmmUpdatedAt を付けない（detached）
 *
 * 冊子は book 名で特定し、ローカルに無ければその名目で冊子を作成して
 * 公開（public: true）にする。同名の複数冊子が存在する場合は曖昧として推測しない
 *（cmmId 一致の経路のみ除外）。冊子上限に達した場合はデフォルト冊子へ入れる
 *（その旨を件数に含める）。
 *
 * 結果の件数:
 *  - added:           追加した件数（非公開への追加を含む）
 *  - updated:         更新した件数
 *  - skipped:         ごみ箱の復活除外・無効 Activity 等でスキップした件数
 *  - conflicts:       cmmId 一致での時刻不一致、または（冊子＋施設）一致での内容不一致
 *  - ambiguous:       同名の複数冊子があり解決できない件数
 *  - privateSkipped:  非公開の冊子への（冊子＋施設）一致で cmmId を付けられずスキップした件数
 *  - detached:        非公開の冊子へサーバーと紐付けずに追加した件数
 *  - defaultBookFallback: 冊子上限のためデフォルト冊子へ入れた件数
 */

import { activityToMemoPatch, cmmToMs, cmmToRfc3339Z, CmmError, toErrorObject } from './cmmSync.js'
import { addImportedMemo, isDeletedItem, memochoKeyOf, updateItemFields } from './memocho.js'
import { createBook, renameBook, setBookKey, setBookPublic, DEFAULT_BOOK_ID, normalizeBookId } from './scrapbooks.js'

/** CMM 公開ユーザーID（セッション）の有効性を検査する */
function hasSession(session) {
  return typeof session?.userid === 'string' && session.userid.trim() !== ''
    && typeof session.readSnapshot === 'function'
}

function finiteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function isPlainObject(value) {
  return value != null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * cmmUpdatedAt（ローカル）と updated_at（Activity）が同じ時刻かを比較する。
 * どちらかを時刻に変換できない場合は不一致（安全側）。
 */
function timestampsEqual(local, remote) {
  const a = cmmToMs(local)
  const b = cmmToMs(remote)
  if (a == null || b == null) return false
  return a === b
}

/** タグ（プレーンオブジェクト）を深層比較する。片側に欠落・非オブジェクトなら不一致 */
function tagsDeepEqual(a, b) {
  if (!isPlainObject(a) || !isPlainObject(b)) return false
  const keysA = Object.keys(a).sort()
  const keysB = Object.keys(b).sort()
  if (keysA.length !== keysB.length) return false
  return keysA.every((k) => Object.prototype.hasOwnProperty.call(b, k) && a[k] === b[k])
}

/**
 * (冊子＋施設) 一致判定で使う内容比較。名前・メモ・評価・タグがすべて一致すること。
 * タグの比較が確実にできない場合は false（安全側：競合扱い）。
 */
function contentMatches(memo, patch) {
  if (memo.name !== patch.name) return false
  if (memo.memo !== patch.memo) return false
  if (memo.rating !== patch.rating) return false
  if (!tagsDeepEqual(memo.tags, patch.tags)) return false
  return true
}

/**
 * Activity の book_key / book 名をローカルブック ID へ解決する（同期経路と同様）。
 *
 * 優先順:
 *  1. book_key がローカルブックと一致する → そのブック。リモートの名前がローカル名と
 *     違う場合は renameBookName を付ける（名前変更が届いた）。book_key は一意なので
 *     保留（ambiguous）にしない。
 *  2. book_key は一致しないが、名前の一致するブックがある → そのブック。リモートの
 *     book_key を inheritBookKey に付ける（引き継ぎ）。同名が複数ある場合は
 *     ambiguous（Issue #76 ガード）。
 *  3. どちらも一致しない → createNewBook で新規作成（できない場合はデフォルトにフォールバック）。
 *     リモートの book_key を inheritBookKey に付ける。
 * @returns {{ bookId: string|null, fallback: boolean, ambiguous: boolean, renameBookName: string|null, inheritBookKey: string|null }}
 */
function resolveBookId(bookName, bookKey, currentBooks, createNewBook) {
  const name = typeof bookName === 'string' ? bookName : ''
  const key = typeof bookKey === 'string' ? bookKey : ''
  // 1. book_key の一致（一意なので保留にしない）
  if (key !== '') {
    const byKey = currentBooks.find((book) => book != null && book.bookKey === key)
    if (byKey != null) {
      const renameBookName = byKey.name !== name && name !== '' ? name : null
      return { bookId: byKey.id, fallback: false, ambiguous: false, renameBookName, inheritBookKey: null }
    }
  }
  if (name === '') return { bookId: DEFAULT_BOOK_ID, fallback: false, ambiguous: false, renameBookName: null, inheritBookKey: null }
  // 2. 名の一致（同名が複数ある場合は保留に保持）
  const matches = currentBooks.filter((book) => book != null && book.name === name)
  if (matches.length === 1) {
    const inheritBookKey = key !== '' ? key : null
    return { bookId: matches[0].id, fallback: false, ambiguous: false, renameBookName: null, inheritBookKey }
  }
  if (matches.length > 1) return { bookId: null, fallback: false, ambiguous: true, renameBookName: null, inheritBookKey: null }
  // 3. 一致しない → 新規作成（リモートの book_key を引き継ぐ）
  const created = createNewBook(name)
  if (created) return { bookId: created.id, fallback: false, ambiguous: false, renameBookName: null, inheritBookKey: key || null }
  return { bookId: DEFAULT_BOOK_ID, fallback: true, ambiguous: false, renameBookName: null, inheritBookKey: null }
}

/**
 * 自分の公開 Activity を全件取得し、ローカルのまちメモ帳へ復元する。
 * 取得失敗時はローカルデータは一切変更しない（元の参照をそのまま返す）。
 *
 * @param {Object} options
 * @param {Array}  options.memos        現在のメモ帳アイテム（ごみ箱分を含む）
 * @param {Array}  options.books        スクラップブック配列（public フィールド付き）
 * @param {{userid:string}|null} options.session   OSM 認証済みセッション
 * @param {Function} [options.createBook] (name) => book|null。ローカルブックに
 *          無い名前を新規作成する（作成できた場合は public: true）。未指定の場合は
 *          scrapbooks の createBook/setBookPublic を使う
 * @returns {Promise<{
 *   books: Array, items: Array,
 *   restoredBooks: number, added: number, updated: number, skipped: number,
 *   conflicts: number, ambiguous: number, privateSkipped: number, detached: number,
 *   defaultBookFallback: number, errors: Array
 * }>}
 */
export async function restoreMemos({
  memos = [], books = [], session = null,
  createBook: createBookFn = null,
} = {}) {
  const result = {
    books,
    items: memos,
    restoredBooks: 0,
    added: 0,
    updated: 0,
    skipped: 0,
    conflicts: 0,
    ambiguous: 0,
    privateSkipped: 0,
    detached: 0,
    defaultBookFallback: 0,
    errors: [],
  }

  if (!hasSession(session)) {
    result.errors.push(toErrorObject(new CmmError({ kind: 'auth', message: 'OpenStreetMap ログインが必要です' })))
    return result
  }

  // 本人の公開 Activity を全件取得（差分取得は使わない）
  let activities
  let remoteBooks
  try {
    const snapshot = await session.readSnapshot()
    remoteBooks = new Map(snapshot.books.filter((book) => book.is_public === 1).map((book) => [book.book_key, book]))
    activities = snapshot.activities.filter((activity) => remoteBooks.has(activity.book_key))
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

  // 解決先の冊子が公開か（デフォルト冊子への流し込み含む）を調べる
  const isBookPublic = (bookId) => {
    const book = currentBooks.find((b) => b != null && b.id === bookId)
    return book != null && book.public === true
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
    // (Issue #77 第1段階-6) 'local/...' の osmid はローカル施設（type 'local'、
    // id = UUID 文字列）として取り込む（OSM 地物と同一の経路）
    const patch = activityToMemoPatch(activity)
    const cmmUpdatedAt = cmmToRfc3339Z(cmmToMs(activity.updated_at) ?? Date.now())
    const key = osmid

    // ① ローカルに同じ cmmId のメモがある → そのメモの内容を更新（冊子は移動しない）。
    //    冊子解決は不要（同名の複数冊子があっても処理できる）。cmmUpdatedAt と
    //    updated_at が一致する場合だけ更新し、不一致は競合としてスキップする。
    const byCmmId = currentItems.filter((memo) => memo != null && memo.cmmId === id)
    if (byCmmId.length > 0) {
      if (byCmmId.some((memo) => isDeletedItem(memo))) {
        // ごみ箱に入っているメモは復活させず、スキップ
        result.skipped += 1
        continue
      }
      if (byCmmId.every((memo) => timestampsEqual(memo.cmmUpdatedAt, activity.updated_at))) {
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
          restoreBookIds.add(normalizeBookId(memo.bookId))
        }
      } else {
        // cmmUpdatedAt と updated_at が不一致 → 競合としてスキップ（上書きしない）
        result.conflicts += 1
      }
      continue
    }

    // cmmId 一致でない → 冊子解決が必要。同名の複数冊子があれば曖昧として処理しない
    const { bookId, fallback, ambiguous, renameBookName, inheritBookKey } = resolveBookId(patch.book, activity.book_key, currentBooks, createNewBook)
    if (ambiguous) {
      // 同名の複数冊子 → 推測しない。②③は行わずこの Activity をスキップ
      result.ambiguous += 1
      continue
    }
    if (fallback) result.defaultBookFallback += 1
    // book_key 一致での名前変更 / bookKey 引き継ぎをローカルブックに適用する
    if (bookId != null && renameBookName != null) {
      currentBooks = renameBook(currentBooks, bookId, renameBookName)
    }
    if (bookId != null && inheritBookKey) {
      currentBooks = setBookKey(currentBooks, bookId, inheritBookKey)
    }
    const targetPublic = isBookPublic(bookId)

    // ② 復元先冊子に同じ OSM 型＋ID のメモがある（ごみ箱でない）
    //    → cmmId を持たず、かつ内容がすべて一致する場合に cmmId・cmmUpdatedAt を付けて更新
    const existing = currentItems.find(
      (memo) => memo != null && memochoKeyOf(memo) === key && normalizeBookId(memo.bookId) === normalizeBookId(bookId),
    )
    if (existing) {
      if (isDeletedItem(existing)) {
        // ごみ箱に入っているメモは復活させず、スキップ
        result.skipped += 1
        continue
      }
      if (existing.cmmId) {
        // activity と異なる cmmId を保持している → 上書きしない（競合）
        result.conflicts += 1
        continue
      }
      if (!targetPublic) {
        // 非公開の冊子 → cmmId を付けない。内容も変えずスキップ
        result.privateSkipped += 1
        continue
      }
      if (contentMatches(existing, patch)) {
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
      } else {
        // 内容が1つでも異なる → cmmId を付けず内容も変えず、競合としてスキップ
        result.conflicts += 1
      }
      continue
    }

    // ③ それ以外 → 新しいメモとして追加
    //    解決先が非公開の冊子なら cmmId・cmmUpdatedAt を付けない（detached）
    const entry = {
      key,
      name: patch.name,
      memo: patch.memo,
      rating: patch.rating,
      bookId,
      cmmId: targetPublic ? id : null,
      cmmUpdatedAt: targetPublic ? cmmUpdatedAt : null,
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
      if (!targetPublic) result.detached += 1
      restoreBookIds.add(bookId)
    }
  }

  result.books = currentBooks.map((book) => {
    const remote = remoteBooks.get(book.bookKey)
    return remote?.theme && book.public ? { ...book, ...mergeBookTheme(book, remote) } : book
  })
  result.items = currentItems
  result.restoredBooks = restoreBookIds.size
  return result
}

/**
 * 復元結果をHeaderMenu の既存の結果通知（role="status"）の表示に使う
 * { kind, text } を作る。
 * @param {{errors: Array, restoredBooks: number, added: number, updated: number, skipped: number, conflicts: number, ambiguous: number, privateSkipped: number, detached: number, defaultBookFallback: number} | null} result
 * @returns {{ kind: 'ok' | 'err', text: string }}
 */
export function formatRestoreNotice(result) {
  if (!result || result.errors.length > 0) {
    const error = result?.errors?.[0]
    return { kind: 'err', text: `復元失敗しました: ${error ? error.message : '原因不明'}` }
  }
  const total = result.added + result.updated
  let text = `公開冊子を${result.restoredBooks}冊分復元しました（施設${total}件: 追加${result.added}件・更新${result.updated}件・スキップ${result.skipped}件）。`
  if (result.conflicts > 0) {
    text += `競合でスキップ${result.conflicts}件。`
  }
  if (result.ambiguous > 0) {
    text += `同名の複数冊子がありスキップ${result.ambiguous}件。`
  }
  if (result.privateSkipped > 0) {
    text += `非公開の冊子に cmmId を付けて取り込めずスキップ${result.privateSkipped}件。`
  }
  if (result.detached > 0) {
    text += `非公開の冊子へはサーバーと紐付けずに取り込んだ${result.detached}件（公開に変更して同期すればサーバーに紐付けられます）。`
  }
  if (result.defaultBookFallback > 0) {
    text += `（${result.defaultBookFallback}件は冊子上限のためデフォルト冊子に入れました。）`
  }
  text += '非公開の冊子・まだ反映していない変更・空の冊子はこの操作では復元できません。'
  return { kind: 'ok', text }
}
