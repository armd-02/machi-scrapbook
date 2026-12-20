import { useState, useRef } from 'react'
import { useMemocho } from './useMemocho'
import { useScrapbooks } from './useScrapbooks'
import { syncMemos, isSyncableMemo, cmmToMs, cmmToRfc3339Z, toErrorObject, CmmError } from '../utils/cmmSync'
import { loadCmmTombstones, saveCmmTombstones, isValidCmmId } from '../utils/cmmTombstones'
import { loadMemocho, memochoKeyOf } from '../utils/memocho'
import { recordMigrationNotice } from '../utils/migrationNotices'
import { loadDeletedBookKeys, clearConfirmedBookKeys } from '../utils/deletedBookKeys'
import { clearUnsynced } from '../utils/unsyncedFlag'
import { DEFAULT_BOOK_ID, generateBookKey, loadScrapbooks, normalizeBookId } from '../utils/scrapbooks'

/** 最終同期時刻（RFC3339 文字列）の保存キー */
export const CMM_LAST_SYNC_KEY = 'machi-cmm-last-sync-v1'

/** 同期で使った公開ユーザーIDの保存キー */
export const CMM_LAST_USERID_KEY = 'machi-cmm-last-userid-v1'
const CMM_LAST_OSM_ID_KEY = 'machi-cmm-last-osm-id-v1'

function loadLegacyMapUserId() {
  // 公開マップの userid は現行サーバーの表示名（旧 CMM userid ではない）
  return loadLastUserId()
}

/** localStorage から最終同期時刻（RFC3339 文字列）を読み出す。未保存・不正なら null */
export function loadLastSyncAt() {
  try {
    const raw = localStorage.getItem(CMM_LAST_SYNC_KEY)
    if (raw == null) return null
    const value = JSON.parse(raw)
    return typeof value === 'string' && value !== '' ? value : null
  } catch {
    return null
  }
}

/** 最終同期時刻（RFC3339 文字列）を localStorage に保存する。null は保存しない */
export function saveLastSyncAt(value) {
  if (typeof value !== 'string' || value === '') return
  localStorage.setItem(CMM_LAST_SYNC_KEY, JSON.stringify(value))
}

/** localStorage から同期で使った公開ユーザーIDを読み出す。未保存・不正なら null */
export function loadLastUserId() {
  try {
    const raw = localStorage.getItem(CMM_LAST_USERID_KEY)
    if (raw == null) return null
    const value = JSON.parse(raw)
    return typeof value === 'string' && value !== '' ? value : null
  } catch {
    return null
  }
}

/** 同期で使った公開ユーザーIDを localStorage に保存する。空文字・非文字列は保存しない */
export function saveLastUserId(value) {
  if (typeof value !== 'string' || value === '') return
  localStorage.setItem(CMM_LAST_USERID_KEY, JSON.stringify(value))
}

/**
 * CMM（community map maker）同期フック（ピースC）
 *
 * 同期の実行（cmmSync.js の syncMemos）と、結果の反映（メモ・ブック・
 * 墓碑リスト・最終同期時刻への書き込み）をまとめる。
 *
 * 戻り値:
 *   status      'idle' | 'syncing' | 'done'
 *   syncing     status === 'syncing'（ボタンの無効化・ラベル切替に使う）
 *   result      直近の同期結果と公開ユーザーID。未同期なら null
 *   lastSyncAt  最終同期時刻。未同期なら null
 *   lastUserId  公開ユーザーID。未同期なら null
 *   runSync(session, options)  OSM ログイン済みセッションで同期し、結果を返す
 *     options.silent: バックグラウンド同期用。true のとき結果（result）を
 *       反映しない（結果パネルを出さない・エラーも表示しない）。失敗しても
 *       例外は投げず、成功時のみ最終同期時刻は従来どおり更新される
 *   dismissResult()  結果表示を消す（status → 'idle'、result → null）
 *
 * 重複実行防止: 同期実行中（runningRef）に runSync を呼んでも新しい同期は
 * 始めず null を返す（手動同期とバックグラウンド同期の同時実行を防ぐ）。
 *
 * 結果反映（applySyncResult）:
 *   ① created/updated の各 activity → 対応するメモ（osmid ＝ メモのキー）に
 *      cmmId（activity.id）と cmmUpdatedAt（updated_at を RFC3339 に換算）を保存
 *   ② deleted の各 cmmId → 墓碑リストから除去 ＋ その cmmId を持つメモ
 *      （非公開ブック・ごみ箱など）の cmmId/cmmUpdatedAt をクリア
 *      （投稿はサーバー側で消えたので、次回の同期で新規作成される）
 *   ③ imported → update-memo は既存メモにリモートの新しい内容を反映、
 *      new-memo は新しい共有メモとして追加。ブック名が存在しない場合は
 *      その名前のブックを新規作成して公開（public: true）にする
 *   ④ lastSyncAt → エンジンの戻り値に従って localStorage に保存
 */
