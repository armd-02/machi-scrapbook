import React, { useState } from 'react'
import MobileBatchMatch from './MobileBatchMatch'
import AboutPanel from '../AboutPanel'
import AchievementsSection from './AchievementsSection'
import { useLocationSearch } from '../../hooks/useLocationSearch'
import LocationSearchBlock from './LocationSearchBlock'

/**
 * (#59) モバイル「その他」タブ
 *
 * 店名→座標一括対応・説明をまとめて配置する。
 * 内部で2つのサブタブ（ボタン）を持つ。
 * （まちメモ帳は下部ナビの独立タブに分離したため、ここには置かない）
 *
 * (#59) 上側に場所指定ブロック（useLocationSearch + LocationSearchBlock）を置く。
 * このタブ側は独立して場所を設定して検索し、appState.results に反映できる
 * （店名→座標一括対応の前提）。地図は registerAsShared=false で
 * 共有インスタンスを壊さない（検索タブ側の地図を保持）。
 *
 * (2026-12-08) 場所決めはそのまま（3モード）だが、種別タイルと
 * 「指定した場所と種別で検索」ボタンは出さず（fetchAllMode）、代わりに
 * 「この場所の施設を取得」ボタンで確定場所のbbox内全施設を種別で絞らずに
 * 取得する（店名→座標の照合プール）。検索タブ側は従来どおり。
 *
 * (2026-12-08) 画面は上下2分割をやめ、縦に1つだけスクロールする1カラムにした
 * （場所指定ブロック → サブタブバー → サブタブ内容の上から順。実機で
 * 場所ブロックとサブタブバーの間に大きな空白ができていた問題への対応）。
 */

const SUBTABS = [
  { id: 'achievements', label: '実績' },
  { id: 'batch', label: '店名→座標' },
  { id: 'about', label: '使い方' },
]

export default function MobileOtherTab({ onMarkerClick = null }) {
  const [sub, setSub] = useState('achievements')
  const loc = useLocationSearch('other')

  return (
    // (#xx) 縦1カラム・単一スクロール（2026-12-08）: 従来の上下2分割
    // （場所ブロック／サブタブ内容がそれぞれ flex-1 のスクロール箱）をやめ、
    // 外側1つのスクロール領域に上から順に積み、余白は従来どおり px-3 py-3 space-y-3。
    <div className="h-full overflow-y-auto" data-testid="mobile-other-tab">
      {/* (#59) 場所指定ブロック（検索タブと共有の構造）。このタブ側は独立に
          場所を設定して取得できる。地図は registerAsShared=false。
          内容は内容なりの高さ（引き伸ばさない） */}
      {/* サブタブのバー（実績が左端でデフォルト表示） */}
      <div className="bg-white border-b border-slate-200 px-2 pt-2">
        <div className="flex gap-1" role="tablist" aria-label="その他の機能">
          {SUBTABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={sub === t.id}
              onClick={() => setSub(t.id)}
              className={`min-h-[44px] flex-1 text-[13px] rounded-lg transition-colors ${
                sub === t.id
                  ? 'bg-primary-600 text-white font-bold shadow-sm border-b-2 border-primary-800'
                  : 'text-slate-500 border-b-2 border-slate-200 hover:text-slate-700'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* 選択中サブタブの内容（スクロール領域の一部として流れ続ける） */}
      {sub === 'achievements' && (
        <div className="px-3 py-3">
          <AchievementsSection />
        </div>
      )}
      {sub === 'batch' && (
        <>
          <div className="px-3 py-3">
            <LocationSearchBlock
              loc={loc}
              onMarkerClick={onMarkerClick}
              registerAsShared={false}
              idPrefix="other"
              fetchAllMode
            />
          </div>
          <MobileBatchMatch />
        </>
      )}
      {sub === 'about' && (
        <div className="p-4">
          <AboutPanel />
        </div>
      )}
    </div>
  )
}
