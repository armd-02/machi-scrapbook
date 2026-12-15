import React, { useEffect, useState } from 'react'
import {
  facilityAliases,
  facilityName,
  facilityTypeLabel,
  formatAddress,
  safeWebsite,
  buildSnsLink
} from '../../utils/facilityLabels'
import { parseAccessibility, parseBarrierFreeMeasurements, wheelchairState, WHEELCHAIR_STATE_DETAIL_LABELS, WHEELCHAIR_STATE_CLASSES } from '../../utils/accessibility'
import { kerbDetailLabel } from '../../utils/barrierFree'
import { getFacilityIcon, facilityIconUrl, FALLBACK_ICON } from '../../utils/facilityIcon'
import { buildOsmElementUrl } from '../../utils/editLinks'
import {
  parseWikipediaTag,
  parseWikidataTag,
  wikipediaArticleUrl,
  wikidataUrl,
  fetchWikipediaSummary
} from '../../utils/wikipedia'
import { keyInfoFor } from '../../utils/categoryProfiles'
import { formatOpeningHoursJa } from '../../utils/openingHours'
import { memochoKeyOf, isLocalFacility } from '../../utils/memocho'
import { useMemocho, isLastSaveOk } from '../../hooks/useMemocho'
import { useScrapbooks } from '../../hooks/useScrapbooks'
import { useRegistrationBook } from '../../hooks/useRegistrationBook'
import { DEFAULT_BOOK_ID, normalizeBookId } from '../../utils/scrapbooks'
import MiniLocationMap from './MiniLocationMap'
import LocalFacilityAddPanel from './LocalFacilityAddPanel'

/**
 * (#59 / #61 / #62) 施設詳細ボトムシート
 *
 * 表示項目は一覧の施設カード（MobileFacilityCard）とそろえた構成:
 *   - 施設名 ＋ カテゴリチップ（facilityTypeLabel・カードと同じ見た目）
 *   - 基本行（カードと同じラベル付き行の形式）:
 *     住所（登録時のみ）／電話（常時・未登録なら「-」）／
 *     営業時間（登録時のみ）／Webサイト（常時・未登録なら「-」）
 *   - カテゴリ別の追加項目（keyInfoFor の items のうち、基本4項目
 *     address/phone/opening_hours/website と wheelchair を除外したものを
 *     カードと同じ並びで表示）
 *   - メール・FAX（登録時のみ）
 *   - SNSリンク（Instagram/Facebook/X/YouTube: タグがある場合のみ）
 * (#61) バリアフリー情報: 車椅子・トイレ・駐車・エレベーター等を日本語解釈して表示
 * 補助情報: OSM ID・座標・OSMで見る
 * (#62) 位置マップ: 座標がある場合、ヘッダーと情報エリアの間（スクロール領域の外）に
 *        位置マップ（MiniLocationMap）＋マーカーを表示する。地図エリアは flex-1
 *        （最小高さ 220px）でシートの高さに応じて伸縮する。座標が無い施設は
 *        地図エリア自体を出さず、その分情報エリアが広がる。
 * 主ナビゲーションのタブではなく、施設カード／地図マーカーから開くオーバーレイ。
 *
 * 変更点: 「タグ一覧（折りたたみ）」セクションは廃止。基本行はカードと同一の
 * ラベル付き形式に統一し、電話・Webサイトは未登録でも「-」を常時表示する。
 * 「OSMに登録されていません」注記は削除（電話・Webサイトは「-」で常時表示）。
 *
 * 固定高さシート（h-[85dvh]）:
 *   - 2段階（half/full）シートと取っ手のドラッグ/タップ切替は廃止（実機フィードバック:
 *     取っ手ドラッグが遅く体感が重い）。開いた時点で 85dvh の固定高さとし、
 *     全項目を最初から表示する。
 *   - シートは flex column: ヘッダー（auto）→ 地図エリア（座標がある場合のみ・flex-1
 *     最小高さ220px・インタラクティブ）→ 情報エリア（flex-1・overflow-y-auto）→
 *     フッター（auto・常に最下部に固定）。
 *   - 地図はスクロール領域の外に置くため、情報エリアのスクロールと地図操作が
 *     競合しない。地図エリアは flex-1 でシート高さに応じて伸縮する（最小220px）。
 *   - 座標が無い施設では地図エリア自体をレンダリングしない（情報エリアがその分広がる）。
 *   - 取っ手のバーは撤去（ドラッグ自体が無いため不要）。
 *
 * 「本体地図で見る」導線（onShowOnMap）は廃止: 詳細内地図がインタラクティブになり
 * パン/ピンチズームで操作できるようになったため不要になった。onShowOnMap prop・
 * タップ用ラッパー（role=button）・「本体地図で見る」ラベルは削除済み。
 */

