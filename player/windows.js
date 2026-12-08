// Open a page's windows as Netscape 4 drew them on Mac OS 9, inside a screen
// page that shows the page full-size, so old sites' popups work as they did.

// Netscape's window features, as `window.open()` takes them. Without any,
// it opened a normal window, which scrolls and resizes:
export function parseFeatures(features = '') {
  const values = Object.fromEntries(
    features
      .split(',')
      .map(feature => feature.split('=').map(part => part.trim().toLowerCase()))
      .filter(([key]) => key)
  )
  // A switch named without a value is on too:
  const isOn = key => (
    features === '' ||
    key in values && /^(yes|1)?$/.test(values[key] ?? '')
  )
  const getPosition = key => (key in values ? { [key]: +values[key] } : {})
  return {
    width: +values.width || 640,
    height: +values.height || 480,
    ...getPosition('left'),
    ...getPosition('top'),
    scrollbars: isOn('scrollbars'),
    resizable: isOn('resizable')
  }
}

// Place a window where it asks to be, or else stacked on the topmost one
// as the Finder did, or in the middle, but always inside the screen:
export function placeWindow({ left, top, width, height }, screen, topWindow) {
  const place = (position, size, screenSize, topPosition) =>
    Math.max(
      0,
      Math.min(
        position ?? (
          topWindow
            ? topPosition + 20
            : Math.round((screenSize - size) / 2)
        ),
        screenSize - size
      )
    )
  return {
    left: place(left, width, screen.width, topWindow?.left),
    top: place(top, height, screen.height, topWindow?.top)
  }
}

