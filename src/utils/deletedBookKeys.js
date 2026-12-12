const STORAGE_KEY = 'machi-deleted-book-keys-v1'

export function loadDeletedBookKeys() {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]')
    return Array.isArray(value) ? value.filter((key) => typeof key === 'string' && /^[\w-]{1,64}$/.test(key)) : []
  } catch {
    return []
  }
}

export function queueDeletedBookKey(bookKey) {
  if (!/^[\w-]{1,64}$/.test(bookKey ?? '')) return false
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...new Set([...loadDeletedBookKeys(), bookKey])]))
    return true
  } catch {
    return false
  }
}

export function clearConfirmedBookKeys(keys) {
  const pending = loadDeletedBookKeys()
  const remaining = pending.filter((key) => !keys.includes(key))
  if (remaining.length !== pending.length) localStorage.setItem(STORAGE_KEY, JSON.stringify(remaining))
}
