import React, { useState } from 'react'
import {
  facilityAliases,
  facilityName,
  formatAddress,
  formatLevel,
  safeWebsite
} from '../../utils/facilityLabels'
import { memochoKeyOf, isLocalFacility } from '../../utils/memocho'
import { useMemocho, isLastSaveOk } from '../../hooks/useMemocho'
import { useScrapbooks } from '../../hooks/useScrapbooks'
import { getFacilityIcon, facilityIconUrl, FACILITY_ICON_IMG_CLASS } from '../../utils/facilityIcon'
import FacilityCornerIcons from '../FacilityCornerIcons'
import { MemoDeleteConfirmBand, MemoScrapButton } from '../MemoScrapActions'
import MapSelectOverlay from '../MapSelectOverlay'
import { useFacilityThumbnail } from '../../hooks/useFacilityThumbnail'
// (facility-info-unify) 施設情報の表示要素・コードは共通部品に統一
// （公開マップの施設行 PublicMapRow と同じ FacilityInfoRows を使用）
import { FacilityInfoRows, FacilityInfoToggle, FacilityContactRows } from '../FacilityInfoRows'

// テスト・他コンポーネントの互換のために再エクスポート
export { facilityName, formatAddress, safeWebsite }

export function FacilityCardCheckbox({ label, checked, onChange }) {
  return (
    <label onClick={(event) => event.stopPropagation()}
      className="tap-44 shrink-0 w-8 h-8 grid place-items-center rounded-full bg-white/90 shadow-sm border border-slate-200 cursor-pointer">
      <input type="checkbox" checked={checked} onChange={onChange} aria-label={label}
        className="w-4 h-4 accent-primary-600" />
    </label>
  )
}

/**
 * モバイル施設カード（電話帳型）
 *
 * 構成: 施設名（大きめ・太字）を先頭に、その下にラベル付きの情報行を
 * 並べる。施設情報の表示要素・コードは共通部品 FacilityInfoRows に統一
 * してある（公開マップの施設行 PublicMapRow と同じ定義・同じ並び順）。
 *   - compact: カード表面に連絡先行（FacilityContactRows: 電話・🌐リンク）
 *     と「施設情報」開閉ボタン（FacilityInfoToggle）だけを出し、
 *     開閉内有全行（FacilityInfoRows）。電話・Webサイト行は表面と重複
 *     するため開閉内では出さない（phoneWebsite='hidden'）。
 *   - 非 compact: 開閉なしで全行。電話・Webサイト行は常時表示し、
 *     登録があればリンク（電話は tel:、Webサイトは外部リンク
 *     target=_blank）、未登録ならリンクにせず「-」と表記する
 *     （phoneWebsite='always'）。
 *   - 個別にタップできるようにカードは button ではなく div。
 *     施設名行（role=button）と地図サムネイルを個別に操作できる。
 *   - (design-fix-wiki-chip-row) Wikipedia リンクは右下の設備チップ列の
 *     「Wiki」文字チップ（FacilityCornerIcons wiki prop）で、施設情報の内には
 *     表示しない。（旧: 縦積みアイコンボタン FacilityWikiIcons・削除済み）
 *   - (official-site-chip) 公式サイトも同様に右下のチップ列の 🌐＋「公式」
 *     リンクチップ（FacilityCornerIcons site prop）で表示する。カード本文の
 *     「公式サイト」リンク行は削除済み（重複しない）。
 *   - 車椅子バッジ・欠落フィルタ時の「未登録」表示は従来どおり。
 *     extraBadges 指定時（バリアフリーカードなど）は内蔵バッジを出さず、
 *     右下の設備チップ（FacilityCornerIcons）に統一する。
 *
 * onSelect があればカード全体で施設を選択する。
 * OSM ID は施設情報の末尾に表示し、OpenStreetMap の地物ページへリンクする。
 *
 * showMapThumb: 固定サイズの地図サムネイルを右上に表示。
 *   mapImage が渡された場合は保存済み画像を使い、それ以外は遅延生成する。
 * distanceKm: 検索範囲の中心からの距離（km）。渡された場合だけ、
 *   施設名の行の右端に小さく「X.X km」と表示する（検索結果カード用）。
 */
