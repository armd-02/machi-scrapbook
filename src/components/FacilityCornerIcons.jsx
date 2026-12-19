import React from 'react'
import { cornerAmenityIcons, cornerAmenityChipIcons } from '../utils/cardCornerIcons'

/**
 * (card-corner-icons) 施設カード右下の設備チップ（車椅子 ♿ / Wi-Fi 📶 / 電源 ⚡）。
 *
 * - 右下に絶対配置（bottom-1 right-1）で重ねる。チップは不透明背景＋影なので、
 *   右側の写真／地図サムネイル帯やテキストと重なっても読める。
 * - pointer-events-none なのでカードのタップ（選択）を邪魔しない。
 *   ＋ボタン（カード右上）のタップ領域には影響しない。
 * - (card-compact) Wi-Fi・電源は施設情報を閉じていても常時表示する:
 *   右下の車椅子アイコンと同じデザインのピルで車椅子の左側に並べ、
 *   それぞれの登録ありの場合だけ出す（cornerAmenityChipIcons・
 *   design-fix-power-chip）。📶 は意味文字なし、♿ は「対応/一部」、
 *   ⚡ は「あり」の意味文字付き。
 * - 判定は純粋関数 cornerAmenityIcons（utils/cardCornerIcons.js）。
 *   「あり」だけを出す方針（design-p3）: 車椅子 no・未登録、Wi-Fi・電源の
 *   なし・未登録は出さない。車椅子 limited は「一部」と分かる表示を残す。
 * - 色だけに頼らない（design-p3）: アイコンの横に意味を表す文字
 *   バッジ（対応／一部／あり）をピル内に表示する。aria-label / title も維持。
 */
const TONE_CHIP_CLASSES = {
  yes: 'bg-emerald-50 text-emerald-700 ring-emerald-300',
  limited: 'bg-amber-50 text-amber-700 ring-amber-300',
}

export default function FacilityCornerIcons({ tags, compact = false }) {
  const icons = compact
    ? cornerAmenityChipIcons(cornerAmenityIcons(tags))
    : cornerAmenityIcons(tags)
  if (icons.length === 0) return null
  return (
    <div
      className="pointer-events-none absolute bottom-1 right-1 z-10 flex items-center gap-1"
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
          <span aria-hidden="true" className="text-[11px]">{it.icon}</span>
          <span aria-hidden="true">{it.text}</span>
        </span>
      ))}
    </div>
  )
}