import React, { useState } from 'react'
import MobileBatchMatch from './MobileBatchMatch'
import AboutPanel from '../AboutPanel'
import MemoIcon from './MemoIcon'
import AchievementsSection from './AchievementsSection'
import { useLocationSearch } from '../../hooks/useLocationSearch'
import LocationSearchBlock from './LocationSearchBlock'

/**
 * (#59) モバイル「その他」タブ
 *
 * 店名→座標一括対応・説明をまとめて配置する。
 * 内部で2つのサブタブ（ボタン）を持つ。
 * （まちメモ帳は下部ナビの独立タブに分離したため、ここには置かない）
 *
 * (#59) 上側に場所指定ブロック（useLocationSearch + LocationSearchBlock）を置く。
 * このタブ側は独立して場所を設定して検索し、appState.results に反映できる
 * （店名→座標一括対応の前提）。地図は registerAsShared=false で
 * 共有インスタンスを壊さない（検索タブ側の地図を保持）。
 *
 * (2026-12-08) 場所決めはそのまま（3モード）だが、種別タイルと
 * 「指定した場所と種別で検索」ボタンは出さず（fetchAllMode）、代わりに
 * 「この場所の施設を取得」ボタンで確定場所のbbox内全施設を種別で絞らずに
 * 取得する（店名→座標の照合プール）。検索タブ側は従来どおり。
 *
 * (2026-12-08) 画面は上下2分割をやめ、縦に1つだけスクロールする1カラムにした
 * （場所指定ブロック → サブタブバー → サブタブ内容の上から順。実機で
 * 場所ブロックとサブタブバーの間に大きな空白ができていた問題への対応）。
 *
 * (2026-12-18) 廃止した上部タブの代替として、フッター「その他」の一番上に
 * 公開ページの入口（公開スクラップブック／公開スクラップマップ）を置く。
 * ユーザー決定 2026-12-18: 画面の上にも下にもメニューはあるべきではない。
 * 遷移先（/scrapbooks/・/map/）は従来どおり。
 *
 * (2026-12-18 レイアウト修正) 公開系が「その他」の中でも埋もれないよう、
 * 入口を大きなカード（アイコン上・ラベル下）として一番上に置き、その下に
 * 従来の実績／店名→座標／使い方のサブタブ切り替えを置く。
 *
 * (2026-12-18 入口廃止) 公開スクラップマップの冊子モードが冊子カード・
 * キーワード検索・並び替え・評価表示を備えるようになったため、
 * 公開スクラップブック（/scrapbooks/ 一覧）の入口は不要と判断された
 * （ユーザー決定 2026-12-18 15:58 JST）。入口は公開スクラップマップ
 * （/map/）1枚の大きなカード（横幅いっぱい）に一本化する。
 */

const SUBTABS = [
  { id: 'achievements', label: '実績' },
  { id: 'batch', label: '店名→座標' },
  { id: 'about', label: '使い方' },
]

// (2026-12-18) 公開ページの入口（廃止した上部タブの代替）。モバイル・PC
// 両シェル共用のこのタブに置き、サブタブより上（常に常設）に出す。
// (2026-12-18 入口廃止) 公開スクラップブック（/scrapbooks/）の入口は
// 廃止し、公開スクラップマップ（/map/）1枚にする
// (design-p3) icon は絵文字ではなく線画アイコン（MemoIcon）の名前。
// 地図の絵文字🗺️と線画地図アイコンの二重表現をやめ、線画1系統に揃える
const PUBLIC_LINKS = [
  { href: '/map/', label: '公開スクラップマップ', icon: 'map' },
]

export default function MobileOtherTab() {
  const [sub, setSub] = useState('achievements')
  const loc = useLocationSearch('other')

  return (
    // (#xx) 縦1カラム・単一スクロール（2026-12-08）: 従来の上下2分割
    // （場所ブロック／サブタブ内容がそれぞれ flex-1 のスクロール箱）をやめ、
    // 外側1つのスクロール領域に上から順に積み、余白は従来どおり px-3 py-3 space-y-3。
    <div className="h-full overflow-y-auto" data-testid="mobile-other-tab">
      {/* (2026-12-18) 公開ページの入口。上部タブ廃止の代替としてサブタブより
          上に常設する。(2026-12-18 入口廃止) 公開スクラップマップ1枚の
          大きなカード（横幅いっぱい・アイコン上・ラベル下）にする */}
      <div className="px-3 pt-3" data-testid="other-public-links">
        <p className="px-1 pb-1.5 text-[11px] font-semibold tracking-wider text-slate-500">公開ページ</p>
        <div className="grid grid-cols-1 gap-2">
          {PUBLIC_LINKS.map((link) => (
            <a
              key={link.href}
              href={link.href}
              className="min-h-24 flex flex-col items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2 py-3 text-center shadow-sm hover:bg-slate-50"
            >
              <MemoIcon name={link.icon} className="w-7 h-7" />
              <span className="text-[13px] font-bold leading-snug text-slate-700">{link.label}</span>
            </a>
          ))}
        </div>
      </div>
      {/* (#59) 場所指定ブロック（検索タブと共有の構造）。このタブ側は独立に
          場所を設定して取得できる。地図は registerAsShared=false。
          内容は内容なりの高さ（引き伸ばさない） */}
      {/* サブタブのバー（実績が左端でデフォルト表示） */}
      <div className="bg-white border-b border-slate-200 px-2 pt-2">
        <div className="flex gap-1" role="tablist" aria-label="その他の機能">
          {SUBTABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={sub === t.id}
              onClick={() => setSub(t.id)}
              className={`min-h-[44px] flex-1 text-[13px] rounded-lg transition-colors ${
                sub === t.id
                  ? 'bg-primary-600 text-white font-bold shadow-sm border-b-2 border-primary-800'
                  : 'text-slate-500 border-b-2 border-slate-200 hover:text-slate-700'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* 選択中サブタブの内容（スクロール領域の一部として流れ続ける） */}
      {sub === 'achievements' && (
        <div className="px-3 py-3">
          <AchievementsSection />
        </div>
      )}
      {sub === 'batch' && (
        <>
          <div className="px-3 py-3">
            <LocationSearchBlock
              loc={loc}
              registerAsShared={false}
              idPrefix="other"
              fetchAllMode
            />
          </div>
          <MobileBatchMatch />
        </>
      )}
      {sub === 'about' && (
        <div className="p-4">
          <AboutPanel />
        </div>
      )}
    </div>
  )
}