export function useCmmSync() {
  const memocho = useMemocho()
  const scrapbooks = useScrapbooks()
  const [status, setStatus] = useState('idle')
  const [result, setResult] = useState(null)
  const [lastSyncAt, setLastSyncAt] = useState(loadLastSyncAt)
  const [lastUserId, setLastUserId] = useState(loadLegacyMapUserId)
  // 実行中の同期プロミス（手動・バックグラウンドを問わない重複実行防止）
  const runningRef = useRef(null)

  /**
   * 同期を実行する。実行中は呼び出しを無視して null を返す（重複実行防止）。
   * @param {object} session OSM ログイン済みセッション
   * @param {{ silent?: boolean }} [options] silent: バックグラウンド同期
   *   （結果パネルを出さず、エラーも表示しない。詳細は useCmmSync の仕様）
   */
  function runSync(session, { silent = false } = {}) {
    if (runningRef.current != null) return null
    const run = executeSync(session, silent)
    runningRef.current = run
    run.finally(() => {
      if (runningRef.current === run) runningRef.current = null
    })
    return run
  }

  /** 同期本体。エラーを投げずに result を返す（executeSync からのみ呼ぶ） */
  async function executeSync(session, silent) {
    setStatus('syncing')
    const userId = session?.userid || null
    // (sync-result-after) 反映した冊子一覧（冊子名＋件数）。公開設定済みの全冊子を、
    // 従来の反映前確認ダイアログと同じ基準（各冊子の同期対象メモ件数）で数える。
    // 同期完了後の結果表示（CmmSyncResultPanel 等）に載せる
    const targetBooks = scrapbooks.books
      .filter((b) => b != null && b.public === true)
      .map((b) => ({
        name: b.name,
        count: memocho.active.filter((it) => normalizeBookId(it.bookId) === b.id && isSyncableMemo(it)).length,
      }))
    let syncResult
    try {
      const previousOsmId = localStorage.getItem(CMM_LAST_OSM_ID_KEY)
      const osmId = session?.osm_id == null ? null : String(session.osm_id)
      if (previousOsmId && previousOsmId !== osmId) {
        throw new CmmError({ kind: 'auth', code: 'osm_account_changed' })
      }
      syncResult = await syncMemos({
        memos: memocho.items,
        books: scrapbooks.books,
        tombstones: loadCmmTombstones(),
        deletedBookKeys: loadDeletedBookKeys(),
        session,
      })
    } catch (error) {
      // 取得失敗・書き込み失敗などで syncMemos が CmmError を投げた場合:
      // 反映できる結果が無いので空結果＋エラーとして扱う（lastSyncAt は更新しない）
      syncResult = {
        created: [],
        updated: [],
        deleted: [],
        imported: [],
        errors: [toErrorObject(error)],
        lastSyncAt: null,
      }
    }
    if (userId != null && session.osm_id != null && (syncResult.accountVerified || syncResult.lastSyncAt != null)) {
      if (!localStorage.getItem(CMM_LAST_OSM_ID_KEY)) {
        localStorage.setItem(CMM_LAST_OSM_ID_KEY, String(session.osm_id))
      }
      saveLastUserId(userId)
      setLastUserId(loadLegacyMapUserId())
    }
    const { unresolved: writeBackUnresolved } = applySyncResult(syncResult, { memocho, scrapbooks })
    if (syncResult.lastSyncAt != null) {
      saveLastSyncAt(syncResult.lastSyncAt)
      setLastSyncAt(syncResult.lastSyncAt)
      // (unsynced-indicator) 同期成功（lastSyncAt が確定）したら「未同期の変更」
      // フラグを下ろす。手動・バックグラウンド（silent）どちらも同じ。
      // 失敗時（lastSyncAt が null）は立てたままにする。
      // 上の applySyncResult の書き戻し（フラグを立てる保存経路）より後に呼ぶ
      clearUnsynced()
    }
    // (バックグラウンド同期) silent のとき結果を反映しない: 成功しても結果パネルを
    // 出さず、失敗してもエラーを表示しない（次回の手動同期で分かる）。最終同期
    // 時刻は上記のどおり更新される
    if (silent) {
      setStatus('idle')
      return { ...syncResult, userId, targetBooks }
    }
    setStatus('done')
    // (Issue #76) エンジン側の保留件数（同名冊子で対応付けできないメモ）と、
    // 書き戻し側の保留件数（所属冊子が特定できない created/updated）を足し合わせる
    const displayResult = { ...syncResult, userId, unresolved: (syncResult.unresolved ?? 0) + writeBackUnresolved, targetBooks }
    setResult(displayResult)
    return displayResult
  }

  function dismissResult() {
    setStatus('idle')
    setResult(null)
  }

  return { status, syncing: status === 'syncing', result, lastSyncAt, lastUserId, runSync, dismissResult }
}

