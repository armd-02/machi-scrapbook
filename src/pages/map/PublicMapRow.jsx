import React, { useState } from 'react'
import FacilityPhotoCredit from '../../components/FacilityPhotoCredit'
import { useFacilityThumbnail } from '../../hooks/useFacilityThumbnail'
import { memochoKeyOf } from '../../utils/memocho'
import { facilityTypeLabel, formatAddress, safeWebsite } from '../../utils/facilityLabels'
import { getFacilityIcon, facilityIconUrl } from '../../utils/facilityIcon'
import { keyInfoFor } from '../../utils/categoryProfiles'
import { formatOpeningHoursJa } from '../../utils/openingHours'

/**
 * (公開マップ) 施設行（PublicMapPage の一覧）。
 *
 * コンパクト見出しを常時表示し、タップ（選択）で詳細部分を展開する。
 * 展開中はアプリ側カード（MobileFacilityCard）と同じ優先順位
 * （image / wikimedia_commons / wikidata P18 / wikipedia → 地図サムネイル）で
 * 写真／地図サムネイルを detailed 部分の上部に表示する
 * （useFacilityThumbnail で共通ロジック。選択＝展開されるまで取得しない）。
 */
export function PublicMapRow({ item, onSelect, selected = false }) {
  const key = memochoKeyOf(item)
  const tags = item.tags || {}
  const rating = Number.isInteger(item.rating) ? item.rating : 0
  const memo = item.memo || ''
  const typeLabel = facilityTypeLabel(item)
  const iconUrl = facilityIconUrl(getFacilityIcon(tags))
  const address = formatAddress(tags)
  const phone = tags.phone || tags['contact:phone'] || ''
  const websiteUrl = safeWebsite(tags)
  const openingHours = formatOpeningHoursJa(tags.opening_hours)
  const infoItems = keyInfoFor(item).items

  const [detailsOpen, setDetailsOpen] = useState(false)
  // 写真／地図サムネイルは選択（展開）されてから遅延取得する（全行一斉取得しない）
  const { rootRef, activePhoto, thumbnail, hasThumbnail } = useFacilityThumbnail(item, { enabled: selected })

  return (
    <div
      ref={rootRef}
      id={`map-card-${key}`}
      className={`scrap-card pm-row relative bg-[#fffdf7] border rounded-md shadow-[2px_3px_0_rgba(160,130,80,0.16)] overflow-hidden transition-transform ${
        selected ? 'facility-card--selected pm-row--selected' : 'border-[#eadfc6]'
      }`}
    >
      {/* コンパクト見出し（常時表示）: タップでこの行を選択/解除 */}
      <div
        role="button"
        tabIndex={0}
        aria-pressed={selected}
        onClick={() => onSelect(item)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            onSelect(item)
          }
        }}
        className="pm-row-head flex cursor-pointer items-center gap-1.5 px-3 py-2"
      >
        <img src={iconUrl} alt="" aria-hidden="true" loading="lazy" className="h-6 w-6 shrink-0" />
        <span className="min-w-0 truncate text-sm font-bold text-slate-800">{item.name}</span>
        {rating > 0 && (
          <span className="shrink-0 text-xs leading-none text-amber-500" aria-label={`評価 ${rating} / 5`}>
            {'★'.repeat(rating)}
            {'☆'.repeat(5 - rating)}
          </span>
        )}
        {typeLabel && typeLabel !== item.name && (
          <span className="ml-auto max-w-[45%] shrink-0 truncate rounded-full bg-amber-100 px-2 py-0.5 text-[11px] text-amber-800" title={typeLabel}>
            {typeLabel}
          </span>
        )}
      </div>
      {/* メモ要約（1行省略）: 非選択時のみ。選択時は詳細に全文が出るため出さない */}
      {memo !== '' && !selected && (
        <p className="truncate px-3 pb-2 text-xs text-slate-500">{memo}</p>
      )}
      {/* 詳細部分: 選択された行だけ開く（表示切替と同じ描画で一覧の位置を補正） */}
      <div
        className={`pm-row-details${selected ? ' pm-row-details--open' : ''}`}
        aria-hidden={!selected}
      >
        <div className="min-h-0 overflow-hidden">
          <div className="space-y-1 border-t border-[#eadfc6] px-3 py-2">
            {/* 写真／地図サムネイル: 情報（メモ・住所等）を圧迫しないよう全幅の
                固定高さブロックで行の先頭に置く（モバイル幅でも崩れない） */}
            {selected && hasThumbnail && (
              <div className="space-y-1">
                <img key={thumbnail} src={thumbnail}
                  alt={activePhoto ? item.name + 'の写真' : ''}
                  referrerPolicy="no-referrer"
                  onError={activePhoto?.nextPhoto}
                  className="h-36 w-full rounded-md border border-[#eadfc6] object-cover" />
                <FacilityPhotoCredit photo={activePhoto} />
              </div>
            )}
            {memo !== '' && (
              <p className="whitespace-pre-line break-words text-xs text-slate-600">
                <span className="text-slate-400">メモ</span>
                <span className="ml-1">{memo}</span>
              </p>
            )}
            {item.book && (
              <p className="break-words text-xs text-slate-600">
                <span className="text-slate-400">ブック</span>
                <span className="ml-1">{item.book}</span>
              </p>
            )}
            {address && (
              <p className="break-words text-xs text-slate-600">
                <span className="text-slate-400">住所</span>
                <span className="ml-1">📍 {address}</span>
              </p>
            )}
            {phone && (
              <p className="text-xs text-slate-600">
                <a href={`tel:${phone}`} className="text-primary-600">
                  <span className="text-slate-400">電話</span>
                  <span> 📞 {phone}</span>
                </a>
              </p>
            )}
            {websiteUrl && (
              <p className="text-xs text-slate-600">
                <a href={websiteUrl} target="_blank" rel="noreferrer" className="break-all text-primary-600">
                  <span className="text-slate-400">Web</span>
                  <span> 🌐 {websiteUrl}</span>
                </a>
              </p>
            )}
            {openingHours && (
              <p className="whitespace-pre-line break-words text-xs text-slate-600">
                <span className="text-slate-400">営業時間</span>
                <span className="ml-1">{openingHours}</span>
              </p>
            )}
            <button
              type="button"
              aria-expanded={detailsOpen}
              onClick={() => setDetailsOpen((open) => !open)}
              className="flex min-h-7 items-center gap-1 text-xs font-medium text-slate-600"
            >
              <span aria-hidden="true">{detailsOpen ? '▼' : '▶'}</span>
              施設情報
            </button>
            {detailsOpen && infoItems.length > 0 && (
              <ul className="space-y-1">
                {infoItems.map((it) => (
                  <li key={it.key} className="break-words text-xs text-slate-600">
                    {it.text}
                  </li>
                ))}
              </ul>
            )}
            {/* 追加・削除ボタンは置かない（実機指示 2026-12-12） */}
          </div>
        </div>
      </div>
    </div>
  )
}