import React from 'react'

/**
 * 施設写真の出典・ライセンス表示（作者リンク＋ライセンスリンク）。
 *
 * アプリの施設カード（MobileFacilityCard）と公開マップの施設行
 * （PublicMapRow）で同じ表示に保つための共通部品。
 * photo は facilityPhotos.js（photoSources）が返す
 * { url, source, author, license, licenseUrl }。photo が無ければ何も出さない。
 *
 * @param {{ photo: object|null, onLinkClick?: (e: React.MouseEvent) => void }} props
 */
export default function FacilityPhotoCredit({ photo, onLinkClick }) {
  if (!photo) return null
  return (
    <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-xs text-slate-600">
      <span>写真</span>
      <a href={photo.source} target="_blank" rel="noopener noreferrer" onClick={onLinkClick}
        className="break-all text-primary-700 underline">
        {photo.author || 'Wikimedia Commons'}
      </a>
      {photo.license && (
        <a href={photo.licenseUrl} target="_blank" rel="noopener noreferrer" onClick={onLinkClick}
          className="text-primary-700 underline">
        {photo.license}
        </a>
      )}
    </p>
  )
}