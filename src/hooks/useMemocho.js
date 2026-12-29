import { useEffect, useMemo, useState } from 'react'
import {
  addMemocho,
  addMemochoBulk,
  addCopiedBookMemos,
  activeItems,
  hasMemocho,
  hasMemochoInBook,
  loadMemocho,
  memochoKeyOf,
  mergeMemocho,
  removeMemocho,
  restoreMemocho,
  saveMemocho,
  trashItems,
  trashMemocho,
  trashMemochoBulk,
  moveBookItems,
  updateBook,
  updateMapImage,
  updateRating,
  updateMemo,
  updateItemFields,
  updateLocalFacility,
  migrateLocalFacility,
  addImportedMemo
} from '../utils/memocho'
import { addCmmTombstones, cmmIdsOf, isValidCmmId } from '../utils/cmmTombstones'
import { normalizeBookId } from '../utils/scrapbooks'
import { deriveAchievements, recordAchievement } from '../utils/achievementStore'
import { markUnsynced } from '../utils/unsyncedFlag'

/**
 * まちメモ帳の状態管理フック（第2ピース）
 *
 * モジュールレベルのストア＋購読という単純な仕組みで、
 * 複数のコンポーネントが同時にフックを使っても状態が常に同期する。
 *
 *   - モジュール変数 storeItems が唯一の正（アイテム配列）
 *   - すべての変更は setStore() 経由で、localStorage へ保存しつつ
 *     購読者（各フックインスタンス）に通知する
 *   - 各フックインスタンスは useEffect で購読し、自分の state を更新する
 *
 * したがって、施設カードで追加した瞬間に、施設詳細シートや
 * その他タブのフックも即座に新しい items を持つようになる。
 */

// null は「まだ読み込みしていない」の意味。初回アクセスで localStorage から読む。
let storeItems = null
const listeners = new Set()
// 直前の localStorage 保存の成否（true=成功 / false=容量超過などで失敗）。
// setStore が保存を試みたあとに更新され、呼び出し側は isLastSaveOk() で参照できる。
let lastSaveOk = true

function getStore() {
  if (storeItems === null) storeItems = loadMemocho()
  return storeItems
}

function setStore(items, { keepOnFailure = true } = {}) {
  let ok = true
  try {
    saveMemocho(items)
  } catch {
    // localStorage の容量超過など。メモリ上の状態は保ち、通知も続ける
    // （保存できなかった分は再読み込みで消えるが、操作で落とさない）
    ok = false
  }
  lastSaveOk = ok
  if (!ok && !keepOnFailure) return false
  storeItems = items
  listeners.forEach((listener) => listener(items))
  // (unsynced-indicator) 「未同期の変更」フラグは保存の中心経路で立てる
  // （ユーザー依頼 2026-12-17）。同期成功時に clearUnsynced で下ろす（useCmmSync）。
  markUnsynced()
  // 実績の遡及判定: メモ帳の変更のたびに最新データから一度チェックする
  // （共通経路 here に置く。books は省くため冊子系の実績は useScrapbooks 側と
  // 起動時チェックで判定される）。失敗してもメモ帳の操作には影響させない
  try {
    deriveAchievements({ memoItems: items })
  } catch {
    // 実績判定の失敗は無視
  }
  return ok
}

// 直前の localStorage 保存が成功したかを参照する。
// toggle などの呼び出し直後に確認し、永続化失敗を検出できる（メモリ上の状態は保たれる）。
export function isLastSaveOk() {
  return lastSaveOk
}

/**
 * モジュールストアの現在のアイテム配列を返す（#77 第3段階-1）。
 * メモ帳アイテムの唯一の正は storeItems なので、起動時の照会スイープなど
 * フックの外からアイテムを読むときもこちらを使う（loadMemocho() を直接読まない）。
 */
export function getMemochoStoreItems() {
  return getStore()
}

/**
 * モジュールストアを丸ごと置き換える（#77 第3段階-1）。
 * localStorage への保存と購読者（全フックインスタンス）への通知を伴う。
 * guildResolve の付け替えなど、フック外からアイテムを書き換えるときに使う。
 * loadMemocho() で読んで saveMemocho() で書く方式は画面とずれるため不可。
 */
