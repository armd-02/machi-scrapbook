/**
 * 種別（目的）タイルの共通ボタン部品。
 *
 * トップページのクイックタイル（MobileQuickTop）とカテゴリチップ（CategoryPicker）
 * （CategoryPicker / MobileChips）が共用する。DOM・CSS は MobileQuickTop の
 * タイルの実装と同一に保つ: アイコンの <span aria-hidden> の直後にラベルを
 * テキストノードとして直接置く（span でラップしない）。
 *
 * @param {string} icon アイコン（絵文字）
 * @param {string} label ラベル
 * @param {'selected' | 'open' | 'default'} state 表示状態（色・枠のバリエーション）
 * @param {() => void} onClick タップ時のコールバック
 * @param {boolean} [disabled] 無効化
 * @param {boolean} [ariaPressed] aria-pressed（選択中）
 * @param {boolean} [ariaExpanded] aria-expanded（展開中）
 */
export default function PurposeTile({
  icon,
  label,
  state,
  onClick,
  disabled = false,
  ariaPressed,
  ariaExpanded
}) {
  const stateClass =
    state === 'selected'
      ? 'border-2 border-primary-600 bg-primary-100 text-primary-900'
      : state === 'open'
        ? 'border-2 border-primary-400 bg-primary-50 text-primary-900'
        : 'border border-[#eadfc6] bg-[#fffdf7] text-[#5b4636] shadow-[2px_2px_0_rgba(160,130,80,0.14)] active:bg-primary-100'
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={ariaPressed}
      aria-expanded={ariaExpanded}
      className={`min-h-[64px] rounded-xl flex flex-col items-center justify-center gap-0.5 text-sm font-medium ${stateClass} disabled:opacity-50`}
    >
      <span aria-hidden="true" className="text-3xl leading-none">{icon}</span>
      {label}
    </button>
  )
}
