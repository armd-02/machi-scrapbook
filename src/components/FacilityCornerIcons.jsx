import React from 'react'
import { cornerAmenityIcons, cornerAmenityChipIcons, cornerWikiChip } from '../utils/cardCornerIcons'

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
 *   情報が無い（未記録）ときは表示しない（判定は cornerAmenityIcons）。
 * - (card-compact) Wi-Fi・電源は施設情報を閉じていても常時表示する:
 *   右下の車椅子アイコンと同じデザインのピルで車椅子の左側に並べ、
 *   意味の文字は ♿「対応/一部」、⚡「あり」、Wi-Fi は「有/無」（SVGマーク＋文字）。
 *   車椅子 no・未登録、Wi-Fi 未登録、電源のなし・未登録は出さない。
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
 * @param {boolean} [props.wiki] true かつ tags.wikipedia があるとき
 *   「Wiki」文字チップ（Wikipedia 記事へのリンク）を列末尾に追加する
 *   （design-fix-wiki-chip-row）
 */
export default function FacilityCornerIcons({ tags, compact = false, wiki = false }) {
  const icons = compact
    ? cornerAmenityChipIcons(cornerAmenityIcons(tags))
    : cornerAmenityIcons(tags)
  const wikiChip = wiki ? cornerWikiChip(tags) : null
  if (icons.length === 0 && !wikiChip) return null
  return (
    <div
      className="pointer-events-none absolute bottom-1 right-1 z-10 flex max-w-[114px] flex-wrap items-center justify-end gap-1"
      data-testid="corner-icons"
    >
      {icons.map((it) => (
        <span
          key={it.key}
          role="img"
          aria-label={it.label}
          title={it.label}
          className={`inline-flex h-5 items-center gap-0.5 rounded-full pl-1 pr-1.5 text-[10px] font-medium leading-none shadow-sm ring-1 ${TONE_CHIP_CLASSES[it.tone]}`}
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
          className="pointer-events-auto inline-flex h-5 items-center rounded-full bg-white/95 px-1.5 text-[10px] font-semibold leading-none text-slate-800 shadow-sm ring-1 ring-slate-300 hover:bg-white"
        >
          {wikiChip.text}
        </a>
      )}
    </div>
  )
}