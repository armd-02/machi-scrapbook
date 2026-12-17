/**
 * (unsynced-indicator) 「未同期の変更」フラグ（ユーザー依頼 2026-12-17）
 *
 * 公開冊子に関わるローカル変更（メモの追加・削除・編集、冊子の公開切替・
 * 説明文・テーマ・名前など）があったことを示すフラグ。保存の中心経路
 * （useMemocho / useScrapbooks の setStore）で立て、同期成功時
 * （useCmmSync の executeSync、手動・背景どちらも lastSyncAt が確定したとき）
 * に下ろす。同期失敗時は立てたままになる。
 *
 * 変更箇所を個別には追わず、保存の中心経路でのみ立てる
 * （非公開冊子への変更でもフラグは立つが、表示側は公開冊子があるときだけ出す）。
 *
 * localStorage に永続化する（アプリを閉じても、後から画面を開いたときに
 * 同期が要るかどうか分かる）。ストアと同じ「モジュール変数＋購読者通知」の方式。
 */

/** 未同期フラグの localStorage キー */
export const UNSYNCED_FLAG_KEY = 'machi-cmm-unsynced-v1'

// null は「まだ読み込みしていない」の意味。初回アクセスで localStorage から読む
let dirty = null
const listeners = new Set()

function isLoaded() {
  if (dirty === null) {
    try {
      dirty = localStorage.getItem(UNSYNCED_FLAG_KEY) === '1'
    } catch {
      dirty = false
    }
  }
  return dirty
}

function emit() {
  listeners.forEach((listener) => listener())
}

/** 未同期の変更があるかを返す（初回アクセスで localStorage から読む） */
export function isUnsynced() {
  return isLoaded()
}

/**
 * 未同期フラグを立てる（保存の中心経路から呼ぶ）。
 * 既に立っている場合は何もしない（通知もしない）。
 * localStorage への保存に失敗してもメモリ上のフラグは立てる
 * （今回のセッション内では表示を続けないと取りこぼしが起きるため）。
 */
export function markUnsynced() {
  if (isLoaded()) return
  dirty = true
  try {
    localStorage.setItem(UNSYNCED_FLAG_KEY, '1')
  } catch {
    // 保存失敗は無視（メモリ上のフラグだけを立てる）
  }
  emit()
}

/** 未同期フラグを下ろす（同期成功時に呼ぶ）。既に下りている場合は何もしない */
export function clearUnsynced() {
  if (!isLoaded()) return
  dirty = false
  try {
    localStorage.removeItem(UNSYNCED_FLAG_KEY)
  } catch {
    // 削除失敗は無視（メモリ上のフラグは下ろす）
  }
  emit()
}

/**
 * フック（useUnsyncedFlag）用の購読。フラグの変化時に呼ばれる関数を登録し、
 * 解除関数を返す。useSyncExternalStore の subscribe にそのまま使える。
 */
export function subscribeUnsynced(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/**
 * テスト用のヘルパー。インメモリ状態を忘れ、次のアクセス時に
 * localStorage から読み直させる。テスト間で localStorage を
 * clear した後に呼ぶこと。
 */
export function resetUnsyncedState() {
  dirty = null
}