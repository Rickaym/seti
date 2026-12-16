import { plainPage } from './plain-page.js'

/**
 * Where a pairing QR code lands when a phone opens it in the browser instead of the app. The code
 * stays in the URL fragment, which never reaches the server, and the page runs no script.
 */
export const PAIR_PAGE = plainPage({
  title: 'Pair with Seti',
  lines: [
    'This link pairs a phone with the Seti app. It opened in the browser, so pair from inside the app instead.',
    'Install the Seti app, open it and tap Scan QR code, then scan the code in Settings, Sign-in again. ' +
      "Or copy this page's address and paste it into the app. The code works once, for five minutes.",
  ],
})
