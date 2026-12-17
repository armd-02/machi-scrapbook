import { useSyncExternalStore } from 'react'
import { isUnsynced, subscribeUnsynced } from '../utils/unsyncedFlag'

/**
 * (unsynced-indicator) 「未同期の変更」フラグの React フック。
 * フラグの変化（保存経路での markUnsynced / 同期成功時の clearUnsynced）を
 * 購読し、コンポーネントを再描画する。同期ボタン等の表示に使う。
 */
export function useUnsyncedFlag() {
  return useSyncExternalStore(subscribeUnsynced, isUnsynced)
}