import React from 'react'

const paths = {
  bookAdd: 'M4 19V5a2 2 0 0 1 2-2h12v6M4 19a2 2 0 0 1 2-2h5M4 19a2 2 0 0 0 2 2h6M8 3v14m6-2h8m-4-4v8',
  share: 'M8 11l8-5M8 13l8 5M8 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0M22 5a3 3 0 1 1-6 0 3 3 0 1 1 6 0M22 19a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  sync: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12',
  settings: 'M10 2h4l.6 2.6 2 .9 2.4-1.3L22 8l-2 2v4l2 2-3 3.8-2.4-1.3-2 .9L14 22h-4l-.6-2.6-2-.9L5 19.8 2 16l2-2v-4L2 8l3-3.8 2.4 1.3 2-.9zM16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  map: 'm3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3V6Zm6-3v15m6-12v15',
  filter: 'M3 4h18l-7 8v6l-4 2v-8z',
  select: 'M14 4H4v16h16v-9M8 11l4 4L21 4',
  close: 'M5 5l14 14M5 19L19 5',
  down: 'M6 9l6 6 6-6',
  up: 'M6 15l6-6 6 6',
  pencil: 'M4 16L17 3l4 4-13 13-5 1zM14 6l4 4',
  trash: 'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
}

export default function MemoIcon({ name }) {
  return (
    <svg aria-hidden="true" className="size-4 shrink-0" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name]} />
    </svg>
  )
}