export function replaceMemochoStore(items) {
  return setStore(items)
}

/**
 * テスト用のヘルパー。インメモリ状態を忘れ、
 * 次のアクセス時に localStorage から読み直させる。
 * テスト間で localStorage を clear した後に呼ぶこと。
 */
export function resetMemochoStore() {
  storeItems = null
}

/**
 * まちメモ帳の状態と変更操作を返す。
 *
 * 戻り値:
 *   items          現在のアイテム配列（React state。アクティブ＋ごみ箱。購読で自動更新）
 *   active         アクティブ（deletedAt が無い）アイテムの配列（表示・絞り込み・CSV の対象）
 *   trashItems     ごみ箱（deletedAt 付き）アイテムの配列
 *   has(key, bookId?)       キー（'node/123' 形式）がアクティブに登録済みかを返す（ごみ箱は未登録扱い）。
 *                           bookId を渡すとその冊子にのみ登録されているか返す（未指定なら全冊子）
 *   add(result)    検索結果を追加。追加・復元したら true（アクティブ重複なら false）
 *   addLocal(facility, bookId)   ローカル施設（type 'local'）を指定冊子へ追加。
 *                                 addMemocho を复用（同一冊子のアクティブ重複なら false、
 *                                 ごみ箱からの復元は true）。Issue #77 第1段階-2
 *   updateLocal(key, patch)      ローカル施設の施設情報（name/lat/lon/tags）を更新する。
 *                                 キーを持つ全アイテム（冊子・ごみ箱状態を問わない）に反映。Issue #77 第1段階-4
 *   migrateLocal(uuid, osmType, osmId) ローカル施設を確定 OSM ID へ付け替える。
 *                                 戻り値: { migratedCount, conflictCount }。Issue #77 第3段階-2
 *   remove(key, bookId?)    キーのアイテムを完全に削除。削除できたら true（存在しなければ false）。
 *                           bookId を渡すとその冊子にのみ削除する（未指定なら全冊子）
 *                  削除したアイテムに cmmId がある場合、墓碑リスト（cmmTombstones.js）に記録する
 *   trash(key, bookId?)     論理削除（deletedAt を付けてごみ箱へ）。できたら true（墓碑は記録しない）
 *                           bookId を渡すとその冊子にのみ適用する（未指定なら全冊子）
 *   restore(key, bookId?)   ごみ箱から復元（deletedAt を除去）。できたら true
 *                           bookId を渡すとその冊子のごみ箱から復元する（未指定なら全冊子）
 *   toggle(result, bookId?) 未登録なら追加、ごみ箱なら復元して指定冊子に入れる（'added'）。
 *                           登録済みならごみ箱へ（'removed'）。bookId 未指定なら既定冊子（'default'）。
 *                           指定冊子単位で動作し、他冊子の登録には影響しない（Issue #76 第3段階）
 *   addMany(sources, bookId) 検索結果を指定冊子へ一括登録する。
 *                           保存に成功した追加・復元の件数を返す
 *   trashMany(keys, bookId)  （一括）複数キーを指定冊子の範囲でごみ箱へ（trashMemocho を畳み込み・
 *                           ストア更新は1回）。実際にごみ箱へ移った件数を返す
 *   setMemo(key, text, bookId?)  そのキーのメモ文字列を差し替える（bookId 指定ならその冊子のみ）
 *   setMapImage(key, dataUrl, bookId?)  そのキーのアイテムに地図サムネイル（dataURL）を保存する
 *                                     （bookId 指定ならその冊子のみ）
 *   setRating(key, rating, bookId?)  そのキーのアイテムの評価（0〜5 の整数、0 ＝ 未評価）を保存する
 *                                    （範囲外の値は無視される。bookId 指定ならその冊子のみ）
 *   setBook(key, bookId, fromBookId?)  そのキーのアイテムの所属ブック（bookId）を変更する。
 *                                      戻り値: 移動したら true、衝突（指定ブックに同じキーが
 *                                      既に登録済み）なら false
 *   importItems(items)  読み込み用アイテム配列を合流。{ added, skipped }（件数）を返す
 *   setItems(next)     アイテム配列を全体置き換える（復元などの一括適用用）。件数を返す
 *   wipeAll()      アクティブ＋ごみ箱の全件を完全に削除。消去した件数を返す。
 *                  cmmId がある全アイテムの ID を墓碑リストに記録する
 *   emptyTrash()   ごみ箱の全件を完全に削除。削除した件数を返す。
 *                  cmmId があるごみ箱アイテムの ID を墓碑リストに記録する
 *   moveBook(fromBookId, toBookId)  指定ブックの全アイテムを別のブックへ移す（true/false）
 *   setPublic 等のブック操作は useScrapbooks 側にある
 */
