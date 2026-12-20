import React, { useState } from 'react'
import { getFacilityIcon, facilityIconUrl, FACILITY_ICON_IMG_CLASS } from '../../utils/facilityIcon'
import { useMemocho } from '../../hooks/useMemocho'
import { memochoKeyOf } from '../../utils/memocho'
import { MemoDeleteConfirmBand, MemoScrapButton } from '../MemoScrapActions'
import { BundleChip, TactileBadge } from '../BundleCardChips'
import MapSelectOverlay from '../MapSelectOverlay'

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
 * - 冊子登録: 構成ウェイを個別に登録する（ユーザー指示）。＋ボタンは
 *   addMany/trashMany で全構成ウェイをまとめて登録・削除し、登録済み判定は
 *   「全ウェイが登録済み」のときのみ。削除は MobileFacilityCard と同じ
 *   2段階確認帯（#73 U2）を踏む。
 */
export default function BarrierFreeBundleCard({ bundle, ways = [], selected = false, onSelect, cardId = null }) {
  // (bf-way-bundle) 冊子登録は構成ウェイ単位。バリアフリー一覧は冊子ピッカーを
  // 持たないため、単一ウェイカード（MobileFacilityCard の既定）と同じ 'default' 冊子へ登録する。
  const regBook = 'default'
  const { has, addMany, trashMany } = useMemocho()
  const [confirmDelete, setConfirmDelete] = useState(false)
  const registeredCount = ways.filter((w) => has(memochoKeyOf(w), regBook)).length
  const registered = ways.length > 0 && registeredCount === ways.length

  const title = bundle.name || bundle.typeLabel
  const iconUrl = facilityIconUrl(getFacilityIcon(ways[0]?.tags ?? { highway: bundle.highway }))

  // (card-compact) カード本体のタップは選択（地図強調）。＋/✕・確認帯は伝搬を止める
  const selectFromCard = (event) => {
    if (event.target.closest('a, button, [role="button"]')) return
    onSelect?.()
  }

  const onToggleMemo = (e) => {
    e.stopPropagation()
    if (registered) {
      setConfirmDelete(true)
      return
    }
    addMany(ways, regBook)
  }
  const confirmRemoveMemo = () => {
    trashMany(ways.map(memochoKeyOf), regBook)
    setConfirmDelete(false)
  }
  const cancelDeleteMemo = () => setConfirmDelete(false)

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
      <div className="flex items-start justify-between gap-1 pr-8">
        <div className="flex min-w-0 items-center gap-1.5">
          <img src={iconUrl} alt="" aria-hidden="true" className={`h-6 w-6 shrink-0 ${FACILITY_ICON_IMG_CLASS}`} loading="lazy" />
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
      <p className="text-[11px] text-slate-500">冊子には構成ウェイ{bundle.segmentCount}件を個別に登録します。</p>
      {/* (#73 U2) 削除確認帯: 共通部品 MemoDeleteConfirmBand（通常カードと統一・
          window.confirm 不使用の2段階確認） */}
      {confirmDelete && (
        <MemoDeleteConfirmBand onCancel={cancelDeleteMemo} onConfirm={confirmRemoveMemo} />
      )}
      {/* (design-fix-plus-corner / card-unify) ＋/✕ボタン: 共通部品
          MemoScrapButton（.card-action-btn）。カード右上角に絶対配置
          z-30 で選択オーバーレイより手前 */}
      <MemoScrapButton registered={registered} onClick={onToggleMemo} />
    </div>
  )
}