/**
 * 同期結果をローカル状態（メモ・ブック・墓碑リスト）へ反映する。
 * 純粋な syncMemos の戻り値と、ストア操作フックを引数に取る。
 */
function applySyncResult(result, { memocho, scrapbooks }) {
  const confirmed = result.deletedBookKeys ?? []
  const deletedKeys = new Set([...confirmed, ...loadDeletedBookKeys()])
  for (const book of loadScrapbooks()) {
    if (!confirmed.includes(book.bookKey)) continue
    if (book.id === DEFAULT_BOOK_ID) {
      scrapbooks.setPublic(book.id, false)
      scrapbooks.setBookKey(book.id, generateBookKey())
    } else {
      memocho.moveBook(book.id, DEFAULT_BOOK_ID)
      scrapbooks.remove(book.id)
    }
  }
  if (confirmed.length > 0) {
    try { clearConfirmedBookKeys(confirmed) } catch { /* 次回の同期で再試行 */ }
  }
  for (const book of result.importedBooks ?? []) {
    if (deletedKeys.has(book.bookKey)) continue
    const existing = loadScrapbooks().find((entry) => entry.bookKey === book.bookKey || entry.id === book.id)
    const target = existing ?? scrapbooks.create(book.name)
    if (!target) continue
    if (target.bookKey !== book.bookKey) scrapbooks.setBookKey(target.id, book.bookKey)
    if (target.public !== book.public) scrapbooks.setPublic(target.id, book.public)
    scrapbooks.setSyncMetadata(target.id, book)
  }

  // ① 作成・更新された投稿 → 対応メモに cmmId と cmmUpdatedAt を保存
  // (Issue #76 W3) localBookId（送信元メモの bookId）を最優先で使う。localBookId が
  // 無い場合は冊子名で引き、名目で一意に決まる場合（一致が1冊だけ）だけ書き戻す。
  // 同名が複数ある、または該当が無い場合は書き戻しを行わない（保留件数として記録）。
  let unresolved = 0
  for (const activity of [...result.created, ...result.updated]) {
    if (activity == null || typeof activity.osmid !== 'string' || activity.osmid === '') continue
    if (typeof activity.id !== 'string' || activity.id === '') continue
    // (Issue #77 第1段階-6) 'local/...' の osmid（ローカル施設）も OSM 地物と同様に
    // cmmId を書き戻す
    const ts = cmmToMs(activity.updated_at)
    const bookId = resolveWriteBackBook(activity, loadScrapbooks())
    if (bookId == null) {
      unresolved += 1
      continue
    }
    memocho.updateItemFields(activity.osmid, {
      cmmId: activity.id,
      cmmUpdatedAt: cmmToRfc3339Z(ts != null ? ts : Date.now()),
    }, bookId)
  }

  // ①-b 付け替え（migrate-local）→ サーバー側で OpenStreetMap ID に切り替わった
  // 手動追加施設をローカルでも OSM ID へ付け替え、リモートの内容も反映する。
  // これにより、手動追加のまま二重に表示されない（spec: 二重表示防止）。
  for (const entry of result.migrated ?? []) {
    if (entry == null || typeof entry.uuid !== 'string' || entry.uuid === '') continue
    const { migratedCount, conflictCount } = memocho.migrateLocal(entry.uuid, entry.osmType, entry.osmId)
    if (migratedCount > 0) {
      recordMigrationNotice(entry.name ?? '', entry.key)
    }
    if (migratedCount === 0) {
      // 競合（同じ冊子に付け替え先キーの登録が既にある）: そのまま残す。
      // サーバー側も競合時は local/<UUID> を維持するため、次回の同期で再試行される。
      if (conflictCount > 0) unresolved += 1
      continue
    }
    // リモートの内容を反映する（cmmId/cmmUpdatedAt 含む）。付け替え後の新しいキーで
    // 更新する。bookId は送信元メモの所属冊子に限定する（他冊子への波及防止）。
    const patch = {}
    if (entry.name !== undefined) patch.name = entry.name === '' ? '名称なし' : String(entry.name)
    if (entry.memo !== undefined) patch.memo = String(entry.memo)
    if (entry.rating !== undefined) patch.rating = entry.rating
    if (entry.tags !== undefined) patch.tags = entry.tags
    if (entry.lat !== undefined) patch.lat = entry.lat
    if (entry.lon !== undefined) patch.lon = entry.lon
    if (isValidCmmId(entry.cmmId)) patch.cmmId = entry.cmmId
    if (typeof entry.cmmUpdatedAt === 'string' && entry.cmmUpdatedAt !== '') {
      patch.cmmUpdatedAt = entry.cmmUpdatedAt
    }
    memocho.updateItemFields(entry.key, patch, entry.bookId)
  }

  // ② 削除された投稿 → 墓碑リストから除去 ＋ その cmmId を持つメモの cmmId をクリア
  const deletedSet = new Set(result.deleted.filter((id) => isValidCmmId(id)))
  if (deletedSet.size > 0) {
    saveCmmTombstones(loadCmmTombstones().filter((id) => !deletedSet.has(id)))
    // ① で cmmId が書き換わったメモもあるため、ここで現在の状態を再読み込みする
    // (Issue #76 W1) item 自身の bookId を渡して書き戻しをその登録だけに限定する。
    // bookId を省略するとキー（OSM型＋ID）に一致する全冊子の登録がクリアされ、
    // 同じ施設が別々の cmmId で複数冊子に登録されている場合、他冊子の cmmId も消える
    for (const item of loadMemocho()) {
      if (item != null && isValidCmmId(item.cmmId) && deletedSet.has(item.cmmId)) {
        memocho.updateItemFields(memochoKeyOf(item), { cmmId: '', cmmUpdatedAt: '' }, item.bookId)
      }
    }
  }

  // ③ 取り込み → 既存メモの更新／新規メモの追加（ブックが無くれば作成して公開）
  for (const entry of result.imported) {
    if (entry == null || typeof entry.key !== 'string' || deletedKeys.has(entry.inheritBookKey)) continue

    if (entry.type === 'new-memo') {
      const bookId = resolveImportedBook(entry, scrapbooks)
      if (bookId == null) continue
      memocho.addImported({
        key: entry.key,
        name: entry.name,
        memo: entry.memo,
        rating: entry.rating,
        bookId,
        cmmId: entry.cmmId,
        cmmUpdatedAt: entry.cmmUpdatedAt,
        lat: entry.lat,
        lon: entry.lon,
        // (ピースG0) 取り込んだメモにも OSM タグを持たせる（undefined で tags: null）
        tags: entry.tags,
      })
    } else {
      // update-memo: リモートが新しい場合、既存メモの内容を上書きする。
      // undefined のフィールドは既存値を維持する（patch に含めない）
      // (Issue #76 W3) 対象メモは entry の cmmId で特定し、そのメモ自身の bookId を
      // 書き戻し先にする。cmmId で特定できない場合は従来どおり entry.bookId で解決する。
      // book_key 一致での名前変更 / bookKey 引き継ぎは解決したブックに別途適用する。
      let targetBookId
      const targetMemo = isValidCmmId(entry.cmmId)
        ? loadMemocho().find((m) => m != null && isValidCmmId(m.cmmId) && m.cmmId === entry.cmmId)
        : null
      if (targetMemo != null && targetMemo.bookId != null) {
        targetBookId = targetMemo.bookId
        applyBookChanges(entry, scrapbooks)
      } else {
        targetBookId = resolveImportedBook(entry, scrapbooks)
        if (targetBookId == null) continue
      }
      const patch = { bookId: targetBookId }
      if (entry.name !== undefined) patch.name = entry.name === '' ? '名称なし' : String(entry.name)
      if (entry.memo !== undefined) patch.memo = String(entry.memo)
      if (entry.rating !== undefined) patch.rating = entry.rating
      // (ピースG0) tags 項目がある Activity だけ tags を上書きする。
      // 無い場合はローカル側の tags を維持する
      if (entry.tags !== undefined) patch.tags = entry.tags
      if (isValidCmmId(entry.cmmId)) patch.cmmId = entry.cmmId
      if (typeof entry.cmmUpdatedAt === 'string' && entry.cmmUpdatedAt !== '') {
        patch.cmmUpdatedAt = entry.cmmUpdatedAt
      }
      // (Issue #76 W3) 書き戻しは所属冊子に限定する
      memocho.updateItemFields(entry.key, patch, targetBookId)
    }
  }
  return { unresolved }
}

