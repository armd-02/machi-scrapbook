import { useEffect, useState } from 'react'
import { normalizeBookId, DEFAULT_BOOK_ID } from '../utils/scrapbooks'

/**
 * 登録先冊子（メモを追加する際の所属冊子）の状態管理フック。
 *
 * useMemocho / useScrapbooks と同じ構造: モジュールレベルのストア＋購読。
 *
 *   - モジュール変数 storeBookId が唯一の正（登録先冊子の ID。未選択は空文字）
 *   - すべての変更は setStore() 経由で localStorage（REGISTRATION_BOOK_STORAGE_KEY）へ保存しつつ
 *     購読者（各フックインスタンス）に通知する
 *
 * したがって、検索一覧タブで選んだ登録先冊子が、施設詳細シートなど他の
 * コンポーネントでも即座に反映される。
 *
 * 未選択を区別する画面は selectedRegistrationBookId を使う。
 */

export const REGISTRATION_BOOK_STORAGE_KEY = 'machi-registration-book-v1'

// null は「まだ読み込みしていない」の意味。初回アクセスで localStorage から読む。
let storeBookId = null
const listeners = new Set()

function getStore() {
  if (storeBookId === null) storeBookId = loadRegistrationBook()
  return storeBookId
}

function setStore(bookId) {
  storeBookId = bookId
  try {
    localStorage.setItem(REGISTRATION_BOOK_STORAGE_KEY, bookId)
  } catch {
    // localStorage の容量超過など。メモリ上の状態は保ち、通知も続ける
  }
  listeners.forEach((listener) => listener(bookId))
}

function loadRegistrationBook() {
  let raw
  try {
    raw = localStorage.getItem(REGISTRATION_BOOK_STORAGE_KEY)
  } catch {
    return ''
  }
  return raw || ''
}

/**
 * テスト用のヘルパー。インメモリ状態を忘れ、
 * 次のアクセス時に localStorage から読み直させる。
 * テスト間で localStorage を clear した後に呼ぶこと。
 */
export function resetRegistrationBookStore() {
  storeBookId = null
}

/**
 * 登録先冊子（メモを追加する際の所属冊子）の ID とその setter を返す。
 *
 * 戻り値:
 *   registrationBookId   現在の登録先冊子 ID（不正値は 'default' に正規化済み）
 *   setRegistrationBookId(id)   登録先冊子を変更する。不正値は 'default' に正規化して保存する。
 */
export function useRegistrationBook() {
  const [registrationBookId, setRegistrationBookIdState] = useState(getStore)

  useEffect(() => {
    const listener = (next) => setRegistrationBookIdState(next)
    listeners.add(listener)
    return () => listeners.delete(listener)
  }, [])

  return {
    registrationBookId: registrationBookId || DEFAULT_BOOK_ID,
    selectedRegistrationBookId: registrationBookId,

    /** 登録先冊子を変更する。不正値は 'default' に正規化する */
    setRegistrationBookId: (id) => setStore(normalizeBookId(id)),
  }
}
