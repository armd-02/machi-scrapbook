import { expect, it } from 'vitest'
import { facilityTypeLabel } from '../facilityLabels'

it('礼拝施設の種別ラベルを「寺院・神社」にする', () => {
  const facility = { tags: { amenity: 'place_of_worship' } }

  expect(facilityTypeLabel(facility)).toBe('寺院・神社')
})
