import { bookTheme } from '../utils/bookThemes'
import { useEffect, useState } from 'react'
import { getMemochoStoreItems } from './useMemocho'
import { deriveAchievements } from '../utils/achievementStore'
import { markUnsynced } from '../utils/unsyncedFlag'
import {
  createBook,
  deleteBook,
  loadScrapbooks,
  renameBook,
  saveScrapbooks,
  setBookPublic,
  setBookKey,
  setBookDescription,
  DEFAULT_BOOK_ID
} from '../utils/scrapbooks'

/**
 * スクラップブック（メモのカテゴリ）の状態管理フック
 *
 * useMemocho と同じ構造: モジュールレベルのストア＋購読。
 *
 *   - モジュール変数 storeBooks が唯一の正（ブック配列。既定ブックは先頭）
 *   - すべての変更は setStore() 経由で localStorage へ保存しつつ
 *     購読者（各フックインスタンス）に通知する
 *
 * したがって、メモ帳のバーで作成したブックが、他のコンポーネントでも
 * 即座に反映される。
 */

// null は「まだ読み込みしていない」の意味。初回アクセスで localStorage から読む。
let storeBooks = null
const listeners = new Set()
// 直前の localStorage 保存の成否（true=成功 / false=容量超過などで失敗）。
// setStore が保存を試みたあとに更新され、呼び出し側は isLastSaveOk() で参照できる。
let lastSaveOk = true

function getStore() {
  if (storeBooks === null) storeBooks = loadScrapbooks()
  return storeBooks
}

function setStore(books, { requireSave = false } = {}) {
  let ok = true
  try {
    saveScrapbooks(books)
  } catch {
    // localStorage の容量超過など。メモリ上の状態は保ち、通知も続ける
    ok = false
  }
  lastSaveOk = ok
  if (requireSave && !ok) return false
  storeBooks = books
  listeners.forEach((listener) => listener(books))
  // (unsynced-indicator) 「未同期の変更」フラグは保存の中心経路で立てる
  // （ユーザー依頼 2026-12-17）。同期成功時に clearUnsynced で下ろす（useCmmSync）。
  markUnsynced()
  // 実績の遡及判定: 冊子の変更（作成・公開設定など）のたびに最新データ全体から
  // 一度チェックする（共通経路 here）。メモ側の実績（市町村・件数など）は
  // useMemocho 側の共通経路で判定済みだが、念のため全体を再判定して
  // 冊子系（初冊子・5冊・公開）を確定させる。失敗しても冊子の操作には影響させない
  try {
    deriveAchievements({ memoItems: getMemochoStoreItems(), books })
  } catch {
    // 実績判定の失敗は無視
  }
  return ok
}

/**
 * 直前の localStorage 保存が成功したかを参照する。
 * create などの呼び出し直後に確認し、永続化失敗を検出できる（メモリ上の状態は保たれる）。
 */
export function isLastSaveOk() {
  return lastSaveOk
}

/**
 * テスト用のヘルパー。インメモリ状態を忘れ、
 * 次のアクセス時に localStorage から読み直させる。
 * テスト間で localStorage を clear した後に呼ぶこと。
 */
export function resetScrapbooksStore() {
  storeBooks = null
}

/**
 * スクラップブックの状態と変更操作を返す。
 *
 * 戻り値:
 *   books    現在のブック配列（既定ブック「デフォルト」が常に先頭）
 *   create(name)   新規ブックを作成。作成できたブック（{ id, name, createdAt, public }）を返す。
 *                  名前が空の場合は何もしないで null を返す
 *   rename(id, name)  ブックの名前を変更。変更できたら true（空名前・ID不存在は false）
 *   remove(id)       ブックを削除。削除できたら true。「デフォルト」は削除不可（常に false）
 *   setPublic(id, isPublic)  ブックの公開設定（public）を切り替える。変更できたら true。
 *                  「デフォルト」ブックも含め全ブックが対象（削除不可の制限とは無関係）
 *   setBookKey(id, bookKey)  ブックの bookKey を引き継ぐ。変更できたら true。
 *                  空文字・非文字列の bookKey は変更しない
 *   setDescription(id, description)  ブックの説明文を設定。保存できたら true。
 *                  空文字可（説明文の消去）。非文字列の description は変更しない
 */
export function useScrapbooks() {
  const [books, setBooks] = useState(getStore)

  useEffect(() => {
    const listener = (next) => setBooks(next)
    listeners.add(listener)
    return () => listeners.delete(listener)
  }, [])

  return {
    books,

    setSyncMetadata: (id, { description, cmmDescription, cmmPublic, theme, cmmTheme }) => {
      const current = getStore()
      const book = current.find((entry) => entry.id === id)
      if (!book || (book.description === description && book.cmmDescription === cmmDescription
        && book.cmmPublic === cmmPublic && (theme == null || (book.theme === theme && book.cmmTheme === cmmTheme)))) return
      setStore(current.map((entry) => entry.id === id ? { ...entry, description, cmmDescription, cmmPublic, ...(theme != null && { theme, cmmTheme }) } : entry))
    },

    /** 新規ブックを作成する。作成されたブックを返す（名前が空なら null） */
    create: (name, theme, { requireSave = false } = {}) => {
      const current = getStore()
      const next = createBook(current, name, theme)
      if (next === current) return null
      if (!setStore(next, { requireSave }) && requireSave) return null
      return next[next.length - 1]
    },

    setTheme: (id, value, cmmTheme) => {
      const theme = bookTheme(value)
      setStore(getStore().map((book) => book.id === id
        ? { ...book, theme, ...(cmmTheme && { cmmTheme }) }
        : book))
    },

    /** 選択中のブックの名前を変更する。変更できたら true */
    rename: (id, name) => {
      const current = getStore()
      const next = renameBook(current, id, name)
      if (next === current) return false
      return setStore(next, { requireSave: true })
    },

    /** ブックを削除する。「デフォルト」は削除できない（false を返す） */
    remove: (id) => {
      if (id === DEFAULT_BOOK_ID) return false
      const current = getStore()
      const next = deleteBook(current, id)
      if (next === current) return false
      setStore(next)
      return true
    },

    /**
     * ブックの公開設定（public）を切り替える。変更できたら true。
     * 「デフォルト」ブックも含め全ブックが対象（削除不可の制限とは無関係）。
     * 保存は即座に localStorage へ反映される。
     */
    setPublic: (id, isPublic) => {
      const current = getStore()
      const next = setBookPublic(current, id, isPublic)
      if (next === current) return false
      setStore(next)
      return true
    },

    /**
     * ブックの bookKey を引き継ぐ。変更できたら true。
     * 空文字・非文字列の bookKey は変更しない。
     * 保存は即座に localStorage へ反映される。
     */
    setBookKey: (id, bookKey) => {
      const current = getStore()
      const next = setBookKey(current, id, bookKey)
      if (next === current) return false
      setStore(next)
      return true
    },

    /**
     * ブックの説明文（description）を設定する。変更できたら true。
     * 空文字列可（説明文の消去。空なら公開マップで非表示）。
     * 非文字列の description・ID不存在は変更しない。
     * 保存は即座に localStorage へ反映される。
     */
    setDescription: (id, description) => {
      const current = getStore()
      const next = setBookDescription(current, id, description)
      if (next === current) return false
      setStore(next)
      return isLastSaveOk()
    }
  }
}
