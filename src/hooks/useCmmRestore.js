import { useEffect, useRef, useState } from 'react'
import { useMemocho, isLastSaveOk } from './useMemocho'
import { useScrapbooks } from './useScrapbooks'
import { restoreMemos } from '../utils/cmmRestore'
import { loadScrapbooks } from '../utils/scrapbooks'

/**
 * CMM 公開冊子復元フック（Issue #75）
 *
 * cmmRestore.js の restoreMemos と、その結果のローカルへの反映
 * （メモ・ブック）をまとめる。読み取り専用で、CMM への書き込み（作成・更新・
 * 削除）は一切行わない。墓碑リスト・最終同期日時（lastSyncAt）も変更しない。
 *
 * 状態はモジュールレベルで管理する（useMemocho と同じ構造）。HeaderMenu と
 * MemochoSection の両方のフックインスタンスが共有し、OAuth 復帰後に
 * MemochoSection 側で復元が完了しても HeaderMenu の結果通知に反映される
 * ようにする。
 *
 * 戻り値:
 *   status      'idle' | 'restoring' | 'done'
 *   restoring   status === 'restoring'（ボタンの無効化・ラベル切替に使う）
 *   result      直近の復元結果。未復元なら null
 *   runRestore(session)  OSM ログイン済みセッションで復元し、結果を返す
 *   dismissResult()  結果表示を消す（status → 'idle'、result → null）
 *
 * 結果反映:
 *   - items: restoreMemos の戻り値の配列をスクラップブックに反映（setItems）
 *   - books: 新規作成したブックは createBook カブールで useScrapbooks の
 *     create/setPublic 経由で即座に保存済み（public: true）
 */

// null は「まだ読み込みしていない」の意味。
let storeState = { status: 'idle', result: null }
const listeners = new Set()

function setStore(state) {
  storeState = state
  listeners.forEach((listener) => listener(state))
}

/**
 * テスト用のヘルパー。インメモリ状態を忘れ、
 * 次のアクセス時に初期状態へ戻す。
 */
export function resetCmmRestoreStore() {
  storeState = { status: 'idle', result: null }
}

export function useCmmRestore() {
  const memocho = useMemocho()
  const scrapbooks = useScrapbooks()
  const [state, setState] = useState(() => storeState)
  // 復元は非同期で、開始時に掴んだ closure の items/books が stale になる可能性がある。
  // 毎回最新の hook 値を ref に保持し、実行中は ref から読み取る。
  const memochoRef = useRef(memocho)
  const scrapbooksRef = useRef(scrapbooks)
  memochoRef.current = memocho
  scrapbooksRef.current = scrapbooks

  useEffect(() => {
    const listener = (next) => setState(next)
    listeners.add(listener)
    return () => listeners.delete(listener)
  }, [])

  /** 復元を実行し、結果をローカル状態へ反映する。エラーを投げずに result を返す */
  async function runRestore(session) {
    setStore({ status: 'restoring', result: null })
    const startItems = memochoRef.current.items

    // 指定の memos に対して復元を実行する（復元中の編集の保護で1回やり直す）
    const doRestore = async (memos) => {
      return restoreMemos({
        memos,
        books: scrapbooksRef.current.books,
        session,
        createBook: (name) => {
          const book = scrapbooksRef.current.create(name)
          if (book) scrapbooksRef.current.setPublic(book.id, true)
          return book
        },
      })
    }

    let restoreResult
    try {
      restoreResult = await doRestore(startItems)
    } catch (error) {
      // restoreMemos が CmmError を投げた場合: 反映できる結果が無いので
      // 空結果＋エラーとして扱う
      restoreResult = {
        books: scrapbooksRef.current.books,
        items: startItems,
        restoredBooks: 0,
        added: 0,
        updated: 0,
        skipped: 0,
        conflicts: 0,
        ambiguous: 0,
        privateSkipped: 0,
        detached: 0,
        defaultBookFallback: 0,
        errors: [{
          kind: 'network',
          status: null,
          code: null,
          message: String(error && error.message ? error.message : error),
          details: null,
        }],
      }
    }

    // 復元中の編集の保護: 開始時に捕捉した items と、反映直前の最新の items が
    // 異なる場合は、古い items を土台にした結果の上書きをしない。最新の items を
    // 土台に restoreMemos をやり直し（1回まで）。それでも変わった場合はエラー。
    if (restoreResult.errors.length === 0 && memochoRef.current.items !== startItems) {
      const latestItems = memochoRef.current.items
      const retryResult = await doRestore(latestItems)
      restoreResult = retryResult
      if (restoreResult.errors.length === 0 && memochoRef.current.items !== latestItems) {
        restoreResult = {
          ...restoreResult,
          errors: [{
            kind: 'concurrent',
            status: null,
            code: null,
            message: '復元中にスクラップブックが編集されました',
            details: null,
          }],
        }
      }
    }

    if (restoreResult.errors.length === 0) {
      // 取得成功: ローカルへ反映。 books は createBook カブールで既に保存済み
      if (restoreResult.items !== memochoRef.current.items) {
        memochoRef.current.setItems(restoreResult.items)
        // 保存の成否を確認。失敗していたら復元結果をエラーとして扱う
        if (!isLastSaveOk()) {
          restoreResult = {
            ...restoreResult,
            errors: [{
              kind: 'storage',
              status: null,
              code: null,
              message: 'スクラップブックの保存に失敗しました',
              details: null,
            }],
          }
        }
      }
      // book_key 一致での名前変更 / bookKey 引き継ぎを反映（createBook カブールでは
      // bookKey を直接設定できないため、復元完了後にローカルブックへ適用する）
      if (restoreResult.books) {
        const persisted = loadScrapbooks()
        for (const book of restoreResult.books) {
          const existing = persisted.find((b) => b != null && b.id === book.id)
          if (!existing) continue
          if (existing.name !== book.name) {
            scrapbooksRef.current.rename(book.id, book.name)
          }
          if (book.cmmTheme && (existing.theme !== book.theme || existing.cmmTheme !== book.cmmTheme)) {
            scrapbooksRef.current.setTheme(book.id, book.theme, book.cmmTheme)
          }
          if (existing.bookKey !== book.bookKey) {
            scrapbooksRef.current.setBookKey(book.id, book.bookKey)
          }
        }
      }
    }
    setStore({ status: 'done', result: restoreResult })
    return restoreResult
  }

  function dismissResult() {
    setStore({ status: 'idle', result: null })
  }

  return { status: state.status, restoring: state.status === 'restoring', result: state.result, runRestore, dismissResult }
}
