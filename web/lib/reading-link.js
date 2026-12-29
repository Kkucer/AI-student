// Also loaded as a classic script by the offline file:// panel.
/** @param {string} link @param {string} location */
function readingLink(link, location) {
  const match = /^第?\s*([0-9]+)\s*页?$/.exec(location.trim());
  const page = Number(match?.[1]);
  if (!Number.isSafeInteger(page) || page < 1 || !/^https?:\/\//i.test(link)) return link;
  let url;
  try { url = new URL(link); } catch { return link; }
  if (!/\.pdf$/i.test(url.pathname)) return link;
  // Keep query strings and viewer options byte-for-byte, including signed URLs.
  const base = link.split("#", 1)[0];
  const fragment = link.slice(base.length + 1);
  const options = fragment.split("&").filter(part => part && !/^page=/i.test(part));
  return `${base}#${[`page=${page}`, ...options].join("&")}`;
}

if (typeof module !== "undefined") module.exports = { readingLink };
