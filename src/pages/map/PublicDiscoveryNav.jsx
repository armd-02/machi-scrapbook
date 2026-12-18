import { memoViewUrl } from '../../utils/memoViewUrl'

export default function PublicDiscoveryNav({ current = 'memo', inHeader = false }) {
  return (
    <nav aria-label="スクラップブックと公開ページ" className={`flex shrink-0 gap-1 bg-white px-3 text-sm ${inHeader ? 'md:px-0' : 'border-b border-slate-200'}`}>
      {[
        ['memo', memoViewUrl(), '自分の冊子'],
        ['books', '/scrapbooks/', '公開スクラップブック'],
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
