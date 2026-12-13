export default function ScrapbookHeaderLayout({ title, navigation, actions }) {
  return (
    <header className="grid shrink-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 border-b border-slate-200 bg-white px-4 md:grid-cols-[minmax(0,1fr)_auto_auto]">
      <h1 className="min-w-0 py-2.5">{title}</h1>
      <div className="col-span-2 row-start-2 -mx-4 md:col-span-1 md:col-start-2 md:row-start-1 md:mx-0">
        {navigation}
      </div>
      <div className="col-start-2 row-start-1 flex items-center gap-2 md:col-start-3">
        {actions}
      </div>
    </header>
  )
}