/**
 * 既にあるブックへの改名 / bookKey 引き継ぎを行う（新規作成はしない）。
 * - entry.renameBookName があればそのブックの名前をリモートの名前に変更する
 *   （book_key が一致し、リモートの名前がローカル名と違う「名前変更が届いた」場合）
 * - entry.inheritBookKey があればそのブックの bookKey をリモートの book_key に引き継ぐ
 * ブックが既に削除されている場合は変更しない
 */
function applyBookChanges(entry, scrapbooks) {
  if (entry.bookId == null || entry.bookId === '') return
  if (!loadScrapbooks().some((b) => b.id === entry.bookId)) return
  if (entry.renameBookName != null) {
    scrapbooks.rename(entry.bookId, entry.renameBookName)
  }
  if (entry.inheritBookKey) {
    scrapbooks.setBookKey(entry.bookId, entry.inheritBookKey)
  }
}

/**
 * 取り込みエントリが指すブックの ID を解決する。
 *
 * - createBook（リモートのブック名がローカルに無い）: 同名のブックがあれば
 *   それを再利用（今回の同期内で先に作成したものも含む）、無ければ
 *   その名前で新規作成して公開（public: true）にする。リモートの book_key を
 *   そのブックに引き継ぐ（inheritBookKey）。作成できない場合
 *   （ピースH: ブック数の上限 100 冊に達している）は「デフォルト」に
 *   フォールバックする（メモ自体は取り込む）
 * - 通常: entry.bookId。ブックが既に削除されている場合は 'default' にフォールバック。
 *   改名 / bookKey 引き継ぎは applyBookChanges で行う
 */
