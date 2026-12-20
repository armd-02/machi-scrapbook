import React from 'react'
import { getFacilityIcon, facilityIconUrl, FACILITY_ICON_IMG_CLASS } from '../../utils/facilityIcon'
import { BundleChip, TactileBadge } from '../BundleCardChips'

/**
 * (bf-way-bundle-books) スクラップブック画面: 登録済みウェイを束ねた1枚カード。
 *
 * bundleRegisteredWays（src/utils/barrierFreeBundles.js）が、近くの同じ束ねキー
 * （highway種別＋tactile_paving）のウェイ（footway/path/pedestrian）を1つに
 * まとめる。登録データは個別ウェイのまま（変えない）で、表示時だけの束ね。
 *
 * - 既定は1枚のカード（種別名・区間数・点字ブロック）だけを表示する。
 *   「構成ウェイを表示」で展開すると、個別の MemochoCard（メモ編集・評価・
 *   削除など従来どおりの操作つき）を children として描画する。
 * - 展開状態は親（MemochoSection）が管理する（地図のピンタップからのスクロール
 *   先にもなるため）。
 */
export default function MemochoBundleCard({ bundle, expanded = false, onToggle, children = null, cardId = null }) {
  const title = bundle.name || bundle.typeLabel
  const iconUrl = facilityIconUrl(getFacilityIcon({ highway: bundle.highway }))

  return (
    <div id={cardId || undefined} className="scrap-card facility-card w-full rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
      <div className="flex items-start gap-1.5">
        <img src={iconUrl} alt="" aria-hidden="true" className={`mt-0.5 h-6 w-6 shrink-0 ${FACILITY_ICON_IMG_CLASS}`} loading="lazy" />
        <div className="min-w-0 flex-1">
          <h3 className="min-w-0 break-words text-base font-bold text-slate-800">{title}</h3>
          {/* (card-unify) チップは共通部品 BundleChip / TactileBadge
              （検索結果の束ねカード BarrierFreeBundleCard と同じ表示） */}
          <div className="mt-1 flex flex-wrap gap-1.5">
            {bundle.name && <BundleChip>{bundle.typeLabel}</BundleChip>}
            <BundleChip>{bundle.segmentCount}区間</BundleChip>
            <TactileBadge tactile={bundle.tactile} />
          </div>
        </div>
      </div>
      <p className="mt-1.5 text-[11px] text-slate-500">
        構成ウェイ{bundle.segmentCount}件が個別に登録されています（表示時の束ね）。
      </p>
      <button
        type="button"
        aria-expanded={expanded}
        onClick={onToggle}
        className="mt-1.5 min-h-11 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-primary-500"
      >
        {expanded ? '構成ウェイを隠す' : `構成ウェイを表示（${bundle.segmentCount}件）`}
      </button>
      {expanded && children}
    </div>
  )
}