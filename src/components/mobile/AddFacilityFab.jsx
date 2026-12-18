import React from 'react'

/**
 * 画面右下の「＋」ボタン（FAB）共通コンポーネント。
 * 検索結果（MobileListTab）とスクラップブック（MemochoSection）の両方で使う。
 *
 * 目立たせ方（ユーザー指摘 2026-12-18）:
 *   - 暖色テーマ（primary 系・茶色）の背景＋濃い縁取り（primary-800）で
 *     白背景のカードの上でも輪郭が出る
 *   - shadow-lg の影で浮き上がる見た目
 *   - タップ領域は従来の size-12（48px）から size-14（56px）へ少し拡大
 *
 * z-index などの配置微調整は className prop で上書き・追加する。
 * onClick 以外の属性（aria-haspopup / aria-expanded など）は rest で渡せる。
 */
export default function AddFacilityFab({ onClick, className = '', ...rest }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="施設を追加"
      title="施設を追加"
      className={[
        'absolute right-4 bottom-4 z-20',
        'grid size-14 place-items-center rounded-full',
        'bg-primary-600 text-3xl font-bold text-white',
        'border-2 border-primary-800 shadow-lg',
        'hover:bg-primary-700 active:bg-primary-800',
        'focus-visible:outline-primary-500',
        className,
      ].join(' ')}
      {...rest}
    >
      <span aria-hidden="true">＋</span>
    </button>
  )
}