// Turn this page into the screen: the page at its URL fills it, and the
// windows that pages in it open float above:
export function createScreen() {
  const style = document.createElement('style')
  style.textContent = css
  const page = document.createElement('iframe')
  page.className = 'restage-page'
  page.src = location.pathname + location.search + location.hash
  page.addEventListener('load', () => {
    document.title = page.contentDocument.title
  })
  document.head.append(style)
  document.body.append(page)

  const windows = []
  let zIndex = 0

  window.restageScreen = {
    open(opener, url, name = '', features) {
      // Netscape reused an open window of the same name:
      let popup = (
        name &&
        name !== '_blank' &&
        windows.find(
          popup => popup.name === name
        )
      )
      if (!popup) {
        popup = new PopupWindow(name, parseFeatures(features))
        windows.push(popup)
      }
      popup.opener = opener
      if (url) {
        popup.load(new URL(url, opener.location.href))
      }
      popup.focus()
      return popup.iframe.contentWindow
    },

    getWindow(contentWindow) {
      return windows.find(popup => popup.iframe.contentWindow === contentWindow)
    }
  }

  class PopupWindow {
    constructor(name, features) {
      this.name = name
      this.opener = null
      this.frame = document.createElement('div')
      this.frame.className = 'restage-window'
      this.frame.innerHTML = (
        '<div class="restage-title">' +
        '<span class="restage-close"></span>' +
        '<span class="restage-name"></span>' +
        '<span class="restage-collapse"></span>' +
        '</div>'
      )
      this.iframe = document.createElement('iframe')
      this.iframe.name = name
      this.iframe.width = features.width
      this.iframe.height = features.height
      this.iframe.scrolling = features.scrollbars ? 'auto' : 'no'
      this.iframe.addEventListener('load', () => {
        // Pages of other sites keep their titles to themselves:
        let title
        try {
          const { document, location } = this.iframe.contentWindow
          title = document.title || location.href
        } catch {
          title = this.url
        }
        this.frame.querySelector('.restage-name').textContent = title
      })
      this.frame.append(this.iframe)
      document.body.append(this.frame)
      const topFrame = windows.at(-1)?.frame
      const { left, top } = placeWindow(
        {
          left: features.left,
          top: features.top,
          width: this.frame.offsetWidth,
          height: this.frame.offsetHeight
        },
        { width: innerWidth, height: innerHeight },
        topFrame && { left: topFrame.offsetLeft, top: topFrame.offsetTop }
      )
      this.moveTo(left, top)
      this.setupTitle()
    }

    // Load pages of other sites once their server answers. A screen served
    // with https can't show http pages, so those ask for https, which most
    // sites serve now. Sites with a broken www host often serve the other one:
    async load(url) {
      const { href, host } = url
      if (url.origin !== location.origin) {
        if (location.protocol === 'https:') {
          url.protocol = 'https:'
        }
        const otherUrl = getOtherHost(url)
        url = (await isReachable(url))
          ? url
          : (await isReachable(otherUrl))
            ? otherUrl
            : null
      }
      if (url) {
        this.url = url.href
        this.iframe.removeAttribute('srcdoc')
        this.iframe.src = url.href
      } else {
        // Offer the page in the browser's own window, which may still show it:
        this.url = href
        this.iframe.srcdoc = (
          `<title>${href}</title>` +
          '<body style="font: 12px Geneva, Helvetica, sans-serif">' +
          `<p>Unable to show ${host} here.</p>` +
          `<p><a href="${
            href
          }" target="_blank">Open it in a new window</a></p>` +
          '</body>'
        )
      }
    }

    setupTitle() {
      const title = this.frame.querySelector('.restage-title')
      this.frame
        .querySelector('.restage-close')
        .addEventListener('click', () => this.close())
      // The collapse box and a double-click on the title bar roll the window
      // up, as Mac OS 9's WindowShade did:
      const collapse = () => this.frame.classList.toggle('restage-collapsed')
      this.frame
        .querySelector('.restage-collapse')
        .addEventListener('click', collapse)
      // The frame catches the pointer while it drags, so it gets the double-
      // clicks too:
      this.frame.addEventListener('dblclick', event => {
        if (
          event.clientY < title.getBoundingClientRect().bottom &&
          !event.target.matches('.restage-close, .restage-collapse')
        ) {
          collapse()
        }
      })
      this.frame.addEventListener('pointerdown', () => this.focus())
      // Drag the window by its title bar and its frame, as on the Mac. The
      // windows' pages would swallow the pointer while it crosses them:
      const { frame } = this
      frame.addEventListener('pointerdown', event => {
        if (
          event.target === frame ||
          event.target === title ||
          event.target.matches('.restage-name')
        ) {
          const { offsetLeft, offsetTop } = frame
          const { clientX, clientY, pointerId } = event
          const drag = event =>
            this.moveTo(
              offsetLeft + event.clientX - clientX,
              offsetTop + event.clientY - clientY
            )
          frame.setPointerCapture(pointerId)
          document.body.classList.add('restage-dragging')
          frame.addEventListener('pointermove', drag)
          frame.addEventListener(
            'lostpointercapture',
            () => {
              frame.removeEventListener('pointermove', drag)
              document.body.classList.remove('restage-dragging')
            },
            { once: true }
          )
        }
      })
    }

    focus() {
      // Keep the windows in their stacking order, the front one last:
      windows.splice(windows.indexOf(this), 1)
      windows.push(this)
      for (const popup of windows) {
        popup.frame.classList.toggle('restage-active', popup === this)
      }
      this.frame.style.zIndex = ++zIndex
      // Give the window the keys too, for the movies in it:
      this.iframe.focus()
    }

    close() {
      // The page's window reports itself closed once its frame is gone:
      this.frame.remove()
      windows.splice(windows.indexOf(this), 1)
      // The window behind becomes the active one, as on the Mac:
      windows.at(-1)?.focus()
    }

    moveTo(left, top) {
      this.frame.style.left = `${left}px`
      this.frame.style.top = `${top}px`
    }

    moveBy(x, y) {
      this.moveTo(this.frame.offsetLeft + x, this.frame.offsetTop + y)
    }

    // Netscape sized windows from the outside, with their frame:
    resizeTo(width, height) {
      this.resizeBy(
        width - this.frame.offsetWidth,
        height - this.frame.offsetHeight
      )
    }

    resizeBy(width, height) {
      this.iframe.width = this.iframe.offsetWidth + width
      this.iframe.height = this.iframe.offsetHeight + height
    }
  }
}

