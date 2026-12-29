import React from 'react'
import { getFacilityIcon, facilityIconUrl, FACILITY_ICON_IMG_CLASS } from '../../utils/facilityIcon'
import { BundleChip, TactileBadge } from '../BundleCardChips'
import MapSelectOverlay from '../MapSelectOverlay'
import { FacilityCardCheckbox } from './MobileFacilityCard'
import { memochoKeyOf } from '../../utils/memocho'

/**
 * (#bf-way-bundle-search) バリアフリー検索: 連続した歩道ウェイを束ねた1枚カード。
 *
 * bundleSidewalkWays（src/utils/barrierFreeBundles.js）が端点が接続され、かつ
 * 束ねキー（highway種別＋tactile_paving）が同じウェイを1つにまとめる。表示項目は
 * 「種別名・区間数・合計延長」（ユーザー指示）。ウェイに名前があればタイトルに
 * 出し、種別の日本語ラベル（歩道・歩行者用通路・歩行者専用道路）はチップで添える。
 *
 * - 選択（onSelect）: 地図側で構成ウェイを線で強調するための状態。カードの
 *   タップで親がトグルする（MobileResultsMap の highlightKeys 経由）。
 * - 冊子に登録する区間をまとめて、または個別に選択する。
 */
export default function BarrierFreeBundleCard({ bundle, ways = [], selected = false, onSelect, cardId = null, checkedKeys, onCheck }) {
  const title = bundle.name || bundle.typeLabel
  const iconUrl = facilityIconUrl(getFacilityIcon(ways[0]?.tags ?? { highway: bundle.highway }))
  const keys = ways.map(memochoKeyOf)
  const checkedCount = keys.filter((key) => checkedKeys.has(key)).length

  // (card-compact) カード本体のタップは選択（地図強調）。
  const selectFromCard = (event) => {
    if (event.target.closest('a, button, [role="button"]')) return
    onSelect?.()
  }

  return (
    <div
      id={cardId || undefined}
      onClick={onSelect ? selectFromCard : undefined}
      className={`relative w-full text-left bg-white border rounded-xl p-3 shadow-sm space-y-1 ${onSelect ? 'cursor-pointer' : ''} ${selected
        ? 'border-primary-400 ring-2 ring-primary-500'
        : 'border-slate-200'}`}
    >
      {onSelect && (
        <MapSelectOverlay
          ariaLabel={`${title}（束ね ${bundle.segmentCount} 区間）を地図で選択`}
          onSelect={() => onSelect?.()}
        />
      )}
      <div className="absolute right-2 top-2 z-20">
        <FacilityCardCheckbox
          label={`${title}の全区間を選ぶ`}
          checked={checkedCount === keys.length}
          indeterminate={checkedCount > 0 && checkedCount < keys.length}
          onChange={(event) => onCheck(keys, event.target.checked)}
        />
      </div>
      <div className="flex items-start justify-between gap-1 pr-12">
        <div className="flex min-w-0 items-center gap-1.5">
          <img src={iconUrl} alt="" aria-hidden="true" className={`h-4 w-4 shrink-0 ${FACILITY_ICON_IMG_CLASS}`} loading="lazy" />
          <h3 className="min-w-0 break-words text-base font-bold text-slate-800">{title}</h3>
        </div>
        {typeof bundle.distanceKm === 'number' && Number.isFinite(bundle.distanceKm) && (
          <span className="shrink-0 text-[11px] leading-6 text-slate-500">{bundle.distanceKm.toFixed(1)} km</span>
        )}
      </div>
      {/* 表示項目: 種別名・区間数・合計延長（ユーザー指示）。名前がある場合のみ
          種別チップを追加（タイトルと重複しないように） */}
      {/* (card-unify) チップは共通部品 BundleChip / TactileBadge（表示項目は
          種別名・区間数・合計延長・点字ブロック。ユーザー指示） */}
      <div className="flex flex-wrap gap-1.5">
        {bundle.name && <BundleChip>{bundle.typeLabel}</BundleChip>}
        <BundleChip>{bundle.segmentCount}区間</BundleChip>
        <BundleChip>合計 {bundle.totalLengthM} m</BundleChip>
        <TactileBadge tactile={bundle.tactile} />
      </div>
      <details onClick={(event) => event.stopPropagation()} className="text-xs text-slate-600">
        <summary className="min-h-8 cursor-pointer py-2">区間ごとに選択</summary>
        {keys.map((key, index) => (
          <label key={key} className="flex min-h-11 cursor-pointer items-center gap-2">
            <input type="checkbox" className="size-5 accent-primary-700"
              checked={checkedKeys.has(key)} onChange={(event) => onCheck([key], event.target.checked)} />
            区間 {index + 1}（{key}）
          </label>
        ))}
      </details>
    </div>
  )
}
