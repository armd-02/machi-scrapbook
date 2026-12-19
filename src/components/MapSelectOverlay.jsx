import React from 'react'

/**
 * (card-unify) 施設カードの「地図で選択」オーバーレイボタン（共通部品）。
 *
 * MobileFacilityCard（通常カード）と BarrierFreeBundleCard（束ねカード）で
 * 同じマークアップ（カード全体を覆う透明ボタン・選択枠の focus リング）が
 * 重複していたため共通化。aria-label（読み上げ名）はカードごとに異なる
 * ため prop で受け取る。pointer-events-none なので実クリックはカード本体の
 * onClick（selectFromCard）が拾い、このボタンはキーボードフォーカス用
 * （focus-visible リング）として機能する。
 */
export default function MapSelectOverlay({ ariaLabel, onSelect }) {
  return (
    <button
      type="button"
      aria-label={ariaLabel}
      onClick={onSelect}
      className="pointer-events-none absolute inset-0 z-10 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-500"
    />
  )
}