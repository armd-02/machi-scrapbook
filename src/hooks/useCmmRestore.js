import { useEffect, useState } from 'react'
import { useMemocho } from './useMemocho'
import { useScrapbooks } from './useScrapbooks'
import { restoreMemos } from '../utils/cmmRestore'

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
 *   - items: restoreMemos の戻り値の配列をメモ帳に反映（setItems）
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

  useEffect(() => {
    const listener = (next) => setState(next)
    listeners.add(listener)
    return () => listeners.delete(listener)
  }, [])

  /** 復元を実行し、結果をローカル状態へ反映する。エラーを投げずに result を返す */
  async function runRestore(session) {
    setStore({ status: 'restoring', result: null })
    let restoreResult
    try {
      restoreResult = await restoreMemos({
        memos: memocho.items,
        books: scrapbooks.books,
        session,
        createBook: (name) => {
          const book = scrapbooks.create(name)
          if (book) scrapbooks.setPublic(book.id, true)
          return book
        },
      })
    } catch (error) {
      // restoreMemos が CmmError を投げた場合: 反映できる結果が無いので
      // 空結果＋エラーとして扱う
      restoreResult = {
        books: scrapbooks.books,
        items: memocho.items,
        restoredBooks: 0,
        added: 0,
        updated: 0,
        skipped: 0,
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
    if (restoreResult.errors.length === 0) {
      // 取得成功: ローカルへ反映。 books は createBook カブールで既に保存済み
      if (restoreResult.items !== memocho.items) {
        memocho.setItems(restoreResult.items)
      }
    }
    setStore({ status: 'done', result: restoreResult })
    return restoreResult
  }

  function dismissResult() {
    setStore({ status: 'idle', result: null })
  }

  return { status, restoring: state.status === 'restoring', result: state.result, runRestore, dismissResult }
}
