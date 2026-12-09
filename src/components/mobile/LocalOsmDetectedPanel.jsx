/**
 * (#77 第3段階-2) 検索結果に対する「登録済み検出」パネル
 *
 * メモ帳のローカル施設（全冊子・アクティブ）のうち、検索結果の中に
 * findOsmMatchForLocal で一致する施設があるものを知らせる。
 * ギルドを経由せずに先に OSM へ登録されてしまった場合の受け皿。
 *
 * - 文案は「『うおまん』は、すでに地図に登録されていました」の形。
 *   画面表記に OpenStreetMap / OSM の名を出さない既存原則に従う
 * - 「メモを付け替える」はユーザー操作でのみ実行（migrateLocal →
 *   useMemocho ストア経由なので一覧などの画面にも即時反映される）
 * - 競合（同じ冊子に付け替え先のメモが既にある）場合は付け替えずに案内する
 * - 閉じたローカル施設はそのセッション中は再表示しない（モジュール内の
 *   dismissedKeys にキーを保持）
 */
import React, { useCallback, useMemo, useState } from 'react'
import { useMemocho } from '../../hooks/useMemocho'
import { activeItems, isLocalFacility } from '../../utils/memocho'
import { findOsmMatchForLocal } from '../../utils/localOsmMatch'

// セッション中の閉じた状態（モジュールスコープ: タブ切替をまたいで保持される）
const dismissedKeys = new Set()

/** テスト用: 閉じた状態をリセットする */
export function resetLocalDetectDismissals() {
  dismissedKeys.clear()
}

// 表示名（name → tags.name の順・無ければ空文字）
function displayNameOf(item) {
  const raw = item?.name ?? item?.tags?.name ?? ''
  return typeof raw === 'string' ? raw.trim() : ''
}

export default function LocalOsmDetectedPanel({ results }) {
  const { items, migrateLocal } = useMemocho()
  // 競合で付け替えに失敗したローカル施設のキー（local/<uuid>）
  const [conflictedKeys, setConflictedKeys] = useState(() => new Set())
  // 閉じた後の照合やり直し用（dismissedKeys はモジュール変数なので
  // useMemo の依存に入らず、このカウンターで再計算を促す）
  const [revalidateTick, setRevalidateTick] = useState(0)
  const revalidate = useCallback(() => setRevalidateTick((t) => t + 1), [])

  // 検索結果 × メモ帳のローカル施設の照合（active のみ・閉じたもの除く・uuid 単位で1件）
  const detections = useMemo(() => {
    const list = Array.isArray(results) ? results : []
    const seen = new Set()
    const found = []
    for (const item of activeItems(items)) {
      if (!isLocalFacility(item)) continue
      if (dismissedKeys.has(item.id)) continue
      if (seen.has(item.id)) continue
      const match = findOsmMatchForLocal(item, list)
      if (!match) continue
      seen.add(item.id)
      found.push({ item, match })
    }
    return found
  }, [items, results, revalidateTick])

  if (detections.length === 0) return null

  const handleMigrate = (uuid, match) => {
    const { migratedCount, conflictCount } = migrateLocal(
      uuid,
      match.type,
      String(match.id),
    )
    if (migratedCount === 0 && conflictCount > 0) {
      setConflictedKeys((prev) => new Set(prev).add(`local/${uuid}`))
    }
  }

  const handleDismiss = (uuid) => {
    dismissedKeys.add(uuid)
    // 閉じた施設を検出から外して再計算する
    revalidate()
  }

  return (
    <div
      data-testid="local-osm-detected-panel"
      className="bg-amber-50 border border-amber-200 rounded-xl p-3 space-y-2 my-1"
    >
      {detections.map(({ item, match }) => {
        const name = displayNameOf(item)
        const conflicted = conflictedKeys.has(`local/${item.id}`)
        return (
          <div
            key={item.id}
            className="flex items-start justify-between gap-2 text-xs text-slate-700"
          >
            <div className="space-y-1">
              <p>『{name}』は、すでに地図に登録されていました</p>
              {conflicted ? (
                <p className="text-amber-700">同じ冊子に登録済みのメモがあります</p>
              ) : (
                <button
                  type="button"
                  onClick={() => handleMigrate(item.id, match)}
                  className="text-primary-600 underline focus-visible:outline-primary-500"
                >
                  メモを付け替える
                </button>
              )}
            </div>
            <button
              type="button"
              aria-label="閉じる"
              onClick={() => handleDismiss(item.id)}
              className="text-slate-400 px-1 focus-visible:outline-primary-500"
            >
              ✕
            </button>
          </div>
        )
      })}
    </div>
  )
}