# Security and privacy

Holo Lab uses your camera, so keeping you safe comes first. What it promises is listed under
[Privacy](README.md#privacy) in the README.

## Reporting a problem

If you find a way Holo Lab could leak someone's camera picture, hand movements, files or
anything else private, or a way to make the site do something harmful, please report it
privately: open the repository's **Security** tab and choose **Report a vulnerability**.
Please do not open a public issue for it.

Say what you found and how to repeat it. You will get an answer as soon as possible, and the fix
will go out on the website straight away.

## What is in place

- The published pages carry a Content Security Policy: scripts, models, fonts and connections
  may only come from the site itself, so nothing can be sent to another address.
- Hand tracking runs in the browser; no camera picture or hand data is uploaded. The camera is
  switched off while the page is hidden.
- The pages refuse to run inside another website's frame (clickjacking).
- The Studio's `?open=` link only opens files from the same site.
- The phone relay (development server only) accepts only Holo Lab pages from this computer or the
  local network, limits message size and room count, and ignores malformed messages.
- The hand-tracking model is checked against a fixed SHA-256 before it is published, and the
  GitHub Actions that build the site are pinned to exact commits.
- `node tests/security.e2e.mjs` checks all of the above.
