import React from 'react'
import AppIcon from './mobile/AppIcon'
import HeaderMenu from './HeaderMenu'
import ScrapbookHeaderLayout from './ScrapbookHeaderLayout'

/**
 * (#76) アプリ共通ヘッダー
 *
 * アプリアイコン＋タイトル（まちのスクラップブック）。タイトルボタンを押すと
 * 一般トップへ戻る（onGoTop コールバック。戻る先の操作はシェルごとに異なるため
 * プロップで渡す）。右端のメニューは表示中の画面の操作を出す。
 *
 * (#75) で HeaderMenu を導入する際、MobileShell と PcShell の両方に
 * 同じヘッダー実装（flex 行＋h1タイトルボタン＋HeaderMenu）が重複していた。
 * (#76) でこの共通コンポーネントに統合し、両シェルが同じ形を共有する。
 *
 * (2026-12-18) 上部タブ（PublicDiscoveryNav: 自分の冊子／公開冊子／公開マップ）
 * は廃止した。ユーザー決定: 画面の上にも下にもメニューはあるべきではない。
 * 公開スクラップブック（/scrapbooks/）と公開スクラップマップ（/map/）への入口は
 * フッターの「その他」（MobileOtherTab）へ移した。
 */
export default function AppHeader({ onGoTop, menuMode = 'search' }) {
  return (
    <ScrapbookHeaderLayout
      title={
          <button
            type="button"
            onClick={onGoTop}
            aria-label="トップ画面に戻る"
            /* (design-p4) タイトルボタンのタップ領域を44pxに底上げ */
            className="flex min-h-11 items-center gap-2.5"
          >
            <AppIcon className="w-9 h-9" />
            <span className="scrapbook-title text-xl font-bold">まちのスクラップブック</span>
          </button>
      }
      actions={<HeaderMenu mode={menuMode} />}
    />
  )
}
