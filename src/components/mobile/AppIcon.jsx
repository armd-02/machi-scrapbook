/** ヘッダーのタイトルボタンに添える装飾アイコン。 */
export default function AppIcon({ className = 'w-9 h-9' }) {
  return (
    <img
      src={import.meta.env.BASE_URL + 'app-icon.png'}
      className={className + ' rounded-lg'}
      width={36}
      height={36}
      alt=""
      aria-hidden="true"
    />
  )
}
