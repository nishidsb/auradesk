'use strict'
;(() => {
  const root = document.documentElement
  const media = window.matchMedia('(prefers-color-scheme: dark)')
  let current = { accent: '#808080', dark: media.matches, highContrast: false, panelOpacity: .84 }
  let revision = 0

  function luminance (rgb) {
    const channels = rgb.map((n) => {
      const x = n / 255
      return x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4
    })
    return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722
  }
  function contrast (a, b) {
    return (Math.max(a, b) + .05) / (Math.min(a, b) + .05)
  }
  function apply (value = {}) {
    const previous = current
    current = { ...current, ...value }
    if (!/^#[0-9a-f]{6}$/i.test(current.accent)) current.accent = previous.accent
    const alpha = current.panelOpacity
    current.panelOpacity = typeof alpha === 'number' && Number.isFinite(alpha) ? Math.max(0, Math.min(1, alpha)) : .84
    root.dataset.theme = current.dark ? 'dark' : 'light'
    root.dataset.style = 'pixel'
    root.dataset.contrast = current.highContrast ? 'high' : 'normal'
    root.dataset.transparency = current.reducedTransparency ? 'reduced' : 'normal'
    root.style.setProperty('--panel-opacity', current.highContrast || current.reducedTransparency ? 1 : current.panelOpacity)

    const raw = current.accent.slice(1).match(/../g).map((n) => parseInt(n, 16))
    const background = current.dark ? [34, 35, 43] : [255, 255, 255]
    const target = current.dark ? 255 : 0
    let readable = raw
    // Preserve the system hue while making small accent labels readable.
    for (let step = 0; step <= 100; step++) {
      readable = raw.map((n) => Math.round(n + (target - n) * step / 100))
      if (contrast(luminance(readable), luminance(background)) >= 4.5) break
    }
    const ink = luminance(readable)
    const onAccent = contrast(ink, 1) >= contrast(ink, 0) ? '#ffffff' : '#000000'
    const onSolid = contrast(luminance(raw), 1) >= contrast(luminance(raw), 0) ? '#ffffff' : '#000000'
    root.style.setProperty('--accent-solid', current.accent)
    root.style.setProperty('--accent-rgb', readable.join(', '))
    if (current.highContrast) {
      root.style.removeProperty('--accent-solid')
      root.style.removeProperty('--accent')
      root.style.removeProperty('--on-accent')
      root.style.removeProperty('--on-accent-solid')
    } else {
      root.style.setProperty('--accent', '#' + readable.map((n) => n.toString(16).padStart(2, '0')).join(''))
      root.style.setProperty('--on-accent', onAccent)
      root.style.setProperty('--on-accent-solid', onSolid)
    }
    document.dispatchEvent(new CustomEvent('aura:appearance', { detail: { ...current } }))
  }

  window.auraTheme = {
    apply,
    setOpacity: (panelOpacity) => apply({ panelOpacity }),
    get current () { return { ...current } }
  }
  apply()
  const bridge = window.auraAppearance
  if (bridge) {
    bridge.onChange((value) => { revision++; apply(value) })
    const requestedAt = revision
    bridge.get().then((value) => { if (revision === requestedAt) apply(value) }).catch(() => {})
  } else {
    media.addEventListener('change', (event) => apply({ dark: event.matches }))
  }
})()
