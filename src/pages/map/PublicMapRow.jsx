import React, { useState } from 'react'
import FacilityPhotoCredit from '../../components/FacilityPhotoCredit'
import { useFacilityThumbnail } from '../../hooks/useFacilityThumbnail'
import { memochoKeyOf } from '../../utils/memocho'
import { facilityName, facilityTypeLabel, formatAddress, safeWebsite } from '../../utils/facilityLabels'
import { getFacilityIcon, facilityIconUrl, FACILITY_ICON_IMG_CLASS } from '../../utils/facilityIcon'
import { keyInfoFor } from '../../utils/categoryProfiles'
import { formatOpeningHoursJa } from '../../utils/openingHours'
import FacilityCornerIcons from '../../components/FacilityCornerIcons'

/**
 * (公開マップ) 施設行（PublicMapPage の一覧）。
 *
 * コンパクト見出しを常時表示し、タップ（選択）で詳細部分を展開する。
 * 見た目はアプリ側カード（MobileFacilityCard の compact + showMapThumb 形）に
 * 揃える（ユーザー指摘 2026-12-17）:
 *   - カード枠は facility-card（scrap-card）＋選択時 facility-card--selected
 *   - タイトルはアイコン＋text-base の太字（改行可）。余白は p-3
 *   - 種別は施設情報の展開内に表示する（カード表面の種別バッジは
 *     サムネイルや距離と被るため削除済み・design-fix-type-badge-info）
 *   - 写真／地図サムネイルはカード右側の固定幅（118px・全高）の帯
 *     （アプリ側の showMapThumb レイアウトと同じ位置・サイズ感）
 * 写真の取得経路もアプリ側と同じ useFacilityThumbnail
 * （image / wikimedia_commons / wikidata P18 / wikipedia → 地図サムネイル）。
 * 選択＝展開されるまで取得しない。
 */
