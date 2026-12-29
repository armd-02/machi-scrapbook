import React from 'react'

// (#66) スクラップブック内の線画アイコン（24x24・currentColor・stroke 1.8）。
// 下部ナビ（MobileBottomNav）のアイコンと同じ線画系。装飾用のため aria-hidden。
// (design-p3) アイコン体系の統一: 操作アイコンは線画1系統に寄せる。
// search（虫眼鏡）は下部ナビの「検索」タブ・公開マップの検索ボタンと同じ形
// （中心(11,11)・半径7・持ち手(20,20)→(16,16)）に揃えた。
// 未使用の歯車（settings）は削除済み。
const paths = {
  bookAdd: 'M4 19V5a2 2 0 0 1 2-2h12v6M4 19a2 2 0 0 1 2-2h5M4 19a2 2 0 0 0 2 2h6M8 3v14m6-2h8m-4-4v8',
  share: 'M8 11l8-5M8 13l8 5M8 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0M22 5a3 3 0 1 1-6 0 3 3 0 1 1 6 0M22 19a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  sync: 'M20 4v5h-5M4 10a8 8 0 0 1 13.7-4L20 9M4 20v-5h5M20 14a8 8 0 0 1-13.7 4L4 15',
  map: 'm3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3V6Zm6-3v15m6-12v15',
  filter: 'M3 4h18l-7 8v6l-4 2v-8z',
  select: 'M14 4H4v16h16v-9M8 11l4 4L21 4',
  close: 'M5 5l14 14M5 19L19 5',
  down: 'M6 9l6 6 6-6',
  up: 'M6 15l6-6 6 6',
  search: 'M18 11a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm2 9-4-4',
  // (公開マップ紹介文) 手紙アイコン。説明文ボタンに使用（2026-12-20 指示）
  envelope: 'M2 6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2zM2 7l10 6 10-6',
  pencil: 'M4 16L17 3l4 4-13 13-5 1zM14 6l4 4',
  trash: 'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
}

export default function MemoIcon({ name, className = 'size-4' }) {
  return (
    <svg aria-hidden="true" className={`shrink-0 ${className}`} viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name]} />
    </svg>
  )
}
