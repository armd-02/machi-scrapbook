import React from 'react'
import { cornerAmenityIcons, cornerAmenityChipIcons, cornerWikiChip, cornerSiteChip } from '../utils/cardCornerIcons'

/**
 * (card-corner-icons) 施設カード右下の設備チップ（車椅子 ♿ / Wi-Fi マーク / 電源 ⚡）。
 *
 * - (design-fix-wifi-icon) Wi-Fi のアイコンは 📶（携帯電話の電波強度に
 *   見える）でなく、Wi-Fi の定番マーク（下に点＋上に広がる弧3本）の SVG
 *   （WifiGlyph・currentColor・チップの配色に追従）を描画する。車椅子・
 *   電源の絵文字チップ（♿ ⚡）と同じピルデザインで統一する。
 *   Wi-Fi エントリの icon は null（utils/cardCornerIcons.js）で、key
 *   'wifi' のときだけ SVG に置き換える。
 * - 右下に絶対配置（bottom-1 right-1）で重ねる。チップは不透明背景＋影なので、
 *   右側の写真／地図サムネイル帯やテキストと重なっても読める。
 * - pointer-events-none なのでカードのタップ（選択）を邪魔しない。
 *   ＋ボタン（カード右上）のタップ領域には影響しない。
 *   例外: Wiki チップ（下記）はリンクなので pointer-events-auto を戻す。
 * - (design-fix-chip-labels) Wi-Fi チップは internet_access 等で有りが分かる
 *   ときはアイコン＋「有」、無いことが分かるときはアイコン＋「無」を表示する。
 *   情報が未登録のときは表示しない（判定は cornerAmenityIcons）。
 * - (card-compact) Wi-Fi・電源は施設情報を閉じていても常時表示する:
 *   右下の車椅子アイコンと同じデザインのピルで車椅子の左側に並べ、
 *   意味の文字は ♿「対応/一部」、⚡「あり」、Wi-Fi は「有/無」（SVGマーク＋文字）。
 *   電源は「あり」のときに表示する。
 *   車椅子 limited は「一部」と分かる表示を残す。
 * - 色だけに頼らない（design-p3）: アイコンの横に意味を表す文字
 *   バッジ（対応／一部／あり／有／無）をピル内に表示する。
 *   aria-label / title も維持。
 * - (design-fix-wiki-chip-row) wiki prop が true かつ tags.wikipedia が
 *   あるときは、車椅子チップの隣（チップ列の末尾・右端）に「Wiki」文字
 *   チップを横並びで追加する。チップは写真／地図サムネイル帯（幅118px）の
 *   中に収めるため max-w-[114px]（帯118px − 右余白4px）で幅を抑え、
 *   収まらないときは flex-wrap で複数行に折り返す（行は下から上に積む）。
 *   Wiki チップは Wikipedia 記事へのリンク（href・target=_blank）で、
 *   クリックは伝播を止めてカード選択（onSelect）を発火しない。
 *   旧: 写真右下に縦積みする W アイコンボタン（FacilityWikiIcons・削除済み）。
 * - (official-site-chip) site prop が true かつ公式サイト（SNSドメインでない
 *   website / official_website / contact:website）があるときは、チップ列の
 *   末尾に 🌐＋「公式」のリンクチップを追加する。タップで公式サイトを開く
 *   （Wiki チップと同じく pointer-events-auto・クリックの伝播止め）。
 *   カード本文の「公式サイト」リンク行は削除済みで、チップが唯一の導線。
 * - (facility-info-button-smaller) action prop にノード（「施設情報」開閉
 *   ボタン FacilityInfoToggle）を渡すと、チップ列の末尾に同じサイズ・
 *   余白で並べる。タップ領域44px（疑似要素）と pointer-events-auto は
 *   ノード側のクラスが担う。
 */
const TONE_CHIP_CLASSES = {
  yes: 'bg-emerald-50 text-emerald-700 ring-emerald-300',
  limited: 'bg-amber-50 text-amber-700 ring-amber-300',
  // (design-fix-chip-labels) Wi-Fi なし（「無」）は中立なグレー系
  no: 'bg-slate-100 text-slate-500 ring-slate-300',
}

/**
 * (design-fix-wifi-icon) Wi-Fi の定番マーク: 下に点＋上に広がる弧3本。
 * 24x24・currentColor・stroke 2.4（MemoIcon と同じ線画系統だが、
 * チップ内で読みやすく太め）。装飾用のため aria-hidden（親のチップが
 * role="img"＋aria-label を担う）。弧は下の点（12, 19.5）を中心にした
 * 半径 4.5 / 9 / 13.5・上下45°の弧。
 */
function WifiGlyph() {
  return (
    <svg aria-hidden="true" className="size-3 shrink-0" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
      <path d="M8.82 16.32a4.5 4.5 0 0 1 6.36 0" />
      <path d="M5.64 13.14a9 9 0 0 1 12.72 0" />
      <path d="M2.45 9.95a13.5 13.5 0 0 1 19.1 0" />
      <circle cx="12" cy="19.5" r="2.1" fill="currentColor" stroke="none" />
    </svg>
  )
}

