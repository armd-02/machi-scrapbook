import { useSyncExternalStore, useMemo } from 'react'
import {
  ACHIEVEMENT_DEFS,
  MUNICIPALITY_PREFIX,
  getAchievementDef,
} from '../../utils/achievements'
import { getAchievementState, subscribeAchievements } from '../../utils/achievementStore'

/**
 * 実績セクション（「その他」タブの先頭に置く表示専用コンポーネント）。
 *
 * - 解放済み実績を紙風（.scrap-paper）のカード＋スタンプ風の丸いバッジで
 *   並べる（解放日の新しい順）
 * - 未解放の固定実績（市町村ごとのものを除く）はグレーで名前と条件
 *   （説明＝取り方）を表示する
 * - 市町村ごとの実績は解放済みのみ表示し、見出しに件数を添える
 *
 * データはachievementStore（サーバーが正）を購読して表示する。読み込み・記録は
 * 起動時/ログイン時のスイープと各操作の共通経路が行うため、ここは表示のみ。
 * 未ログイン時は実績を付けない（一覧は空＋ログインを促す案内）。
 * サーバー取得の失敗時は一覧を空表示＋インラインエラー（role="alert"）を出す。
 */

/** ISO文字列 → 「YYYY/M/D」表示。不正な日付なら空文字 */
function formatDay(iso) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`
}

export default function AchievementsSection() {
  const { status, records, error } = useSyncExternalStore(
    subscribeAchievements,
    getAchievementState
  )

  const { unlocked, locked, muniCount } = useMemo(() => {
    const unlockedList = []
    let muni = 0
    for (const [id, record] of Object.entries(records)) {
      const def = getAchievementDef(id)
      if (def == null) continue
      if (id.startsWith(MUNICIPALITY_PREFIX)) muni += 1
      unlockedList.push({ id, name: def.name, description: def.description, unlockedAt: record.unlockedAt })
    }
    // 解放日の新しい順（同日内は ID の辞書順で安定させる）
    unlockedList.sort(
      (a, b) => Date.parse(b.unlockedAt) - Date.parse(a.unlockedAt) || a.id.localeCompare(b.id)
    )
    const lockedList = ACHIEVEMENT_DEFS.filter((def) => !Object.prototype.hasOwnProperty.call(records, def.id))
    return { unlocked: unlockedList, locked: lockedList, muniCount: muni }
  }, [records])

  // 未ログイン・取得失敗・読み込み中は一覧を出さず、案内（またはエラー）のみ
  if (status !== 'ready') {
    return (
      <section aria-label="実績" data-testid="achievements-section">
        <h2 className="text-sm font-bold text-slate-800">実績</h2>
        {status === 'logged-out' && (
          <p className="mt-2 text-xs text-slate-500" data-testid="achievements-login-prompt">
            ログインすると、まちデータの操作に応じて実績が記録されます。
          </p>
        )}
        {status === 'error' && (
          <p className="mt-2 text-xs text-red-600" role="alert" data-testid="achievements-error">
            {error}
          </p>
        )}
      </section>
    )
  }

  return (
    <section aria-label="実績" data-testid="achievements-section">
      {/* 見出し（解放数・市町村実績の件数） */}
      <div className="flex items-baseline gap-2 flex-wrap">
        <h2 className="text-sm font-bold text-slate-800">実績</h2>
        <span className="text-xs text-slate-500" data-testid="achievements-count">
          {unlocked.length}件解放
        </span>
        {muniCount > 0 && (
          <span className="text-xs text-slate-500" data-testid="achievements-muni-count">
            （うち市町村 {muniCount}件）
          </span>
        )}
      </div>

      <ul className="mt-2 space-y-2">
        {/* 解放済み（新しい順）。市町村ごとの実績もここに含まれる */}
        {unlocked.map((entry) => (
          <li key={entry.id} className="scrap-paper flex items-center gap-3 p-3">
            {/* スタンプ風の丸いバッジ */}
            <span
              aria-hidden="true"
              className="flex-none w-9 h-9 rounded-full border-2 border-amber-500 bg-amber-50 text-amber-700 flex items-center justify-center text-base font-bold"
            >
              ✓
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-slate-800">{entry.name}</p>
              <p className="text-xs text-slate-500">{entry.description}</p>
            </div>
            <span className="flex-none text-[11px] text-slate-500">
              {formatDay(entry.unlockedAt)} 解放
            </span>
          </li>
        ))}

        {/* 未解放の固定実績（市町村ごとのものを除く）。グレー表示だが
            名前と条件（説明）は出す（何をすれば取れるか分かる形） */}
        {locked.length > 0 && (
          <li className="!list-none pt-1 text-xs font-medium text-slate-500" aria-hidden="true">
            未解放
          </li>
        )}
        {locked.map((def) => (
          <li
            key={def.id}
            className="scrap-paper flex items-center gap-3 p-3 opacity-70"
            data-locked="true"
          >
            <span
              aria-hidden="true"
              className="flex-none w-9 h-9 rounded-full border-2 border-dashed border-slate-300 bg-slate-50 text-slate-500 flex items-center justify-center text-base font-bold"
            >
              ✓
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-slate-500">{def.name}</p>
              <p className="text-xs text-slate-500">{def.description}</p>
            </div>
            <span className="flex-none text-[11px] text-slate-500">未解放</span>
          </li>
        ))}
      </ul>
    </section>
  )
}