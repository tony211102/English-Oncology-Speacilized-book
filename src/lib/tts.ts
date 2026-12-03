/** Phát âm bằng giọng đọc có sẵn trong trình duyệt (miễn phí, không cần mạng). */
export function speak(text: string, rate = 0.9) {
  if (!('speechSynthesis' in window)) return
  window.speechSynthesis.cancel()
  const u = new SpeechSynthesisUtterance(text)
  u.lang = 'en-US'
  u.rate = rate
  const voices = window.speechSynthesis.getVoices()
  const v =
    voices.find((v) => v.lang === 'en-US' && /Samantha|Google US|Ava|Allison/i.test(v.name)) ??
    voices.find((v) => v.lang.startsWith('en-US')) ??
    voices.find((v) => v.lang.startsWith('en'))
  if (v) u.voice = v
  window.speechSynthesis.speak(u)
}