export function useMemocho({ subscribe = true } = {}) {
  const [items, setItems] = useState(getStore)
  const active = useMemo(() => activeItems(items), [items])

  useEffect(() => {
    if (!subscribe) return undefined
    // 購読を再開したときは、休止中に加わった変更も反映する。
    setItems(getStore())
    const listener = (next) => setItems(next)
    listeners.add(listener)
    return () => listeners.delete(listener)
  }, [subscribe])

  return {
    items,

    // 通常の一覧表示・件数・絞り込み・CSV 書き出しの対象（アクティブのみ）
    active,

    // ごみ箱ビューで使うアイテム
    trashItems: trashItems(items),

    // bookId を渡すとその冊子にのみ登録されているかを返す（未指定なら全冊子）
    has: (key, bookId) => bookId == null ? hasMemocho(items, key) : hasMemochoInBook(items, key, bookId),

    add: (result) => {
      const current = getStore()
      const next = addMemocho(current, result)
      const added = next !== current
      if (added) setStore(next)
      return added
    },

    // (#77 第1段階-2) ローカル施設（type 'local'）を指定冊子へ追加。
    // addMemocho を复用する（同一冊子のアクティブ重複なら false、ごみ箱からの復元は true）
    addLocal: (facility, bookId) => {
      const current = getStore()
      const next = addMemocho(current, facility, bookId)
      const added = next !== current
      if (added) setStore(next)
      return added
    },

    // (#77 第1段階-4) ローカル施設（type 'local'）の施設情報（name/lat/lon/tags）を更新する。
    // キーを持つ全アイテム（冊子・ごみ箱状態を問わない）に一貫して反映する。
    // 変更した場合は true、変更なしなら false を返す
    updateLocal: (key, patch) => {
      const current = getStore()
      const next = updateLocalFacility(current, key, patch)
      const changed = next !== current
      if (changed) setStore(next)
      return changed
    },

    // (#77 第3段階-2) ローカル施設を確定 OSM ID へ付け替える（migrateLocalFacility 経由・
    // ストア保存＋購読者通知つき）。戻り値: { migratedCount, conflictCount }
    migrateLocal: (uuid, osmType, osmId) => {
      const current = getStore()
      const { items: next, migratedCount, conflictCount } = migrateLocalFacility(
        current,
        uuid,
        osmType,
        osmId,
      )
      if (next !== current) setStore(next)
      return { migratedCount, conflictCount }
    },

    // 完全削除（ハード削除）。ごみ箱の完全削除・全消去の内部で使う。
    // 削除するアイテムに cmmId がある場合、墓碑リストに記録する（CMM 同期用）
    // bookId を渡すとその冊子にのみ削除する（未指定なら全冊子）
    remove: (key, bookId) => {
      const current = getStore()
      const victim = bookId == null
        ? current.find((item) => memochoKeyOf(item) === key)
        : current.find(
            (item) => memochoKeyOf(item) === key && normalizeBookId(item.bookId) === normalizeBookId(bookId),
          )
      const next = removeMemocho(current, key, bookId)
      const removed = next.length < current.length
      if (removed) {
        if (victim && isValidCmmId(victim.cmmId)) addCmmTombstones([victim.cmmId])
        // 完全削除はデータに残らないため、実績（はじめてのメモ削除）はここで明示的に記録する
        // （論理削除は deletedAt から deriveAchievements が検出する）
        recordAchievement('first-delete')
        setStore(next)
      }
      return removed
    },

    // 論理削除: 該当キーのアクティブアイテムを deletedAt を付けてごみ箱へ
    // bookId を渡すとその冊子にのみ適用する（未指定なら全冊子）
    trash: (key, bookId) => {
      const current = getStore()
      const next = trashMemocho(current, key, bookId)
      const trashed = next !== current
      if (trashed) setStore(next)
      return trashed
    },

    // ごみ箱から復元（deletedAt を除去）
    // bookId を渡すとその冊子のごみ箱から復元する（未指定なら全冊子）
    restore: (key, bookId) => {
      const current = getStore()
      const next = restoreMemocho(current, key, bookId)
      const restored = next !== current
      if (restored) setStore(next)
      return restored
    },

    // 保存失敗時はストアを更新せず、同じ選択内容でやり直せるようにする。
    addMany: (sources, bookId) => {
      const current = getStore()
      const { items: next, added } = addMemochoBulk(current, sources, bookId)
      return added > 0 && setStore(next, { keepOnFailure: false }) ? added : 0
    },

    // 「全て削除」など、複数キーを一括でごみ箱へ移す（trashMemocho を畳み込み、
    // ストア更新は1回）。bookId を渡すとその冊子のみ。実際にごみ箱へ移った件数を返す
    trashMany: (keys, bookId) => {
      const current = getStore()
      const { items: next, trashed } = trashMemochoBulk(current, keys, bookId)
      if (trashed > 0) setStore(next)
      return trashed
    },

    // 「メモ帳に追加」トグル。指定冊子単位（bookId 未指定なら既定冊子 'default'）。
    // 登録済みならその冊子のみを ごみ箱へ（論理削除）、ごみ箱にあるならその冊子へ復元、
    // 無ければその冊子へ追加。addMemocho はごみ箱の復元を内包している。
    // 他冊子に同じ施設があっても影響しない（Issue #76 第3段階）。
    toggle: (result, bookId) => {
      const current = getStore()
      const key = memochoKeyOf(result)
      const book = normalizeBookId(bookId)
      if (hasMemochoInBook(current, key, book)) {
        setStore(trashMemocho(current, key, book))
        return 'removed'
      }
      const next = addMemocho(current, result, book)
      if (next === current) return null // 不正な source（type/id 不足）は何もしない
      setStore(next)
      return 'added'
    },

    // bookId を渡すとその冊子にのみ適用する（未指定なら全冊子）
    setMemo: (key, text, bookId) => {
      const current = getStore()
      setStore(updateMemo(current, key, text, bookId))
    },

    /** そのキーのアイテムに地図サムネイル（dataURL）を保存する。bookId を渡すとその冊子にのみ保存する */
    setMapImage: (key, dataUrl, bookId) => {
      const current = getStore()
      setStore(updateMapImage(current, key, dataUrl, bookId))
    },

    /** そのキーのアイテムの評価（0〜5 の整数、0 ＝ 未評価）を保存する。範囲外の値は無視される。
     *  bookId を渡すとその冊子にのみ適用する（未指定なら全冊子） */
    setRating: (key, rating, bookId) => {
      const current = getStore()
      setStore(updateRating(current, key, rating, bookId))
    },

    /**
     * 指定のスクラップブックの全アイテム（ごみ箱含む）を別のブックへ移す。
     * ブック削除のときに使う（そのブックのメモを「デフォルト」へ移す）。
     * 移動した件数があれば true を返す。
     */
    moveBook: (fromBookId, toBookId) => {
      const current = getStore()
      const next = moveBookItems(current, fromBookId, toBookId)
      const moved = next !== current
      if (moved) setStore(next)
      return moved
    },

    /**
     * そのキーのアイテムの所属ブック（bookId）を変更する。
     * カテゴリ編集モード中のカード側セレクトで使う。空でない文字列以外は無視される。
     * fromBookId を渡すと「現在の所属ブック」を明示する（同じブックへの選択は衝突ではない）。
     * 戻り値: 移動したら true、衝突（指定ブックに同じキーが既に登録済み）なら false
     */
    setBook: (key, bookId, fromBookId) => {
      const current = getStore()
      // (Issue #76) fromBookId を渡すことで、同じ施設が複数冊子に
      // 登録されている場合でも、該当冊子の登録のみを移動する
      const next = updateBook(current, key, bookId, fromBookId)
      const moved = next !== current
      if (moved) setStore(next)
      return moved
    },

    /**
     * (Issue #76 第2段階) 公開データ（表示アイテム）の全施設を指定のブックに複製する。
     * cmmId / cmmUpdatedAt は引き継がない。同一ブック内の重複は排除される。
     * 戻り値: { added, ok }（added は実際に追加された件数、ok は保存ができたか）
     */
    copyBookMemos: (source, bookId) => {
      const current = getStore()
      const next = addCopiedBookMemos(current, source, bookId)
      const added = next.length - current.length
      // added > 0 のときのみ保存を試み、その成否（localStorage 容量超過など）を ok として返す
      const ok = added > 0 ? setStore(next) : true
      if (!ok) {
        // (Issue #76) 保存に失敗した場合はメモリ上の追加も取り消し、
        // 永続化できなかった追加が画面上だけ残る状態にしない
        setStore(current)
      }
      return { added, ok }
    },

    /**
     * そのキーのアイテムの指定フィールドを patch で置き替える（浅いマージ）。
     * CMM 同期の結果反映（cmmId/cmmUpdatedAt などの複数フィールド同時更新）で使う。
     * bookId を渡すと同じキーの複数冊子登録のうち該当冊子のみを更新する
     * （Issue #76 V4）。未指定の場合は全冊子の該当キーを更新する。
     * 該当アイテムが無い・変更が無い場合は false、反映された場合は true を返す。
     */
    updateItemFields: (key, patch, bookId) => {
      const current = getStore()
      const next = updateItemFields(current, key, patch, bookId)
      const changed = next !== current
      if (changed) setStore(next)
      return changed
    },

    /**
     * CMM 同期の取り込み（new-memo）エントリから新しいアイテムを追加する。
     * 追加できたら true（キー重複・不正エントリなら false）。
     */
    addImported: (entry) => {
      const current = getStore()
      const next = addImportedMemo(current, entry)
      const added = next !== current
      if (added) setStore(next)
      return added
    },

    /**
     * アイテム配列を全体置き換える（復元などの一括適用用）。
     * 同じ配列を渡した場合は何もしない。置換した件数を返す。
     */
    setItems: (next) => {
      const current = getStore()
      if (next === current) return current.length
      setStore(next)
      return next.length
    },

    /**
     * 読み込み用。parseMemochoJSON() 等で得たアイテム配列を合流する。
     * キー重複は既存を優先（mergeMemocho と同じ規則）。
     * 戻り値: { added, skipped }
     *   - added:   実際に追加された件数
     *   - skipped: キー重複で追加しなかった件数
     * 追加がある場合、状態（全フックインスタンス）と localStorage へ反映される。
     */
    importItems: (importedItems) => {
      const current = getStore()
      const { items: next, added, skipped } = mergeMemocho(current, importedItems)
      if (added.length > 0) setStore(next)
      return { added: added.length, skipped }
    },

    /**
     * 「まちメモ帳をすべて削除」。アクティブ＋ごみ箱の全件を完全に削除する。
     * cmmId がある全アイテムの ID を墓碑リストに記録し、消去した件数を返す。
     */
    wipeAll: () => {
      const current = getStore()
      const count = current.length
      if (count > 0) addCmmTombstones(cmmIdsOf(current))
      // 全消去もメモの削除なので実績を記録する（データは消えるため遡及では検出不可）
      if (count > 0) recordAchievement('first-delete')
      setStore([])
      return count
    },

    /**
     * 「ごみ箱を空にする」。deletedAt 付き（ごみ箱）のみを完全に削除する。
     * cmmId があるごみ箱アイテムの ID を墓碑リストに記録し、削除した件数を返す。
     */
    emptyTrash: () => {
      const current = getStore()
      const kept = activeItems(current)
      const removed = current.length - kept.length
      if (removed > 0) {
        addCmmTombstones(cmmIdsOf(trashItems(current)))
        recordAchievement('first-delete')
        setStore(kept)
      }
      return removed
    }
  }
}