function resolveImportedBook(entry, scrapbooks) {
  if (entry.createBook === true) {
    const books = loadScrapbooks()
    const keyed = entry.inheritBookKey && books.find((b) => b.bookKey === entry.inheritBookKey)
    if (keyed) return keyed.id
    if (entry.bookFromSnapshot) return DEFAULT_BOOK_ID
    const existing = books.find((b) => b.name === entry.bookName)
    if (existing) {
      if (entry.inheritBookKey) scrapbooks.setBookKey(existing.id, entry.inheritBookKey)
      return existing.id
    }
    const created = scrapbooks.create(entry.bookName)
    // (ピースH) 上限（100冊）で新規作成できない場合は「デフォルト」に入れる
    // （メモ自体は取り込む）
    if (!created) return DEFAULT_BOOK_ID
    scrapbooks.setPublic(created.id, true)
    // リモートの book_key を引き継ぐ
    if (entry.inheritBookKey) scrapbooks.setBookKey(created.id, entry.inheritBookKey)
    return created.id
  }
  applyBookChanges(entry, scrapbooks)
  if (entry.bookId == null || entry.bookId === '') return DEFAULT_BOOK_ID
  if (!loadScrapbooks().some((b) => b.id === entry.bookId)) return DEFAULT_BOOK_ID
  return entry.bookId
}

/**
 * created/updated の書き戻し先（所属冊子）を解決する。
 * (Issue #76 W3) localBookId（送信元メモの bookId）を最優先で使う。localBookId が
 * 無い場合は冊子名で引き、名目で一意に決まる場合（一致が1冊だけ）だけ返す。
 * 同名が複数ある、または該当が無い場合は null を返す（書き戻しを行わない）。
 */
function resolveWriteBackBook(activity, books) {
  const list = Array.isArray(books) ? books : []
  const localBookId = activity.localBookId
  if (typeof localBookId === 'string' && localBookId !== '') {
    if (list.some((b) => b != null && b.id === localBookId)) return localBookId
  }
  const name = activity.book
  if (typeof name !== 'string' || name === '') return null
  const matches = list.filter((b) => b != null && b.name === name)
  if (matches.length === 1) return matches[0].id
  return null
}
