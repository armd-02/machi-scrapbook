import React from 'react'
import { parseWikipediaTag, wikipediaArticleUrl, parseWikidataTag, wikidataUrl } from '../utils/wikipedia'

/**
 * (design-fix-wiki-icons) Wikipedia／Wikidata のアイコンボタン。
 *
 * 旧: 施設情報の.related links内に「Wikipediaで読む」「Wikidataで見る」の
 * 文字リンクを表示していたが、写真／地図サムネイルの右下に縦積みする
 * アイコンボタンへ移設した（ユーザー提案 2026-12-19）。
 *
 * - 右下（right-1）に縦積み（flex-col）で置く。
 * - 右下の設備チップ（FacilityCornerIcons・bottom-1・h-5）と
 *   重ならない位置に配置する:
 *     abovePlus=true:  ＋ボタン（サムネイル右下 bottom-8・32px）がある場合。
 *                       その上（bottom-16）に置く。
 *     abovePlus=false: 設備チップの上（bottom-8）に置く。
 * - tags.wikipedia／tags.wikidata が登録されている場合のみ表示
 *   （parseWikipediaTag／parseWikidataTag・旧文字リンクと同じ判定。
 *    不正な値は null になり出ない）。
 * - (design-fix-chip-labels) 車椅子チップ（FacilityCornerIcons）と同じ
 *   ピル型チップのデザイン（h-5・rounded-full・ring・shadow・小文字）。
 *   旧: 白丸ボタン（h-7 w-7・rounded-full の正方形）だった。
 * - アイコンはブランドの文字（W／Q・serif 太字）をピルの中に表示する。
 *   文字リンク時代と同じ目的を aria-label／title
 *   （「Wikipediaで読む」「Wikidataで見る」）で表現する。
 * - onClick で伝播を止めるため、カード選択（onSelect）を発火しない。
 */
export default function FacilityWikiIcons({ tags, abovePlus = false }) {
  const wikiRef = parseWikipediaTag(tags?.wikipedia)
  const wikidataQid = parseWikidataTag(tags?.wikidata)
  if (!wikiRef && !wikidataQid) return null
  const items = []
  if (wikiRef) {
    items.push({
      key: 'wikipedia',
      glyph: 'W',
      label: 'Wikipediaで読む',
      href: wikipediaArticleUrl(wikiRef),
    })
  }
  if (wikidataQid) {
    items.push({
      key: 'wikidata',
      glyph: 'Q',
      label: 'Wikidataで見る',
      href: wikidataUrl(wikidataQid),
    })
  }
  return (
    <div
      className={`absolute right-1 z-20 flex flex-col items-end gap-1 ${abovePlus ? 'bottom-16' : 'bottom-8'}`}
      data-testid="wiki-icons"
    >
      {items.map((it) => (
        <a
          key={it.key}
          href={it.href}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={it.label}
          title={it.label}
          onClick={(e) => e.stopPropagation()}
          className="inline-flex h-5 items-center rounded-full bg-white/95 px-1.5 text-[10px] font-bold leading-none text-slate-800 shadow-sm ring-1 ring-slate-300 hover:bg-white"
        >
          <span aria-hidden="true" className="font-serif">{it.glyph}</span>
        </a>
      ))}
    </div>
  )
}