/**
 * @param {object} props
 * @param {object|null|undefined} props.tags OSM タグ
 * @param {boolean} [props.compact] compact 表記の並び順（電源 → Wi-Fi → 車椅子）
 * @param {boolean} [props.showWheelchairNo] 車椅子の非対応も表示する
 * @param {boolean} [props.wiki] true かつ tags.wikipedia があるとき
 *   「Wiki」文字チップ（Wikipedia 記事へのリンク）を列末尾に追加する
 *   （design-fix-wiki-chip-row）
 * @param {boolean} [props.site] true かつ公式サイトタグがあるとき
 *   🌐＋「公式」リンクチップ（公式サイトへのリンク）を列末尾に追加する
 *   （official-site-chip）
 * @param {React.ReactNode} [props.action] チップ列の末尾に並べる追加ノード
 *   （「施設情報」開閉ボタン FacilityInfoToggle。同じサイズ・余白の
 *   チップとして描画する想定。タップ領域と pointer-events-auto は
 *   ノード側のクラスが担う）
 */
export default function FacilityCornerIcons({ tags, compact = false, wiki = false, site = false, action = null, layout = "corner", showWheelchairNo = false }) {
  const amenities = layout === "actions" ? [] : cornerAmenityIcons(tags, { showWheelchairNo })
  const icons = compact ? cornerAmenityChipIcons(amenities) : amenities
  const wikiChip = wiki ? cornerWikiChip(tags) : null
  const siteChip = site ? cornerSiteChip(tags) : null
  if (icons.length === 0 && !wikiChip && !siteChip && !action) return null
  return (
    <div
      className={layout === "actions"
        ? "flex flex-wrap items-center gap-2 [&>a]:h-8 [&>a]:rounded-md [&>a]:px-2 [&>a]:text-xs"
        : layout === "badges"
          ? "pointer-events-none ml-auto flex flex-wrap items-center justify-end gap-1 [&>span]:h-[22px] [&>span]:text-[11px] [&>a]:min-h-8 [&>a]:px-2 [&>a]:text-xs"
          : "pointer-events-none absolute bottom-1 right-1 z-10 flex max-w-[114px] flex-wrap items-center justify-end gap-1"}
      data-testid={layout === "badges" ? "facility-badges" : "corner-icons"}
    >
      {layout === "actions" && action}
      {icons.map((it) => (
        <span
          key={it.key}
          role="img"
          aria-label={it.label}
          title={it.label}
          className={`inline-flex h-5 items-center gap-0.5 rounded-md pl-1 pr-1.5 text-[10px] font-medium leading-none shadow-sm ring-1 ${TONE_CHIP_CLASSES[it.tone]}`}
        >
          <span aria-hidden="true" className="inline-flex items-center text-[11px]">
            {it.key === 'wifi' ? <WifiGlyph /> : it.icon}
          </span>
          <span aria-hidden="true">{it.text}</span>
        </span>
      ))}
      {/* (design-fix-wiki-chip-row) 「Wiki」文字チップ（車椅子チップの隣・
          列末尾）。リンクなので pointer-events-auto を戻し、クリックの
          伝播を止めてカード選択を邪魔しない。 */}
      {wikiChip && (
        <a
          href={wikiChip.href}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={wikiChip.label}
          title={wikiChip.label}
          onClick={(e) => e.stopPropagation()}
          className="pointer-events-auto inline-flex h-5 items-center gap-0.5 rounded-md bg-white/95 px-1.5 text-[10px] font-semibold leading-none text-slate-800 shadow-sm ring-1 ring-slate-300 hover:bg-white"
        >
          <svg aria-hidden="true" width="13" height="12" viewBox="0 0 16 14" fill="none">
            <path d="M1 2h4M6 2h4m2 0h3M2 2l4 10 2-5m-1-5 4 10 3-10"
              stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
          </svg>
          {wikiChip.text}
        </a>
      )}
      {/* (official-site-chip) 🌐＋「公式」リンクチップ（列末尾）。公式サイトを
          開くリンク。カード本文の「公式サイト」行は削除済みで重複しない。 */}
      {siteChip && (
        <a
          href={siteChip.href}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={siteChip.label}
          title={siteChip.label}
          onClick={(e) => e.stopPropagation()}
          className="pointer-events-auto inline-flex h-5 items-center gap-0.5 rounded-md bg-white/95 pl-1 pr-1.5 text-[10px] font-semibold leading-none text-slate-800 shadow-sm ring-1 ring-slate-300 hover:bg-white"
        >
          <span aria-hidden="true" className="inline-flex items-center text-[11px]">🌐</span>
          {siteChip.text}
        </a>
      )}
      {/* (facility-info-button-smaller) 追加ノード（「施設情報」開閉ボタン）を
          チップ列の末尾に並べる。見た目はチップと同一サイズ。
          タップ領域44px・pointer-events-auto はノード側のクラスが担う。 */}
      {layout !== "actions" && action}
    </div>
  )
}