// Let a page inside a screen open its windows there, and a page inside one of
// them handle its window as its own:
export function joinScreen() {
  const screen = window !== top && getScreen()
  if (screen) {
    const { open } = window
    window.open = (url, name, features) =>
      /^_(self|parent|top)$/i.test(name)
        ? open.call(window, url, name, features)
        : screen.open(window, url, name, features)
    // Pages place their windows on the screen they measure, which is the
    // screen page now:
    for (const [name, size] of [
      ['width', 'innerWidth'],
      ['height', 'innerHeight'],
      ['availWidth', 'innerWidth'],
      ['availHeight', 'innerHeight']
    ]) {
      Object.defineProperty(window.screen, name, { get: () => top[size] })
    }
    // The window this page is in, if it's in one rather than the screen's:
    let child = window
    while (child.parent !== top) {
      child = child.parent
    }
    const popup = screen.getWindow(child)
    if (popup) {
      // Clicks inside a window raise it, as they don't reach the screen:
      document.addEventListener('pointerdown', () => popup.focus(), true)
      if (child === window) {
        window.opener = popup.opener
        for (const name of [
          'close',
          'focus',
          'moveTo',
          'moveBy',
          'resizeTo',
          'resizeBy'
        ]) {
          window[name] = (...args) => popup[name](...args)
        }
      }
    } else if (window.parent === child && window.name) {
      // The screen's page was the top window, where pages found its frames
      // by name, as in `top.main`:
      top[window.name] = window
    }
  }
}

function getScreen() {
  try {
    return top.restageScreen
  } catch {
    // The page sits in another site's page, which is no screen:
    return null
  }
}

// Mac OS 9's Platinum appearance, as Netscape's windows had it, in pixels
// taken from a screenshot of a Mac OS 9 window:
const getImage = name =>
  `url(${new URL(`platinum/${name}.png`, import.meta.url)})`
const css = `
html, body {
  margin: 0;
  height: 100%;
  overflow: hidden;
}
.restage-page {
  position: absolute;
  width: 100%;
  height: 100%;
  border: 0;
}
.restage-dragging iframe {
  pointer-events: none;
}
.restage-window {
  position: absolute;
  border: solid transparent;
  border-width: 22px 6px 6px;
  border-image: ${getImage('frame-inactive')} 22 6 6 repeat;
  image-rendering: pixelated;
  user-select: none;
}
.restage-window.restage-active {
  border-image-source: ${getImage('frame')};
}
.restage-window iframe {
  display: block;
  border: 0;
  background: #fff;
}
.restage-window.restage-collapsed {
  border-width: 20px 6px 2px;
  border-image: ${getImage('frame-collapsed-inactive')} 20 6 2 repeat;
}
.restage-window.restage-collapsed.restage-active {
  border-image-source: ${getImage('frame-collapsed')};
}
.restage-collapsed iframe {
  height: 0;
}
.restage-title {
  position: absolute;
  top: -20px;
  left: -4px;
  right: -4px;
  height: 18px;
  display: flex;
  justify-content: center;
  align-items: center;
  font: bold 12px Charcoal, Chicago, system-ui, sans-serif;
  color: #888;
}
.restage-collapsed .restage-title {
  top: -18px;
}
.restage-active .restage-title {
  color: #000;
}
.restage-name {
  padding: 0 6px;
  background: #ccc;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.restage-close, .restage-collapse {
  position: absolute;
  top: 0;
  height: 18px;
  visibility: hidden;
}
.restage-active .restage-close, .restage-active .restage-collapse {
  visibility: visible;
}
.restage-close {
  left: 0;
  width: 19px;
  background: ${getImage('close')};
}
.restage-collapse {
  right: 0;
  width: 20px;
  background: ${getImage('collapse')};
}
.restage-close:active {
  background: ${getImage('close-pressed')};
}
.restage-collapse:active {
  background: ${getImage('collapse-pressed')};
}
`

// The same URL on its host with or without www:
function getOtherHost(url) {
  const otherUrl = new URL(url)
  otherUrl.hostname = url.hostname.startsWith('www.')
    ? url.hostname.slice(4)
    : `www.${url.hostname}`
  return otherUrl
}

// Whether a server answers, though its page can't be read from here:
function isReachable(url) {
  return fetch(url, { mode: 'no-cors' }).then(
    () => true,
    () => false
  )
}
