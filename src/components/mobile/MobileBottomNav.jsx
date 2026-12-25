import React from 'react'

/**
 * (#59/#60) モバイル下部ナビゲーション（4タブ）
 *
 * - 検索 / 一覧 / スクラップブック / 公開マップ / その他
 *   （地図は独立タブではなく検索タブ内に内蔵 #60）
 * - 「公開マップ」はタブ切替ではなくリンク（押すと /map/ を開く）。
 *   「その他」の中にある公開スクラップマップの入口は残す。
 * - タップ領域は 44px 以上（min-h 56px）
 * - ホームインジケータ領域は safe-area-inset-bottom で確保
 * - 非活性タブのコンポーネントはアンマウントしない（hidden）ため、
 *   検索条件・フィルタ状態はタブ切替をまたいで保持される
 *
 * PCシェル（PcShell）は「検索結果」「スクラップブック」「その他」の3タブのみを
 * 表示する（PCでは左ペインの検索が常時表示のため「検索」タブは出さず、
 * 右ペインの一覧を表す「検索結果」タブを出す）。`tabs` prop で表示タブを絞る。
 * MobileShell は従来どおり MOBILE_TABS（4タブ）を使用する。
 */

const ICONS = {
  search: (
    <svg viewBox="0 0 24 24" className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-4-4" strokeLinecap="round" />
    </svg>
  ),
  list: (
    <svg viewBox="0 0 24 24" className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <path d="M4 6h16M4 12h16M4 18h10" strokeLinecap="round" />
    </svg>
  ),
  memo: (
    <svg viewBox="0 0 24 24" className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <path d="M7 3h7l4 4v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z" strokeLinejoin="round" />
      <path d="M14 3v4h4" strokeLinejoin="round" />
      <path d="M9.5 12h5M9.5 15.5h5" strokeLinecap="round" />
    </svg>
  ),
  other: (
    <svg viewBox="0 0 24 24" className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <circle cx="5" cy="12" r="1.6" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" />
      <circle cx="19" cy="12" r="1.6" fill="currentColor" stroke="none" />
    </svg>
  ),
  map: (
    <svg viewBox="0 0 24 24" className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2Z" strokeLinejoin="round" />
      <path d="M9 4v14M15 6v14" />
    </svg>
  ),
}

// href を持つ項目はタブ切替ではなくリンク（押すとそのURLを開く）
export const MOBILE_TABS = [
  { id: 'search', label: '検索' },
  { id: 'list', label: '検索結果' },
  { id: 'memo', label: 'スクラップブック' },
  { id: 'publicMap', label: '公開マップ', href: '/map/', icon: 'map' },
  { id: 'other', label: 'その他' },
]

// PCシェル用: 「検索結果」ボタンは右ペインに一覧を表示する。ラベルとアイコンは
// モバイルの「検索結果」タブ（design-p4: ラベルと表示のずれを解消）と同じにする
export const PC_TABS = [
  { id: 'search', label: '検索結果', icon: 'list' },
  { id: 'memo', label: 'スクラップブック' },
  { id: 'publicMap', label: '公開マップ', href: '/map/', icon: 'map' },
  { id: 'other', label: 'その他' },
]

// Tailwind のクラスは静的な文字列でなければならないため、タブ数 → グリッド列数
const GRID_COLS = {
  3: 'grid-cols-3',
  4: 'grid-cols-4',
  5: 'grid-cols-5',
}

export default function MobileBottomNav({ active, onSelect, tabs = MOBILE_TABS }) {
  return (
    <nav
      aria-label="モバイルナビゲーション"
      className="shrink-0 bg-[#fffdf7]/95 backdrop-blur border-t-2 border-dashed border-[#e3d3ae] pb-[env(safe-area-inset-bottom)]"
    >
      <div className={`grid ${GRID_COLS[tabs.length] || 'grid-cols-4'}`}>
        {tabs.map((tab) => {
          const itemClass = `min-h-[56px] flex flex-col items-center justify-center gap-0.5 text-[11px] leading-none transition-colors text-slate-500 hover:text-slate-600`
          if (tab.href) {
            // リンク項目（タブ切替ではなく別ページへ遷移する）
            return (
              <a
                key={tab.id}
                href={tab.href}
                className={itemClass}
              >
                {ICONS[tab.icon ?? tab.id]}
                <span>{tab.label}</span>
              </a>
            )
          }
          const isActive = active === tab.id
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onSelect(tab.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`min-h-[56px] flex flex-col items-center justify-center gap-0.5 text-[11px] leading-none transition-colors ${
                isActive ? 'text-primary-600' : 'text-slate-500 hover:text-slate-600'
              }`}
            >
              {ICONS[tab.icon ?? tab.id]}
              <span>{tab.label}</span>
            </button>
          )
        })}
      </div>
    </nav>
  )
}
