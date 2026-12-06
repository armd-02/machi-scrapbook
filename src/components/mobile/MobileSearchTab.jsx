import React from 'react'
import { useLocationSearch } from '../../hooks/useLocationSearch'
import { QuickSearchTemplates, QuickTopIntro } from './MobileQuickTop'
import LocationSearchBlock from './LocationSearchBlock'

/**
 * (#59) モバイル「検索」タブ
 *
 * 入力順（優先度順）: 1) エリア 2) 施設カテゴリ 3) 施設名・キーワード 4) 検索実行
 * - (#60) 地図モードでは画面上部に地図を表示。地図を移動・拡大することで
 *   検索範囲を同一画面で指定できる（独立した「地図」タブは廃止）
 * - (#63) 初期表示は「一般向けトップ」（QuickTopIntro + 目的タイル）。
 *   従来の「くわしく探す」検索フォーム（view='form'）は廃止済み。地図は単一インスタンス
 *   （ツリー内で安定した位置に描画するため再マウントせず、位置・範囲を引き継ぐ）。
 *   (#63) 「地図で検索」タブが選択されている間だけ地図を描画する
 *   （mapBlock は hidden、マウントは維持）。タイル検索は「地図の表示範囲」ではなく「設定済みの
 *   検索エリア」（state.bbox）で行う。検索エリアは次の2つの方法で設定される:
 *     ① 場所入力欄の「地名検索」ボタン（または Enter）での geocode（地名・駅名の
 *        結果の範囲を検索エリアに設定。駅など小さな範囲は約1.5km正方形に拡大）
 *     ② 「都道府県から探す」セクションで自治体を選択（そのbboxをエリアに設定）
 *   操作の流れ:
 *     ① 地名・駅名を入力して「地名検索」を押す（または Enter。geocode で検索
 *        エリアを確定。成功で入力欄が緑になり、候補の表示名（displayName）が
 *        入力欄に入る）。または「都道府県から探す」で自治体を選ぶ。
 *     ② 目的タイルを1つ選択（タップは選択だけ。選択中はハイライト表示。
 *        別のタイルを押すと選択が移る）
 *     ③ タイル下の「指定した場所と種別で検索」ボタンで検索実行。
 *        ジオコードは行わず、設定済みのエリア＋タイル（種別）で施設検索する。
 *        エリアが未設定なら検索せず「先に場所を指定してください」趣旨の案内、
 *        タイル（種別）が未選択なら検索せず「種別を選んでください」趣旨の
 *        案内を表示する。
 *   入力中のサジェストは Nominatim に問い合わせない（公開 Nominatim の利用
 *   ポリシーでオートコンプリートが禁止されているため）: 自治体候補（ローカル
 *   データ）＋周辺 Overpass キャッシュ（駅・地区・大きな公園。入力欄フォーカス
 *   時に1回取得してキャッシュ）の名前部分一致で端末内照合する。
 *   場所と種別がそろえばその範囲・種別で施設検索を実行し、成功で一覧タブへ
 *   自動切替される（MobileShell 側の既存挙動）。
 *   結果画面の動作は変更しない。
 *   自治体モードの検索はトップ画面の「都道府県から探す」セクションで実行される。
 * - (top) 「場所の指定」セクションはタブメニュー（「地名・施設から探す」／「都道府県から探す」／「地図で検索」）。
 *   既定は「地名・施設から探す」タブが選択済み。
 *   「都道府県から探す」タブでは MunicipalitySearch（variant="mobile"：都道府県→市区町村→任意でカテゴリ等）
 *   が表示され、「検索する」で自治体モードの検索を実行する（#47 パターンを自治体モードに
 *   応用: 更新後の状態スナップショット → buildSearchCriteria → search()）。検索成功時の
 *   一覧タブ自動切替は既存の挙動のまま。
 * - (#xx) 「地名・施設から探す」タブには場所入力欄（QuickTopPlaceInput）を置く
 *   （トップの QuickTopIntro「どこで探すか？」と同様の挙動を共有する）。
 *   地名・駅名の入力でサジェスト（自治体ローカル計算＋Overpass 周辺キャッシュ）が
 *   出る。候補タップまたは「地名検索」ボタン（または Enter）で geocode →
 *   確定場所を検索エリア（state.bbox）に設定し、入力欄が
 *   緑になり候補の表示名（displayName）が入る。確定時（bboxSource:
 *   geocode/municipality）は MapView が fitBounds で確定場所にfitし、地図上に検索範囲の
 *   青（#2563eb）矩形を描画する（BBOXオーバーレイ）。検索は確定した範囲で実行される
 *   （地図を移動しても確定場所の範囲が優先）。入力をクリアすると矩形が消え、
 *   検索範囲は地図の現在表示範囲に戻る。
 * - 「検索する」ボタンはスロールームの外（ヘッダー横並び方式のP0再発防止）
 * - 地図の移動でOverpass検索は実行されない（明示的な押下のみ）
 * - 検索中は「中止」でキャンセル可能
 *
 * (#59) 場所指定ブロック（タブメニュー・地図・種別タイル・検索ボタン）は
 * useLocationSearch フック + LocationSearchBlock 共通コンポーネントで実現。
 * その他タブ（MobileOtherTab）でも同じブロックを使う（このタブ側の地図は
 * registerAsShared=false で共有インスタンスを壊さない）。
 * 検索サンプル（QuickSearchTemplates）は検索タブ側だけに配置する。
 */
export default function MobileSearchTab({ onViewResults, onMarkerClick = null }) {
  const loc = useLocationSearch('search')
  const { selectedTemplate, handleSampleSearch, state, geocoding, locating } = loc

  return (
    <div className="h-full flex flex-col" data-testid="mobile-search-tab">
      <div className="flex-1 overflow-y-auto min-h-0 px-3 py-3 space-y-3">
        {/* (#63) 一般向けトップ（従来フォームは廃止。常にこの表示を描画） */}
        <QuickTopIntro />

        {/* (#161) 場所指定セクション + トップ地図 + 種別タイル + 検索ボタン（共通ブロック）。
            地図は検索タブ側なので registerAsShared=true で共有インスタンスに登録する (#63) */}
        <LocationSearchBlock
          loc={loc}
          onMarkerClick={onMarkerClick}
          registerAsShared={true}
          idPrefix="search"
        />

        {/* (#xx) 検索サンプルは検索タブ側だけに残す（その他タブには表示しない） */}
        <QuickSearchTemplates
          selected={selectedTemplate}
          onSearch={handleSampleSearch}
          disabled={state.status === 'loading' || geocoding || locating}
        />
      </div>
    </div>
  )
}
