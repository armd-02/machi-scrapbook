import React from 'react'
import { cornerAmenityIcons } from '../utils/cardCornerIcons'

/**
 * (card-corner-icons) 施設カード右下の設備アイコン（車椅子 ♿ / Wi-Fi 📶 / 電源 ⚡）。
 *
 * - 右下に絶対配置（bottom-1 right-1）で重ねる。チップは不透明背景＋影なので、
 *   右側の写真／地図サムネイル帯やテキストと重なっても読める。
 * - pointer-events-none なのでカードのタップ（選択）を邪魔しない。
 *   ＋ボタン（カード右上）のタップ領域には影響しない。
 * - 判定は純粋関数 cornerAmenityIcons（utils/cardCornerIcons.js）。
 *   未登録の項目は出さない（色: 対応=緑 / 条件付き(limited)=amber / 非対応=赤）。
 * - 色だけに頼らない: role="img" と aria-label / title で意味を示す。
 */
const TONE_CHIP_CLASSES = {
  yes: 'bg-emerald-50 ring-emerald-300',
  limited: 'bg-amber-50 ring-amber-300',
  no: 'bg-rose-50 ring-rose-300',
}

export default function FacilityCornerIcons({ tags }) {
  const icons = cornerAmenityIcons(tags)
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
          className={`grid h-6 w-6 place-items-center rounded-full text-[13px] leading-none shadow-sm ring-1 ${TONE_CHIP_CLASSES[it.tone]}`}
        >
          <span aria-hidden="true">{it.icon}</span>
        </span>
      ))}
    </div>
  )
}