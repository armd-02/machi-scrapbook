import React, { useId } from 'react'
import { geocodeCandidateLabel, geocodeCandidateDistanceText } from '../utils/geo'

/**
 * 候補リスト（共通コンポーネント）
 *
 * トップの地名入力サジェスト（入力中の候補）と、「検索する」押下時に
 * 候補が複数あったときの提示（「候補が複数あります。選んでください」）で
 * 共通に使う。各行は geocodeCandidateLabel のラベル形式
 * （「名称（都道府県市区町村）」）で表示され、タップで候補が選ばれる。
 * 距離を持つ候補（周辺・Overpass 由来）は距離を名前と分けて右寄せで
 * 表示する（名前＋種別と距離が混ざらない形・ユーザー指摘 2026-12-19）。
 *
 * @param {Array} candidates geocodeCandidates() の戻り値（候補の配列）。
 *   空配列・null のときは何も描画しない。
 * @param {(candidate: object) => void} [onSelect] 候補タップ時のコールバック。
 *   引数は候補オブジェクト。履歴など表示名が決まっている候補は label を指定できる。
 * @param {((candidate: object) => void) | null} [onRemove] 候補削除時のコールバック
 *   （最近使った地名の履歴×ボタン用・ユーザー提案 2026-12-19）。指定した場合、
 *   removable フラグ付きの候補行の右側に×ボタンを出し、タップでその行だけを
 *   削除する（×タップでは onSelect は発火しない）。
 * @param {string | null} [heading] リスト上部の案内文
 *   （例: 「候補が複数あります。選んでください。」）。サジェスト時は null。
 * @param {boolean} [disabled] 検索中などで無効化
 */
export default function GeocodeCandidateList({
  candidates = [],
  onSelect = null,
  heading = null,
  onRemove = null,
  disabled = false
}) {
  const uid = useId()
  const listId = `geocode-candidate-list-${uid}`

  if (!candidates || candidates.length === 0) return null

  return (
    <div>
      {heading && <p className="text-sm text-slate-600 mb-1">{heading}</p>}
      <ul
        id={listId}
        role="listbox"
        aria-label="地名の候補"
        className="bg-white border border-slate-300 rounded-lg shadow-sm py-1 max-h-60 overflow-auto"
      >
        {candidates.map((candidate, i) => {
          // 距離はラベルから除いて右側に分離表示する（label を事前指定
          // している履歴などは distanceKm を持たないので従来どおり）
          const distanceText = candidate.label ? null : geocodeCandidateDistanceText(candidate)
          const label = candidate.label ?? geocodeCandidateLabel(candidate, { includeDistance: false })
          // 履歴行（removable フラグ）で削除コールバックが渡されたときだけ
          // ×ボタンを行の右に separate ボタンとして出す（×タップでは
          // 地名選択は発火しない・ユーザー提案 2026-12-19）
          const removable = Boolean(onRemove && candidate.removable)
          if (removable) {
            return (
              <li key={`${listId}-opt-${i}`} className="flex items-stretch">
                <button
                  type="button"
                  id={`${listId}-opt-${i}`}
                  role="option"
                  aria-selected={false}
                  disabled={disabled}
                  onClick={() => onSelect && onSelect(candidate)}
                  className="flex-1 min-w-0 text-left min-h-[44px] px-3 py-2 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50 flex items-center justify-between gap-2"
                >
                  <span className="min-w-0 break-words">{label}</span>
                  {distanceText && (
                    <span className="shrink-0 text-xs text-slate-500 whitespace-nowrap">{distanceText}</span>
                  )}
                </button>
                <button
                  type="button"
                  aria-label={`${label}を履歴から削除`}
                  disabled={disabled}
                  onClick={(e) => {
                    e.stopPropagation()
                    onRemove(candidate)
                  }}
                  className="shrink-0 min-w-[44px] min-h-[44px] px-2 text-slate-400 hover:text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  <span aria-hidden="true">×</span>
                </button>
              </li>
            )
          }
          return (
          <li key={`${listId}-opt-${i}`}>
            <button
              type="button"
              id={`${listId}-opt-${i}`}
              role="option"
              aria-selected={false}
              disabled={disabled}
              onClick={() => onSelect && onSelect(candidate)}
              className="w-full text-left min-h-[44px] px-3 py-2 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50 flex items-center justify-between gap-2"
            >
              <span className="min-w-0 break-words">{label}</span>
              {distanceText && (
                <span className="shrink-0 text-xs text-slate-500 whitespace-nowrap">{distanceText}</span>
              )}
            </button>
          </li>
          )
        })}
      </ul>
    </div>
  )
}
