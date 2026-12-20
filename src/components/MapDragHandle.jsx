import React from 'react'
import './mapDragHandle.css'

export default function MapDragHandle({ className = '', children = '地図の高さ', ...props }) {
  return (
    <div className={`map-drag-handle ${className}`} tabIndex={0} {...props}>
      <svg aria-hidden="true" width="16" height="20" viewBox="0 0 16 20" fill="currentColor">
        <path stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeDasharray="0 6" d="M5 4v13M11 4v13" />
      </svg>
      {children}
    </div>
  )
}
