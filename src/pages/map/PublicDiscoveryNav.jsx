import { memoViewUrl } from '../../utils/memoViewUrl'

// (2026-12-18 入口廃止) 「公開スクラップブック」タブは廃止し、
// 「自分の冊子」と「公開スクラップマップ」の2つにする。
// 引数なしの /scrapbooks/（探索一覧）は従来どおり表示される（転送なし・
// ユーザー決定 2026-12-18 16:08 JST）。
export default function PublicDiscoveryNav({ current = 'memo', inHeader = false }) {
  return (
    <nav aria-label="スクラップブックと公開ページ" className={`flex shrink-0 gap-1 bg-white px-3 text-sm ${inHeader ? 'md:px-0' : 'border-b border-slate-200'}`}>
      {[
        ['memo', memoViewUrl(), '自分の冊子'],
        ['map', '/map/', '公開スクラップマップ'],
      ].map(([key, href, label]) => (
        <a key={key} href={href} aria-current={key === current ? 'page' : undefined}
          className="flex min-h-11 items-center whitespace-nowrap border-b-2 border-transparent px-2 text-slate-700 aria-[current=page]:border-primary-600 aria-[current=page]:font-bold sm:px-3">
          {label}
        </a>
      ))}
    </nav>
  )
}