export function PublicMapRow({ item, onSelect, selected = false }) {
  const name = facilityName(item)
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
  const infoItems = keyInfoFor(item).items.filter(
    (it) => it.key !== 'address' && it.key !== 'phone' && it.key !== 'website' && it.key !== 'wheelchair'
  )

  const [detailsOpen, setDetailsOpen] = useState(false)
  // 写真／地図サムネイルは選択（展開）されてから遅延取得する（全行一斉取得しない）
  const { rootRef, activePhoto, thumbnail, hasThumbnail } = useFacilityThumbnail(item, { enabled: selected })

  return (
    <div
      ref={rootRef}
      id={`map-card-${key}`}
      className={`scrap-card pm-row facility-card relative flex w-full items-stretch overflow-hidden transition-transform ${
        selected ? 'facility-card--selected' : ''
      }`}
    >
      <div className="min-w-0 flex-1 space-y-1 p-3">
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
          className="pm-row-head flex cursor-pointer items-start gap-1.5 rounded">
          {/* (public-map-row-icon-frame) 見出しにフォーカスリング（選択枠）は付けない。
              選択表示は行全体の facility-card--selected で示す（ユーザー指摘 2026-12-20）。
              アイコンは 20px（h-5 w-5）に縮小。他画面の 24px は変えない。 */}
          <img src={iconUrl} alt="" aria-hidden="true" loading="lazy" className={`h-5 w-5 shrink-0 ${FACILITY_ICON_IMG_CLASS}`} />
          <h3 className="min-w-0 break-words text-base font-bold text-slate-800">{name}</h3>
          {rating > 0 && (
            /* (design-p3) 表示専用の星は小さく淡く（登録・フィルタ用の44px星とは別格） */
            <span className="shrink-0 text-[10px] leading-5 text-amber-400" aria-label={`評価 ${rating} / 5`}>
              {'★'.repeat(rating)}
              {'☆'.repeat(5 - rating)}
            </span>
          )}
        </div>
        {/* メモ要約（1行省略）: 非選択時のみ。選択時は詳細に全文が出るため出さない */}
        {memo !== '' && !selected && (
          <p className="truncate text-xs text-slate-500">{memo}</p>
        )}
        {/* 詳細部分: 選択された行だけ開く（表示切替と同じ描画で一覧の位置を補正） */}
        <div
          className={`pm-row-details${selected ? ' pm-row-details--open' : ''}`}
          aria-hidden={!selected}
        >
          <div className="min-h-0 overflow-hidden">
            <div className="space-y-1">
              {/* (design-fix-type-badge-info) 種別行: カード右上の種別バッジは
                  廃止し、展開内の施設情報に表示する（アプリ側の
                  MobileFacilityCard と同じ「ラベル＋値」の書式） */}
              {typeLabel && (
                <p className="break-words text-xs text-slate-600">
                  <span className="text-slate-500">種別</span>
                  <span className="ml-1">{typeLabel}</span>
                </p>
              )}
              {memo !== '' && (
                <p className="whitespace-pre-line break-words text-xs text-slate-600">
                  <span className="text-slate-500">メモ</span>
                  <span className="ml-1">{memo}</span>
                </p>
              )}
              {item.book && (
                <p className="break-words text-xs text-slate-600">
                  <span className="text-slate-500">ブック</span>
                  <span className="ml-1">{item.book}</span>
                </p>
              )}
              {address && (
                <p className="break-words text-xs text-slate-600">
                  <span className="text-slate-500">住所</span>
                  <span className="ml-1">📍 {address}</span>
                </p>
              )}
              {phone && (
                <p className="text-xs text-slate-600">
                  <a href={`tel:${phone}`} className="text-primary-600 underline">
                    <span className="text-slate-500">電話</span>
                    <span> 📞 {phone}</span>
                  </a>
                </p>
              )}
              {websiteUrl && (
                <p className="text-xs text-slate-600">
                  <a href={websiteUrl} target="_blank" rel="noreferrer" className="break-all text-primary-600 underline">
                    <span className="text-slate-500">Web</span>
                    <span> 🌐 {websiteUrl}</span>
                  </a>
                </p>
              )}
              {openingHours && (
                <p className="whitespace-pre-line break-words text-xs text-slate-600">
                  <span className="text-slate-500">営業時間</span>
                  <span className="ml-1">{openingHours}</span>
                </p>
              )}
              <button
                type="button"
                aria-expanded={detailsOpen}
                onClick={() => setDetailsOpen((open) => !open)}
                className="flex min-h-7 items-center gap-1 text-xs font-medium text-slate-600"
              >
                <span aria-hidden="true">{detailsOpen ? '▾' : '▸'}</span>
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
              {/* (public-map-info-open) 追加情報が0件でも「施設情報」を開いた
                  時に案内を出し、押しても何も起きない状態をなくす。住所・電話・
                  Web・車椅子は展開内の固定行既出のため infoItems から除外して
                  おり（fa50d87）、その情報がしかない施設では0件になりがち
                  （実データ17件中13件が該当）。 */}
              {detailsOpen && infoItems.length === 0 && (
                <p className="text-xs text-slate-500">追加情報が登録されていません</p>
              )}
              {/* 写真の出典（アプリ側カードと同じ FacilityPhotoCredit・写真があるときだけ） */}
              {selected && <FacilityPhotoCredit photo={activePhoto} />}
              {/* 追加・削除ボタンは置かない（実機指示 2026-12-12） */}
            </div>
          </div>
        </div>
      </div>
      {/* 写真／地図サムネイル（アプリ側の showMapThumb と同じ）: カード右側の
          固定幅（118px・最低高さ112px）の帯がカード高さいっぱいに埋まる。
          帯を flex にし img を self-stretch にして広げる（percent 高さ h-full
          依存にしない）。MobileFacilityCard と同じ理由で、height:100% が解決
          できない環境では置換要素が本来の縦横比の高さに落ち込み横長写真で
          余白が出るため。 */}
      {selected && hasThumbnail && (
        <div className="relative flex [contain:size] w-[118px] shrink-0 self-stretch">
          <img key={thumbnail} src={thumbnail}
            alt={activePhoto ? name + 'の写真' : ''}
            referrerPolicy="no-referrer"
            onError={activePhoto?.nextPhoto}
            className="w-full min-w-0 self-stretch object-cover" />
        </div>
      )}
      {/* (card-compact / design-fix-power-chip) 右下の設備アイコン: 電源 ⚡・
          Wi-Fi マーク（design-fix-wifi-icon: SVG・design-fix-chip-labels:
          有りが「有」／無りが「無」・未記録は非表示）・車椅子 ♿ を同じデザインの
          チップで並べる。施設情報を開かなくても見える */}
      <FacilityCornerIcons tags={tags} compact />
    </div>
  )
}