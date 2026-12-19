import React, { useState } from 'react'
import MemoIcon from './mobile/MemoIcon'
import { useApp } from '../context/AppContext'

/**
 * データ品質・出典・利用上の注意
 */
function AboutPanel() {
  const [section, setSection] = useState('overview')
  const { state } = useApp()

  const sections = [
    { id: 'overview', label: '概要' },
    { id: 'quality', label: 'データ品質' },
    { id: 'attribution', label: '出典・ライセンス' }
  ]

  return (
    <div className="h-full flex flex-col">
      {/* セクションタブ */}
      <div className="flex items-center gap-1 px-3 py-1.5 bg-slate-50 border-b border-slate-200 shrink-0 overflow-x-auto">
        {sections.map(s => (
          <button
            key={s.id}
            onClick={() => setSection(s.id)}
            className={`px-2.5 py-1 text-[11px] rounded transition-colors whitespace-nowrap ${
              section === s.id ? 'bg-primary-100 text-primary-700 font-medium' : 'text-slate-500 hover:text-slate-700'
            }`}
          >
            {s.label}
          </button>
        ))}
      </div>

      {/* 静的ページへのリンク（使い方マニュアル・プライバシーポリシー）。
          概要の末尾の小さなリンクでは見つけにくいため、常時表示のボタンにする */}
      <div className="flex gap-2 px-3 py-2 shrink-0">
        <a
          href="/manual/"
          className="flex-1 flex items-center justify-center min-h-[44px] px-3 text-sm font-semibold rounded-lg border border-primary-200 bg-white text-primary-700 hover:bg-primary-50"
        >
          {/* (design-p3) 絵文字📖をやめた。隣接する「プライバシーポリシー」が
              アイコン無しのため、ボタン組はアイコン無しで揃える */}
          使い方マニュアル
        </a>
        <a
          href="/privacy/"
          className="flex-1 flex items-center justify-center min-h-[44px] px-3 text-sm font-medium rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
        >
          プライバシーポリシー
        </a>
      </div>

      {/* コンテンツ */}
      <div className="flex-1 overflow-y-auto p-4 text-xs text-slate-700 space-y-3">
        {section === 'overview' && (
          <>
            <h3 className="text-sm font-medium text-slate-800">まちのスクラップブックとは</h3>
            <p>
              地域のお店や施設を探し、自分だけの地域情報帳を作れるサービスです。
              施設情報はOpenStreetMapの登録データに基づきます。
            </p>
            <p>
              地名や駅名、現在地、市区町村を指定して施設を探せます。「地図で検索」では地図の表示範囲を指定できます。
              見つけた施設は一覧と地図で確認できます。
            </p>
            <p>
              気になる施設は「スクラップブック」に保存し、目的別の冊子にまとめてメモを付けられます。
              共有したい冊子は公開地図に反映してURLを共有できます。検索と端末内での保存はログインなしで利用できます。
            </p>
          </>
        )}

        {section === 'quality' && (
          <>
            <h3 className="text-sm font-medium text-slate-800">データ品質について</h3>
            <div className="space-y-2">
              <div className="bg-amber-50 border border-amber-200 rounded p-2.5">
                <p className="font-medium text-amber-800 mb-1">⏰ データの鮮度</p>
                <p className="text-[11px]">
                  OpenStreetMapデータは常時更新されています。表示されるのは<b>取得時点のデータ</b>であり、
                  実際の現地状態と異なる場合があります。
                </p>
                {state.fetchMeta?.fetchedAt && (
                  <p className="text-[11px] mt-1 text-amber-700">
                    今回取得: {new Date(state.fetchMeta.fetchedAt).toLocaleString('ja-JP')}
                  </p>
                )}
              </div>
              
              <div className="bg-blue-50 border border-blue-200 rounded p-2.5">
                {/* (design-p3) 検索の絵文字🔍をやめ、線画アイコン（MemoIcon search）に統一 */}
                <p className="font-medium text-blue-800 mb-1 flex items-center gap-1"><MemoIcon name="search" />「見つからない」の意味</p>
                <p className="text-[11px]">
                  検索結果が0件でも、<b>OpenStreetMapに未登録とは限りません</b>。
                  以下の可能性があります：
                </p>
                <ul className="text-[11px] mt-1 list-disc list-inside space-y-0.5">
                  <li>表記の違い（例: 「薬局」vs「ドラッグストア」）</li>
                  <li>別名タグ（alt_name）でのみ登録されている</li>
                  <li>範囲が狭すぎる</li>
                  <li>OpenStreetMapに実際に未登録</li>
                </ul>
              </div>

              <div className="bg-purple-50 border border-purple-200 rounded p-2.5">
                <p className="font-medium text-purple-800 mb-1">📊 属性の不完全性</p>
                <p className="text-[11px]">
                  OpenStreetMapデータはボランティアによって維持されており、
                  電話番号・営業時間・ウェブサイト等の情報が欠けている場合があります。
                  「集計」タブで属性欠損率を確認できます。
                </p>
              </div>
            </div>
          </>
        )}

        {section === 'attribution' && (
          <>
            <h3 className="text-sm font-medium text-slate-800">出典・ライセンス</h3>
            <div className="space-y-2">
              <div className="bg-slate-50 rounded p-2.5">
                <p className="font-medium text-slate-700 mb-1">OpenStreetMapデータ</p>
                <p className="text-[11px]">
                  本ツールで表示・出力するデータは、OpenStreetMap contributorsによって作成されました。
                </p>
                <p className="text-[11px] mt-1">
                  ライセンス: <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener" className="text-primary-600 hover:underline">
                    Open Database License (ODbL)
                  </a>
                </p>
                <p className="text-[11px] mt-1 text-slate-500">
                  データを再利用・再配布する際は、ODbLの条件（帰属表示・シェアアルイク）に従ってください。
                </p>
              </div>

              <div className="bg-slate-50 rounded p-2.5">
                <p className="font-medium text-slate-700 mb-1">出力ファイルへの帰属</p>
                <p className="text-[11px]">
                  CSV・GeoJSONの出力ファイルには、自動的に以下が含まれます：
                </p>
                <ul className="text-[11px] mt-1 list-disc list-inside space-y-0.5">
                  <li>取得日時</li>
                  <li>使用したOverpass APIエンドポイント</li>
                  <li>© OpenStreetMap contributors 帰属</li>
                  <li>ODbLライセンスURL</li>
                </ul>
              </div>
            </div>
          </>
        )}

      </div>
    </div>
  )
}

export default AboutPanel
