// Holo Lab asks for the camera, so it must not run inside another website's frame: that site
// could lay invisible buttons over it and trick someone into clicking (clickjacking).
// A frame from Holo Lab's own site is fine. Static hosting cannot send the usual header that
// forbids this, so the page checks for itself before it starts.

/** True when the page is framed by a different website. */
export function framedByAnotherSite(): boolean {
  if (window.top === window.self) return false;
  try {
    return window.top?.location.origin !== location.origin;
  } catch {
    return true; // reading a cross-origin parent throws
  }
}

/** Replace the page with a link that opens it on its own, and say whether that happened. */
export function refuseForeignFrame(): boolean {
  if (!framedByAnotherSite()) return false;
  document.body.replaceChildren();
  const box = document.createElement('p');
  box.style.cssText = 'color:#3fe0ff;font:14px monospace;padding:40px;line-height:1.6';
  box.textContent = 'For your safety, Holo Lab does not run inside another website. ';
  const link = document.createElement('a');
  link.href = location.href;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.style.color = '#fff';
  link.textContent = 'Open Holo Lab on its own page';
  box.append(link);
  document.body.append(box);
  return true;
}
