import React from 'react'

/**
 * (card-unify) 束ねカード（BarrierFreeBundleCard / MemochoBundleCard）の
 * 共通チップ部品。
 *
 * 以前は両カードで「種別」「区間数」のニュートラルチップと
 * 点字ブロック有/無/未記録バッジの三項演算が丸ごと重複していた。
 * 表示・クラスを共通部品に寄せて統一する。
 *
 * - BundleChip: ベージュ（#f3e8cf）のニュートラルチップ
 *   （種別名・区間数・合計延長などで使用）。
 * - TactileBadge: 点字ブロックの状態チップ。
 *   あり＝緑 / なし＝赤 / 未記録＝グレー（色だけに頼らないよう
 *   「有」「無」「未記録」の文字を添える・design-p3）。
 */
const NEUTRAL_CHIP_CLASSES =
  'inline-flex items-center rounded-full bg-[#f3e8cf] text-slate-600 px-2 py-0.5 text-xs'

const TACTILE_BADGE = {
  yes: { text: '点字ブロック 有', cls: 'bg-emerald-50 text-emerald-700' },
  no: { text: '点字ブロック 無', cls: 'bg-red-50 text-red-600' },
  unknown: { text: '点字ブロック 未記録', cls: 'bg-slate-100 text-slate-600' },
}

export function BundleChip({ children }) {
  return <span className={NEUTRAL_CHIP_CLASSES}>{children}</span>
}

/**
 * @param {object} props
 * @param {'yes'|'no'|string|undefined} props.tactile tactile_paving の値
 *   （'yes' 以外・未記録はすべて「未記録」扱い）
 */
export function TactileBadge({ tactile }) {
  const badge = tactile === 'yes' ? TACTILE_BADGE.yes
    : tactile === 'no' ? TACTILE_BADGE.no
      : TACTILE_BADGE.unknown
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs ${badge.cls}`}>
      {badge.text}
    </span>
  )
}