export default function MobileFacilityCard({ result, onSelect, compact = Boolean(onSelect), bare = false, hideMemoToggle = false, cardId = null, selected = false, showMapThumb = false, mapImage, registrationBookId, onMemoAdded, onMemoFailed, distanceKm = null, extraBadges = null, cornerAction = null, selectionOnly = false, footer = null }) {
  const tags = result.tags || {}
  const name = facilityName(result, '（名称無し）')
  const aliases = facilityAliases(result)
  // 建物の階数（building:levels 等が登録されている場合だけタイトルに付記する）
  const levelLabel = formatLevel(tags)

  // (#77 P1-3) ローカル施設（手動追加）の区別表示。OSM 地物には出さない
  const isLocal = isLocalFacility(result)

  // 施設アイコン（コミュニティマップメーカー由来の対応表で判定。詳細は facilityIcon.js）
  // タグが無い・対応表に無い場合は fallback アイコン（表示は常に保証）
  const iconUrl = facilityIconUrl(getFacilityIcon(tags))

  // スクラップブック（第2ピース）: この施設が登録済みかどうか
  const { has, toggle } = useMemocho()
  const { books } = useScrapbooks()
  const osmId = memochoKeyOf(result)
  // (#76 V3) 保存判定は登録先冊子単位。registrationBookId が未指定（例: 公開地図）なら既定冊子。
  const regBook = registrationBookId ?? 'default'
  const registered = has(osmId, regBook)
  // 登録先（registrationBookId）の冊子名。保存成功フィードバックの文言に使う
  const targetBookName = books.find((b) => b.id === registrationBookId)?.name

  // (#73 U2) 保存済みボタンの誤削除防止: 確認帯を出しているか
  const [confirmDelete, setConfirmDelete] = useState(false)

  // リンクはカードの選択と独立して動作する。
  const stopOpen = (e) => e.stopPropagation()

  // (#73 U2) 保存済みボタンのタップ: 誤削除防止のため即削除せず確認帯を出す。
  // 未保存のときは追加（確認不要）し、保存成功時はフィードバックを呼ぶ。
  const onToggleMemo = (e) => {
    e.stopPropagation()
    if (registered) {
      setConfirmDelete(true)
      return
    }
    const action = toggle(result, regBook)
    if (action === 'added') {
      if (isLastSaveOk()) {
        if (onMemoAdded) onMemoAdded(targetBookName)
      } else if (onMemoFailed) {
        onMemoFailed()
      }
    }
  }

  // (#73 U2) 確認帯の操作: 「削除する」で初めて toggle（ごみ箱へ移動）、
  // 「キャンセル」または帯本体クリックで確認帯を消す。
  // (#76 V3) 削除も登録先冊子単位（他冊子の登録には影響しない）。
  const confirmRemoveMemo = () => {
    toggle(result, regBook)
    setConfirmDelete(false)
  }
  const cancelDeleteMemo = () => setConfirmDelete(false)

  // (地図サムネイル) 検索結果カード用: カード右側に地図サムネイルを表示する
  // 240×240 の画像を固定サイズの枠に表示する。
  // 読み込みロジック（遅延生成＋逐次キュー＋写真優先→地図サムネイル）は
  // 公開マップの施設行（PublicMapRow）と同じ useFacilityThumbnail で共有する。
  // - サムネイルはメモリキャッシュのみ（localStorage には保存しない）
  // - 生成失敗はセッション内でリトライせず、画像なしの通常表示に落とす
  const [detailsOpen, setDetailsOpen] = useState(false) // (design-fix-info-closed) 施設情報は初期閉じ（開閉はユーザー操作のみ）
  const { rootRef, activePhoto, thumbnail, hasThumbnail } = useFacilityThumbnail(result, {
    enabled: showMapThumb,
    mapImage,
  })
  // (design-fix-wiki-chip-row) Wikipedia の「Wiki」文字チップは設備チップ列
  // （FacilityCornerIcons）の末尾・車椅子チップの隣に横並びで置く
  // （写真幅以内に収まり、収まらないときは折り返す）。旧: 縦積みの W
  // アイコンボタン（FacilityWikiIcons・削除済み）。

  const activateFacility = () => {
    // (#73 U2) 別の操作（施設選択）で確認帯は消える（開いているときだけ更新）
    if (confirmDelete) {
      setConfirmDelete(false)
    }
    (onSelect)?.(result)
  }
  const selectFromCard = (event) => {
    if (!event.target.closest('a, button, [role="button"]')) activateFacility()
  }
  // (card-badge-plus-position) 操作ボタン（cornerAction）の配置先:
  // サムネイル帯の右上に絶対配置する。
  const cornerPosition = 'absolute right-1 top-1 z-20'
  // (design-fix-plus-corner) ＋/✕ボタンはカード右上角（サムネイルの上）に
  // 絶対配置する（ユーザー指示 2026-12-20: タイトル行右端だとサムネイル帯の
  // 左に来てカード中央寄りに見える）。見た目は共通部品 MemoScrapButton
  // （.card-action-btn = w-8 h-8・疑似要素で44pxタップ領域）に統一。
  // 距離表示はタイトル行に残す。
  const memoToggle = !hideMemoToggle && (
    <MemoScrapButton registered={registered} onClick={onToggleMemo} />
  )
  // (#73 U2) 保存済みボタンの確認帯: 共通部品 MemoDeleteConfirmBand
  // （束ねカード BarrierFreeBundleCard と統一。window.confirm 不使用）。
  const memoConfirmBand = confirmDelete && (
    <MemoDeleteConfirmBand onCancel={cancelDeleteMemo} onConfirm={confirmRemoveMemo} />
  )
  // (facility-info-unify) 施設情報の表示要素は共通部品 FacilityInfoRows に
  // 一本化した（公開マップの施設行 PublicMapRow と同じ定義・同じ並び順）。
  // - compact: カード表面に連絡先行（FacilityContactRows: 電話・🌐リンク）、
  //   「施設情報」開閉内有全行（FacilityInfoRows・電話/Webサイト行は表面と
  //   重複するため phoneWebsite='hidden'）
  // - 非 compact: 開閉なしで全行。電話・Webサイト行は常時表示
  //   （未登録なら「-」・phoneWebsite='always'）
  // - 車椅子バッジは extraBadges 指定時（バリアフリーカードなど）は出さない
  //   （車椅子の表示は右下の設備チップ FacilityCornerIcons に統一）
  // (facility-info-button-smaller)「施設情報」開閉ボタンは右下の設備チップ列
  // （FacilityCornerIcons の action prop）に並べる（ユーザー指摘 2026-12-21:
  // サイズは公式/Wikiチップと同じ・置き場所はチップ列）。compact だけに出す。
  const infoToggle = compact ? (
    <FacilityInfoToggle open={detailsOpen} onToggle={() => setDetailsOpen((open) => !open)} />
  ) : null
  const infoRows = (
    <FacilityInfoRows
      result={result}
      onLinkClick={stopOpen}
      hideWheelchairBadge={Boolean(extraBadges)}
      photo={activePhoto}
    />
  )
  const titleRow = (
    <div className="flex items-start justify-between gap-1">
      <div
        className={`flex min-w-0 items-center gap-1.5 rounded focus:outline-none focus:ring-2 focus:ring-primary-500 ${onSelect ? 'cursor-pointer' : ''}`}
      >
        <img
          src={iconUrl}
          alt=""
          aria-hidden="true"
          className={`h-4 w-4 shrink-0 ${FACILITY_ICON_IMG_CLASS}`}
          loading="lazy"
        />
        <h3 className="min-w-0 break-words text-base font-bold text-slate-800">
          {name}
          {levelLabel && <span className="inline-block text-sm font-medium text-slate-600">（{levelLabel}）</span>}
          {/* (book-name-header) 冊子名はカードタイトルに出さない（ヘッダーに集約・ユーザー指摘 2026-12-21） */}
          {aliases.length > 0 && <span className="block text-xs font-normal text-slate-600">{aliases.join(" / ")}</span>}
        </h3>
        {isLocal && (
          <span className="shrink-0 text-[11px] text-slate-600 bg-slate-100 border border-slate-300 rounded-md px-1.5 py-0.5">
            手動追加
          </span>
        )}
      </div>
      <div className="flex shrink-0 items-start gap-1.5">
        {/* (design-fix-plus-corner) 距離表示はタイトル行に残す。
            ＋/✕ボタンはカード右上角への絶対配置へ移動済み。 */}
        {typeof distanceKm === 'number' && Number.isFinite(distanceKm) && (
          <span className="text-[11px] leading-6 text-slate-500">{distanceKm.toFixed(1)} km</span>
        )}
      </div>
    </div>
  )
  // (card-badge-plus-position) 写真・サムネイルが無いときは、cornerAction を
  // カード右上に絶対配置のクラスタとして重ねる（ある場合はサムネイル帯内で
  // 同じ cornerPosition＝右上に配置される）。上端固定なのでカードの高さに
  // 関係なくカード内に収まり、次のカードに被らない。タップサイズは従来どおり 32px。
  // （design-fix-plus-corner）＋/✕ボタンはカード右上角への絶対配置へ移った
  // ため、ここにはcornerAction だけが残る。
  const centeredActions = !hasThumbnail && !selectionOnly && cornerAction ? (
    <div className="absolute right-1 top-1 z-20 flex flex-col items-center gap-1">
      {cornerAction}
    </div>
  ) : null
  // (facility-info-unify) compact: 表面は連絡先行のみ＋開閉ボタン
  // （開閉ボタンは compact なら infoToggle として右下チップ列へ渡す）。
  // 非 compact: 開閉なしで全行（電話・Webサイト行は未登録なら「-」）。
  const content = compact ? (
    <>
      {titleRow}
      {extraBadges}
      {memoConfirmBand}
      <FacilityContactRows result={result} onLinkClick={stopOpen} />
      {detailsOpen && infoRows}
    </>
  ) : (
    <>
      {titleRow}
      {extraBadges}
      {memoConfirmBand}
      <FacilityInfoRows
        result={result}
        onLinkClick={stopOpen}
        phoneWebsite="always"
        hideWheelchairBadge={Boolean(extraBadges)}
        photo={activePhoto}
      />
    </>
  )

  // 地図はカードの高さや施設情報の開閉にかかわらず、右上に固定サイズで表示する。
  if (showMapThumb) {
    const frameClass = bare ? '' : `scrap-card facility-card overflow-visible transition-transform ${
      selected ? 'facility-card--selected' : ''
    }`
    return (
      <div
        ref={rootRef}
        id={cardId || undefined}
        onClick={onSelect ? selectFromCard : undefined}
        className={`relative w-full flex items-stretch ${frameClass}${onSelect ? ' cursor-pointer' : ''}`}
      >
        {onSelect && !selectionOnly && (
          <MapSelectOverlay ariaLabel={`${name}を地図で選択`} onSelect={activateFacility} />
        )}
        <div inert={selectionOnly ? '' : undefined} className="flex-1 min-w-0 p-3 space-y-1">
          {content}
          {footer}
        </div>
        {centeredActions}
        {/* (design-fix-plus-corner) ＋/✕ボタン: カード右上角に絶対配置
            （サムネイルの上。z-30 で選択オーバーレイより手前） */}
        {memoToggle}
        {selectionOnly && !hasThumbnail && <div className="flex shrink-0 items-center p-1">{cornerAction}</div>}
        {hasThumbnail && (
          <div className={`relative w-[118px] shrink-0 self-stretch${bare ? ' memo-thumbnail' : ''}`}>
            {/* 画像を帯の高さいっぱいに広げる。percent 高さ（h-full）に依存させない:
                img は置換要素なので height:100% が解決できない環境（Mobile Safari の
                flex 伸縮後の高さ決定など）では本来の縦横比の高さに落ち込み、横長の写真で
                帯内に上下余白が出る（正方形の地図サムネイルだけ余白が見えない）。親を
                flex にし img を self-stretch にすると Flexbox の使われる高さがそのまま
                反映され、どのブラウザでも枠いっぱいになる（object-cover でトリミング）。 */}
            <div className={`absolute inset-0 flex w-full ${onSelect ? 'cursor-pointer' : ''}`}>
              <img key={thumbnail} src={thumbnail} alt={activePhoto ? name + 'の写真' : ''}
                referrerPolicy="no-referrer"
                onError={activePhoto?.nextPhoto}
                className="w-full min-w-0 self-stretch object-cover" />
            </div>
            {cornerAction && <div className={cornerPosition}>{cornerAction}</div>}
          </div>
        )}
        {/* (card-compact / design-fix-power-chip) 右下の設備アイコン: compact は
            電源 ⚡・Wi-Fi マーク（design-fix-wifi-icon: SVG・design-fix-chip-labels:
            有りが「有」／無りが「無」）・車椅子 ♿ を同じデザインのチップで並べる。
            施設情報の開閉に関係なく常時表示される。
            施設情報内の電源の重複表示は削除済み。
            (design-fix-wiki-chip-row) wiki prop で「Wiki」文字チップを
            車椅子チップの隣（列末尾）に横並びで追加する。
            (official-site-chip) site prop で🌐＋「公式」リンクチップを列末尾に追加する。
            (facility-info-button-smaller) action prop で「施設情報」開閉ボタンを
            同じサイズ・余白のチップとして列末尾に並べる */}
        <FacilityCornerIcons tags={tags} compact wiki site action={infoToggle} />
      </div>
    )
  }

  return (
    <div
      id={cardId || undefined}
      className={`relative ${bare
        ? "w-full text-left p-3 space-y-1"
        : `w-full text-left bg-white border rounded-xl p-3 shadow-sm space-y-1 ${
            selected
              ? 'border-primary-400 ring-2 ring-primary-500'
              : 'border-slate-200'}`}`}
    >
      {content}
      {centeredActions}
      {/* (design-fix-plus-corner) ＋/✕ボタン: カード右上角に絶対配置 */}
      {memoToggle}
      {/* (card-compact / design-fix-power-chip) 右下の設備アイコン: compact は
          電源 ⚡・Wi-Fi マーク（design-fix-wifi-icon: SVG・design-fix-chip-labels:
          有りが「有」／無りが「無」）・車椅子 ♿ を並べる。
          施設情報の開閉関係なく常時表示。
          (design-fix-wiki-chip-row) wiki prop で「Wiki」文字チップを
          車椅子チップの隣（列末尾）に横並びで追加する。
          (official-site-chip) site prop で🌐＋「公式」リンクチップを列末尾に追加する。
          (facility-info-button-smaller) action prop で「施設情報」開閉ボタンを
          同じサイズ・余白のチップとして列末尾に並べる */}
      <FacilityCornerIcons tags={tags} compact wiki site action={infoToggle} />
    </div>
  )
}