// 基本4項目（住所・電話・営業時間・Webサイト）。
// カテゴリプロファイル（keyInfoFor）の項目のうちこれらと重なるものは
// 基本行で表示するため、追加行から除外して二重表示を防ぐ（カードと同条件）。
const BASE_KEYS = new Set(['address', 'phone', 'opening_hours', 'website'])

// SNSリンク定義（タグキー → 表示ラベル・URL組み立て用のドメイン）
const SNS_SOURCES = [
  { label: 'Instagram', key: 'contact:instagram', domain: 'instagram.com' },
  { label: 'Facebook', key: 'contact:facebook', domain: 'facebook.com' },
  { label: 'X', key: 'contact:twitter', domain: 'x.com' },
  { label: 'YouTube', key: 'contact:youtube', domain: 'youtube.com' }
]

/** タグからSNSリンク一覧を生成（登録がある場合のみ） */
function snsLinksFromTags(tags) {
  const links = []
  for (const source of SNS_SOURCES) {
    const value = tags[source.key]
    if (typeof value !== 'string' || !value) continue
    const link = buildSnsLink(source, value)
    if (link) links.push(link)
  }
  return links
}

export default function MobileFacilityDetail({ detail, onClose }) {
  const { result } = detail
  const tags = result.tags || {}
  const name = facilityName(result)
  const aliases = facilityAliases(result)
  const typeLabel = facilityTypeLabel(result)
  const address = formatAddress(tags)
  const phone = tags.phone || tags['contact:phone']
  const website = safeWebsite(tags)
  const email = tags['contact:email'] || tags.email || ''
  const fax = tags['contact:fax'] || tags.fax || ''
  const openingHours = formatOpeningHoursJa(tags.opening_hours) || ''
  const accessItems = parseAccessibility(tags)
  const hasCoords = result.lat != null && result.lon != null

  // (#77 P1-3) ローカル施設（手動追加）: OSM ID・OSM地物ページリンクを出さない。代わりに
  // 座標からの OSM 位置表示リンクと「OSM に未登録」という状態の注記を出す
  const isLocal = isLocalFacility(result)

  // (#70) バリアフリー要素（bf を持つ）のアイコン: 対応表にあり（fallback 以外）のときは表示。
  const bfIconUrl = result.bf != null
    ? (getFacilityIcon(tags) === FALLBACK_ICON ? null : facilityIconUrl(getFacilityIcon(tags)))
    : null

  // (#70 Y4) バリアフリー要素: 縁石の高さ（登録ありのみ表示）。カードと同一の判定。
  const kerbValue = result.bf?.kerb ?? tags.kerb ?? null
  const isKerb = tags.barrier === 'kerb' || kerbValue != null
  const kerbDetail = isKerb ? kerbDetailLabel(kerbValue, tags['kerb:height']) : null

  // (#70 Y4) バリアフリー要素: 車椅子対応の状態。車椅子タグが登録されている場合のみ表示。
  const hasWheelchairTag = tags.wheelchair != null && tags.wheelchair !== ''

  // (#70) バリアフリー要素の数値情報（幅・勾配・平滑度・路面・縁石の高さ）。登録ありのみ表示。
  const bfMeasurements = result.bf != null ? [
    ...parseBarrierFreeMeasurements(tags),
    ...(kerbDetail != null ? [{ key: 'kerb-height', label: '縁石の高さ', value: kerbDetail }] : []),
  ] : []

  // (A3) カテゴリ別の追加項目（基本4項目・wheelchair は除外。カードと同じ条件）
  const extraItems = keyInfoFor(result).items.filter(
    (it) => !BASE_KEYS.has(it.key) && it.key !== 'wheelchair'
  )

  // SNSリンク（タグが登録されている場合のみ）
  const snsLinks = snsLinksFromTags(tags)

  // (#81) Wikipedia / Wikidata: タグが登録されている場合のみ表示
  const wikiRef = parseWikipediaTag(tags.wikipedia)
  const wikiLang = wikiRef ? wikiRef.lang : null
  const wikiTitle = wikiRef ? wikiRef.title : null
  const wikidataQid = parseWikidataTag(tags.wikidata)

  // (#81) Wikipedia 概要（詳細シートを開いたときだけ取得。同一記事はキャッシュ）
  const [wikiResponse, setWikiResponse] = useState(null)
  const wikiSummary = wikiResponse?.lang === wikiLang && wikiResponse?.title === wikiTitle
    ? wikiResponse.data
    : null
  useEffect(() => {
    setWikiResponse(null)
    if (!wikiLang || !wikiTitle) return
    let cancelled = false
    fetchWikipediaSummary(wikiLang, wikiTitle)
      .then((data) => { if (!cancelled) setWikiResponse({ lang: wikiLang, title: wikiTitle, data }) })
      .catch(() => { if (!cancelled) setWikiResponse(null) })
    return () => { cancelled = true }
  }, [wikiLang, wikiTitle])

  // スクラップブック（第2ピース）: この施設が登録済みかどうか（フッターボタンで切替）
  const { has, toggle, items } = useMemocho()
  const { books } = useScrapbooks()
  const { registrationBookId } = useRegistrationBook()
  const osmId = memochoKeyOf(result)

  // (#76 V3) 保存判定・追加・削除は登録先冊子単位。登録先が冊子一覧に無い場合は既定冊子へ。
  const targetBookId = books.some((b) => b.id === registrationBookId)
    ? registrationBookId
    : DEFAULT_BOOK_ID
  const targetBookName = books.find((b) => b.id === targetBookId)?.name
  const registered = has(osmId, targetBookId)

  // (#73 U1) 保存済み時の所属冊子名。登録先冊子内のアクティブ（ごみ箱でない）アイテムの
  // bookId から冊子名を引き、見つからなければ undefined（その場合は「保存済み」のみ表示）。
  const bookName = (() => {
    const item = items.find(
      (it) => memochoKeyOf(it) === osmId && !it.deletedAt && normalizeBookId(it.bookId) === normalizeBookId(targetBookId),
    )
    if (!item) return undefined
    const book = books.find((b) => b.id === item.bookId)
    return book ? book.name : undefined
  })()

  // (#76 V3) 登録先冊子以外の冊子にアクティブ登録がある場合の冊子名（『登録済みの冊子』行に使う）
  const otherRegisteredBookNames = items
    .filter(
      (it) =>
        memochoKeyOf(it) === osmId &&
        !it.deletedAt &&
        normalizeBookId(it.bookId) !== normalizeBookId(targetBookId),
    )
    .map((it) => books.find((b) => b.id === it.bookId)?.name)
    .filter((n) => n != null)

  // (#73 U2) 保存済みボタンの誤削除防止: 確認表示しているか
  const [confirmDelete, setConfirmDelete] = useState(false)
  // (#73 U2) 保存フィードバック（約3秒で自動消滅）
  const [memoFeedback, setMemoFeedback] = useState(null)
  // (#77 第1段階-4) ローカル施設の編集フォームが開いているか
  const [editOpen, setEditOpen] = useState(false)
  useEffect(() => {
    if (!memoFeedback) return
    const t = setTimeout(() => setMemoFeedback(null), 3000)
    return () => clearTimeout(t)
  }, [memoFeedback])

  // (#73 U2) 保存済みボタンのタップ: 誤削除防止のため即削除せず確認表示に切り替える。
  // 未保存のときは追加し、保存成功時はフィードバック、失敗時は案内を表示する。
  const onToggleMemo = () => {
    if (registered) {
      setConfirmDelete(true)
      return
    }
    const action = toggle(result, targetBookId)
    if (action === 'added') {
      if (isLastSaveOk()) {
        setMemoFeedback({ kind: 'success', message: targetBookName ? `『${targetBookName}』に保存しました` : '保存しました' })
      } else {
        setMemoFeedback({ kind: 'failure', message: '保存できませんでした。容量不足の可能性があります' })
      }
    }
  }

  // (#73 U2) 確認表示の操作: 「削除する」で初めて toggle（ごみ箱へ移動）、
  // 「キャンセル」で確認表示を閉じる。
  // (#76 V3) 削除も登録先冊子単位（他冊子の登録には影響しない）。
  const confirmRemoveMemo = () => {
    toggle(result, targetBookId)
    setConfirmDelete(false)
  }
  const cancelDeleteMemo = () => setConfirmDelete(false)

  return (
    <div className="absolute inset-0 z-50" role="presentation">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} aria-hidden="true" />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`施設詳細: ${name}`}
        className="absolute inset-x-0 bottom-0 bg-white rounded-t-2xl shadow-2xl h-[85dvh] flex flex-col"
      >
        <div className="px-4 pt-2 pb-3 border-b border-slate-100">
          <button
            type="button"
            onClick={onClose}
            aria-label="閉じる"
            className="absolute top-2 right-2 w-10 h-10 flex items-center justify-center text-slate-500 hover:text-slate-700 hover:bg-slate-100 rounded-full text-lg leading-none"
          >
            ✕
          </button>
          {/* 施設名 ＋ カテゴリチップ（カードと同じ見た目） */}
          <div className="flex items-center gap-2 pr-10">
            {bfIconUrl && (
              <img
                src={bfIconUrl}
                alt=""
                aria-hidden="true"
                className="h-8 w-8 shrink-0"
                loading="lazy"
              />
            )}
            <h2 className="text-base font-semibold text-slate-800 break-words min-w-0 flex-1">{name}</h2>
            <span className="shrink-0 text-[11px] text-primary-700 bg-primary-50 rounded-md px-2 py-0.5">
              {typeLabel}
            </span>
          </div>
          {aliases.length > 0 && <p className="mt-1 break-words text-xs text-slate-600">{aliases.join(" / ")}</p>}
          {!isLocal && (
            <p className="text-[11px] text-slate-400 font-mono mt-0.5">{result.type}/{result.id}</p>
          )}
        </div>

        {/* (#62) 位置マップ: 座標がある場合、ヘッダーと情報エリアの間（スクロール領域の外）
            に地図エリアを置く。flex-1（最小220px）でシート高さに応じて伸縮し、
            MiniLocationMap 側は height: 100% でエリア全体を満たす（MapLibre の
            ResizeObserver がコンテナの伸縮を自動追従）。地図自体はインタラクティブ
            （パン/ピンチズーム可・回転・pitchは無効）。 */}
        {hasCoords && (
          <div className="relative flex-1 min-h-[220px] px-4 pt-3">
            <MiniLocationMap lng={result.lon} lat={result.lat} height="100%" />
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3 min-h-0">
          {/* 基本項目行（カードと同じラベル付き行の形式） */}
          {address && (
            <p className="text-xs text-slate-600 break-words">
              <span className="text-slate-400">住所</span>
              <span className="ml-1">📍 {address}</span>
            </p>
          )}
          {phone ? (
            <a
              href={`tel:${phone}`}
              className="inline-flex items-center gap-1 text-xs text-primary-600"
            >
              <span className="text-slate-400">電話</span>
              <span>📞 {phone}</span>
            </a>
          ) : (
            <p className="text-xs text-slate-600">
              <span className="text-slate-400">電話</span>
              <span className="ml-1">-</span>
            </p>
          )}
          {openingHours && (
            <p className="text-xs text-slate-600 break-words">
              <span className="text-slate-400">営業時間</span>
              <span className="ml-1">🕐 {openingHours}</span>
            </p>
          )}
          {website ? (
            <a
              href={website}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-xs text-primary-600 break-all"
            >
              <span className="text-slate-400">Webサイト</span>
              <span>🌐 公式サイト</span>
            </a>
          ) : (
            <p className="text-xs text-slate-600">
              <span className="text-slate-400">Webサイト</span>
              <span className="ml-1">-</span>
            </p>
          )}

          {/* (#81) Wikipedia 概要・リンク（wikipedia タグがある場合のみ）。
              概要が取れた場合はセクション（画像・概要文・リンク・出典注記）、
              取れなかった場合（記事なし・取得失敗）はリンクのみ。 */}
          {wikiRef && (
            wikiSummary ? (
              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <p className="px-3 py-1.5 bg-slate-50 border-b border-slate-100 text-xs font-medium text-slate-600">
                  Wikipedia
                </p>
                <div className="px-3 py-2 flex gap-2">
                  {wikiSummary.thumbnail && (
                    <img
                      src={wikiSummary.thumbnail}
                      alt=""
                      aria-hidden="true"
                      className="w-16 h-16 object-cover rounded-md shrink-0"
                      loading="lazy"
                    />
                  )}
                  {wikiSummary.extract && (
                    <p className="text-xs text-slate-700 line-clamp-4 break-words">{wikiSummary.extract}</p>
                  )}
                </div>
                <div className="px-3 pb-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                  <a
                    href={wikiSummary.pageUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-xs text-primary-600"
                  >
                    Wikipediaで読む
                  </a>
                  <span className="text-[10px] text-slate-400">出典: Wikipedia（CC BY-SA）</span>
                </div>
              </div>
            ) : (
              <a
                href={wikipediaArticleUrl(wikiRef)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs text-primary-600"
              >
                📖 Wikipediaで読む
              </a>
            )
          )}

          {/* (A3) カテゴリ別の追加項目（基本4項目・wheelchair と重ならないもの） */}
          {extraItems.length > 0 && (
            <ul className="space-y-1">
              {extraItems.map((it) => (
                <li key={it.key} className="text-xs text-slate-600 break-words">
                  {it.text}
                </li>
              ))}
            </ul>
          )}

          {/* メール・FAX（登録がある場合のみ） */}
          {email && (
            <a href={`mailto:${email}`} className="inline-flex items-center gap-1.5 text-sm text-primary-600 break-all">
              ✉️ {email}
            </a>
          )}
          {fax && <p className="text-xs text-slate-600">📠 FAX: {fax}</p>}

          {/* SNSリンク（タグがある場合のみ） */}
          {snsLinks.length > 0 && (
            <ul className="space-y-1">
              {snsLinks.map((s) => (
                <li key={s.label}>
                  <a
                    href={s.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs text-primary-600 break-all"
                  >
                    <span className="text-slate-400">{s.label}</span>
                    <span>{s.display}</span>
                  </a>
                </li>
              ))}
            </ul>
          )}

          {/* バリアフリー情報 */}
          {accessItems.length > 0 && (
            <div className="border border-slate-200 rounded-lg overflow-hidden">
              <p className="px-3 py-1.5 bg-slate-50 border-b border-slate-100 text-xs font-medium text-slate-600">
                ♿ バリアフリー情報
              </p>
              <ul className="px-3 py-2 space-y-1.5">
                {accessItems.map((it) => (
                  <li key={it.key} className="text-xs">
                    <span className="inline-flex items-center gap-1.5">
                      <span aria-hidden="true">{it.icon}</span>
                      <span className="text-slate-700">{it.label}</span>
                      <span
                        className={`border rounded-full px-2 py-0.5 ${
                          it.key === 'wheelchair' && result.bf != null && hasWheelchairTag
                            ? WHEELCHAIR_STATE_CLASSES[wheelchairState(tags)]
                            : it.cls
                        }`}
                      >
                        {it.key === 'wheelchair' && result.bf != null && hasWheelchairTag
                          ? WHEELCHAIR_STATE_DETAIL_LABELS[wheelchairState(tags)]
                          : it.status}
                      </span>
                    </span>
                    {it.note && (
                      <span className="block text-[11px] text-slate-500 mt-0.5 break-words">{it.note}</span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* (#70) バリアフリー要素の数値情報（幅・勾配・平滑度・路面）。登録済み項目のみ表示 */}
          {bfMeasurements.length > 0 && (
            <div className="border border-slate-200 rounded-lg overflow-hidden">
              <p className="px-3 py-1.5 bg-slate-50 border-b border-slate-100 text-xs font-medium text-slate-600">
                数値情報
              </p>
              <ul className="px-3 py-2 space-y-1.5">
                {bfMeasurements.map((m) => (
                  <li key={m.key} className="text-xs">
                    <span className="text-slate-400">{m.label}</span>
                    <span className="ml-1 text-slate-700">{m.value}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* 座標・OSMリンク */}
          {hasCoords && (
            <p className="text-xs text-slate-500 font-mono">🗺 {result.lat}, {result.lon}</p>
          )}

          {/* (#76 V3) 登録先冊子以外に同じ施設が登録されている場合の案内 */}
          {otherRegisteredBookNames.length > 0 && (
            <p className="text-xs text-slate-500">
              {`登録済みの冊子：${otherRegisteredBookNames.join('、')}`}
            </p>
          )}

          {/* (#77 第1段階-4) ローカル施設: 編集フォームの入口（OSM 地物には出さない） */}
          {isLocal && (
            <button
              type="button"
              onClick={() => setEditOpen(true)}
              className="inline-flex items-center gap-1 text-xs text-primary-600 hover:text-primary-700"
              title="名称・種別・位置を訂正する"
            >
              ✏️ 施設情報を編集
            </button>
          )}

          {/* (#77 P1-3) ローカル施設: OSM で見るリンクの代わりに位置表示リンク＋OSM未登録の注記 */}
          {isLocal ? (
            <>
              <p className="text-xs text-slate-500">
                手動追加の施設です。OpenStreetMap にはまだ登録されていません。
              </p>
              {hasCoords && (
                <a
                  href={`https://www.openstreetmap.org/#map=17/${result.lat}/${result.lon}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs text-primary-600"
                >
                  🔗 OSM地図で位置を見る
                </a>
              )}
            </>
          ) : (
            <a
              href={buildOsmElementUrl(result)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-xs text-primary-600"
            >
              🔗 OSMで見る（{result.type}/{result.id}）
            </a>
          )}

          {/* (#81) Wikidata 項目へのリンク（wikidata タグがある場合のみ）。
              ローカル施設でもタグがあれば出す（OSM ID リンクとは独立） */}
          {wikidataQid && (
            <a
              href={wikidataUrl(wikidataQid)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-xs text-primary-600"
            >
              📄 Wikidataで見る
            </a>
          )}
        </div>

        {/* (#73 U2) 保存フィードバック（フッター付近・約3秒で消滅） */}
        {memoFeedback && (
          <div className={`px-4 py-2 border-t border-slate-100 ${memoFeedback.kind === 'success' ? 'bg-green-50' : 'bg-red-50'}`}>
            <span className={`text-sm ${memoFeedback.kind === 'success' ? 'text-green-800' : 'text-red-800'}`}>
              {memoFeedback.message}
            </span>
          </div>
        )}
        <div className="px-4 py-3 border-t border-slate-100 flex gap-2 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
          {hasCoords && (
            <a
              href={`https://www.google.com/maps/dir/?api=1&destination=${result.lat},${result.lon}`}
              target="_blank"
              rel="noreferrer"
              className="flex-1 min-h-[44px] px-4 flex items-center justify-center bg-teal-50 hover:bg-teal-100 border border-teal-200 text-teal-800 text-sm font-medium rounded-lg"
              title="Googleマップで経路検索"
            >
              🧭 経路検索
            </a>
          )}
          {/* スクラップブック（第2ピース）: 追加/削除トグル（既存ボタンの見た目に合わせる）
              (#73 U1) 保存済みは「スクラップブックから削除」ではなく「保存済み（所属冊子名）」を
              表示。(#73 U2) 保存済みボタンのタップで確認表示に切り替え（削除は
              「削除する」で実行）。 */}
          {/* (#77 第1段階-4) ローカル施設の編集フォーム。OSM 地物には出さない */}
          {isLocal && editOpen && (
            <LocalFacilityAddPanel
              facility={result}
              onClose={() => setEditOpen(false)}
              onSaved={() => setMemoFeedback({ kind: 'success', message: '変更を保存しました' })}
            />
          )}

          {confirmDelete ? (
            <div className="flex-1 min-h-[44px] px-3 flex items-center gap-2 bg-rose-50 border border-rose-200 rounded-lg">
              <span className="text-sm text-rose-800">スクラップブックから削除しますか？</span>
              <div className="ml-auto flex gap-1.5">
                <button
                  type="button"
                  onClick={confirmRemoveMemo}
                  className="text-sm font-medium text-rose-700 hover:text-rose-900 hover:bg-rose-100 rounded px-2.5 py-1"
                >
                  削除する
                </button>
                <button
                  type="button"
                  onClick={cancelDeleteMemo}
                  className="text-sm font-medium text-slate-600 hover:text-slate-800 hover:bg-slate-100 rounded px-2.5 py-1"
                >
                  キャンセル
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={onToggleMemo}
              className="flex-1 min-h-[44px] px-4 flex items-center justify-center bg-violet-50 hover:bg-violet-100 border border-violet-200 text-violet-800 text-sm font-medium rounded-lg"
              title="この施設をスクラップブックに登録/解除する"
            >
              {registered ? (bookName ? `保存済み（${bookName}）` : '保存済み') : '📝 スクラップブックに追加'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
