import React from 'react'

/**
 * (card-unify) スクラップブック操作の共通部品（施設カード統一）。
 *
 * 以前は MobileFacilityCard（通常カード）と BarrierFreeBundleCard（束ねカード）
 * で削除確認帯と ＋/✕ボタンが別々に実装されており、クラス・配色・
 * タップサイズ・role が違っていた。共通部品に寄せて表示を統一する。
 *
 * - MemoDeleteConfirmBand: (#73 U2) 2段階削除確認帯。
 *   「キャンセル左・実行右」の統一順（design-p4）、確認ボタンは
 *   タップ領域44px（min-h-11）。帯本体クリックでもキャンセルする
 *   （カード選択に伝播させない）。role="group"＋aria-label で
 *   スクリーンリーダに「削除確認」であることを伝える
 *   （旧: 束ねカードにしかなく、通常カードに無かった属性を両方に）。
 * - MemoScrapButton: カード右上角の ＋/✕ トグルボタン。共通クラス
 *   .card-action-btn（見た目32px・疑似要素で44pxタップ領域・design-p4）を
 *   使い、未登録は緑の「＋」（--add）、登録済みは白の「✕」（--delete）。
 *   absolute right-1 top-1 z-30 で選択オーバーレイ（z-10）より手前に置く。
 */
export function MemoDeleteConfirmBand({ onCancel, onConfirm }) {
  return (
    <div
      role="group"
      aria-label="スクラップブックからの削除確認"
      className="mt-1.5 flex items-center justify-between gap-2 px-2 py-1.5 bg-red-50 border border-red-200 rounded-lg"
      onClick={(e) => { e.stopPropagation(); onCancel() }}
    >
      <span className="text-xs text-red-800">スクラップブックから削除しますか？</span>
      <div className="flex shrink-0 gap-1.5">
        {/* (design-p4) 確認ボタンは「キャンセル左・実行右」の統一順。
            タップ領域は44px（min-h-11）に底上げ */}
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onCancel() }}
          className="min-h-11 px-2.5 text-xs font-medium text-slate-600 hover:text-slate-800 hover:bg-slate-100 rounded"
        >
          キャンセル
        </button>
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onConfirm() }}
          className="min-h-11 px-2.5 text-xs font-medium text-red-700 hover:text-red-900 hover:bg-red-100 rounded"
        >
          削除する
        </button>
      </div>
    </div>
  )
}

/**
 * @param {object} props
 * @param {boolean} props.registered 登録済みかどうか（✕/＋ の切り替えと aria-pressed）
 * @param {(e: React.MouseEvent) => void} props.onClick タップ時のハンドラ
 */
export function MemoScrapButton({ registered, onClick, inline = false }) {
  const label = registered ? 'スクラップブックから削除' : 'スクラップブックに追加'
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-pressed={registered}
      title={label}
      className={inline
        ? `inline-flex h-9 items-center rounded-full px-2.5 text-xs font-semibold ring-1 ${registered ? 'bg-green-50 text-green-800 ring-green-300' : 'bg-green-700 text-white ring-green-700'}`
        : `absolute right-1 top-1 z-30 shrink-0 card-action-btn ${registered ? 'card-action-btn--delete' : 'card-action-btn--add'}`}
    >
      {inline ? (registered ? '✓ 保存済み' : '＋ 保存') : (registered ? '✕' : '＋')}
    </button>
  )
}