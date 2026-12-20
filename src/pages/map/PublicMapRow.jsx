import React, { useState } from 'react'
import { useFacilityThumbnail } from '../../hooks/useFacilityThumbnail'
import { memochoKeyOf } from '../../utils/memocho'
import { facilityName } from '../../utils/facilityLabels'
import { getFacilityIcon, facilityIconUrl, FACILITY_ICON_IMG_CLASS } from '../../utils/facilityIcon'
// (facility-info-unify) 施設情報の表示要素・コードは共通部品に統一
// （アプリ側の施設カード MobileFacilityCard と同じ FacilityInfoRows を使用）
import { FacilityInfoRows, FacilityInfoToggle, FacilityContactRows } from '../../components/FacilityInfoRows'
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
 *   - 施設情報は共通部品 FacilityInfoRows（アプリ側の施設カードと同一の
 *     定義・並び順）を「施設情報」開閉内に表示する
 *   - 連絡先行（電話 tel: / Webサイト 🌐 リンク）は開閉に関係なく常時表示
 *     （アプリ側の compact カードと同じ）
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
  const iconUrl = facilityIconUrl(getFacilityIcon(tags))

  const [detailsOpen, setDetailsOpen] = useState(false)
  // 写真／地図サムネイルは選択（展開）されてから遅延取得する（全行一斉取得しない）
  const { rootRef, activePhoto, thumbnail, hasThumbnail } = useFacilityThumbnail(item, { enabled: selected })

  return (
    <div
      ref={rootRef}
      id={`map-card-${key}`}
      // (card-tape-clipped) カード本体の overflow-hidden は scrap-card::before
      // のテープ（上端からはみ出す部分）を切り取っていたため廃止。
      // サムネイル帯の角丸クリップは下のラッパーで担保する。
      className={`scrap-card pm-row facility-card relative flex w-full items-stretch transition-transform ${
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
          {/* (facility-card-icon-smaller) 見出しにフォーカスリング（選択枠）は付けない。
              選択表示は行全体の facility-card--selected で示す（ユーザー指摘 2026-12-20）。
              アイコンは施設名の文字サイズ（text-base = 16px）に合わせて
              h-4 w-4 に縮小。他画面の施設アイコンも同じ 16px に揃えている。 */}
          <img src={iconUrl} alt="" aria-hidden="true" loading="lazy" className={`h-4 w-4 shrink-0 ${FACILITY_ICON_IMG_CLASS}`} />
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
              {memo !== '' && (
                <p className="whitespace-pre-line break-words text-xs text-slate-600">
                  <span className="text-slate-500">メモ</span>
                  <span className="ml-1">{memo}</span>
                </p>
              )}
              {/* (book-name-header) 冊子名は行に表示しない（ヘッダーに集約・ユーザー指摘 2026-12-21）
              {/* (facility-info-unify) 連絡先行: 電話・Webサイト 🌐 リンクは
                  「施設情報」の開閉に関係なく常時表示（アプリ側の compact
                  カードと同じ）。施設情報は開閉内の FacilityInfoRows に統一
                  （種別・住所・営業時間・カテゴリ項目・Wikidata・OSM ID・
                  写真出典など。アプリ側の施設カードと同一の定義） */}
              <FacilityContactRows result={item} />
              {/* (public-map-info-open) 「施設情報」はタップでのみ開閉する。
                  開閉ボタンは右下の設備チップ列（FacilityCornerIcons の
                  action prop・選択行のみ）に並ぶ（facility-info-button-smaller）。
                  開くとアプリ側カードと同じ全項目の施設情報が表示される
                  （種別行は常にあるため、空セクションになることはない） */}
              {detailsOpen && (
                <FacilityInfoRows result={item} photo={activePhoto} />
              )}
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
        <div className="relative flex [contain:size] w-[118px] shrink-0 self-stretch overflow-hidden rounded-r-[5px]">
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
          チップで並べる。施設情報を開かなくても見える。
          (official-site-chip) 🌐＋「公式」リンクチップも同じ列末尾に並べる。
          (facility-info-button-smaller) 選択行では「施設情報」開閉ボタンを
          同じサイズ・余白のチップとして列末尾に並べる（未選択行は従来どおり
          ボタン非表示）。タップ領域44px（疑似要素 .tap-44）で維持 */}
      <FacilityCornerIcons
        tags={tags}
        compact
        site
        action={selected ? (
          <FacilityInfoToggle
            open={detailsOpen}
            onToggle={() => setDetailsOpen((open) => !open)}
          />
        ) : null}
      />
    </div>
  )
}