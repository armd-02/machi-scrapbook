/**
 * 実績の読み込み＋遡及判定のまとめ（起動時・ログイン時から呼ぶ）。
 *
 * 1. refreshAchievementsFromServer(): サーバーから実績記録を GET する
 *    （未ログインなら logged-out、取得失敗なら error ＋空記録）
 * 2. 成功した場合、既存のメモ・冊子データから deriveAchievements() で
 *    遡及判定し、新たに解放された実績を POST で記録する
 *
 * 失敗時は何も記録せず false を返す（UIは空表示＋インラインエラー）。
 * この関数自体は例外を投げない（Sync 系経路から fire-and-forget で呼ぶため）。
 */
import { refreshAchievementsFromServer, deriveAchievements } from './achievementStore'
import { getMemochoStoreItems } from '../hooks/useMemocho'
import { loadScrapbooks } from './scrapbooks'

export async function syncAchievementsFromServer() {
  try {
    const ok = await refreshAchievementsFromServer()
    if (!ok) return false
    try {
      deriveAchievements({ memoItems: getMemochoStoreItems(), books: loadScrapbooks() })
    } catch {
      // 実績の判定・記録に失敗してもアプリ動作は続行する
    }
    return true
  } catch {
    return false
  }
}