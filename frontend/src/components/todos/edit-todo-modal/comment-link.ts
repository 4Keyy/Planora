export interface CommentLink {
  href: string
  host: string
  label: string
  inspectFirst: boolean
}

const invisible = /[\u0000-\u0020\u007f-\u009f\u061c\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\\]/u
const encodedInvisible = /%(?:0[0-9a-f]|1[0-9a-f]|7f|c2%[89][a-f0-9]|d8%9c|e2%80%(?:8[b-f]|a[a-e])|e2%81%a[0-9a-f]|ef%bb%bf)/i

function shortenPath(path: string) {
  if (path === "/") return ""
  if (path.includes("//")) return path.length <= 36 ? path : "/…"
  const parts = path.split("/").filter(Boolean).map(part => {
    try {
      const decoded = decodeURIComponent(part)
      if (/^[\p{Letter}\p{Number}\p{Mark}._~-]+$/u.test(decoded) && !invisible.test(decoded)) return decoded
    } catch { /* Leave unrecognised escape sequences intact. */ }
    return part
  })
  const all = "/" + parts.join("/") + (path.endsWith("/") ? "/" : "")
  if (all.length <= 36) return all
  const segmenter = new Intl.Segmenter("en", { granularity: "grapheme" })
  const units = (s: string) => Array.from(segmenter.segment(s), g => g.segment)
  if (units(all).length <= 36) return all
  const clip = (part: string, take: number) => {
    const chars = units(part)
    if (chars.length <= take) return part
    return part.includes("%") ? "…" : chars.slice(0, take - 1).join("") + "…"
  }
  if (parts.length === 1) return "/" + clip(parts[0], 32)
  return "/" + clip(parts[0], 15) + (parts.length > 2 ? "/…/" : "/") + clip(parts[parts.length - 1], 16)
}

/** The label is display-only. Navigation and copying always use the full URL. */
export function commentLink(href: string, automaticLabel?: string): CommentLink | null {
  if (automaticLabel !== undefined) {
    if (/^www\./i.test(automaticLabel)) href = href.replace(/^http:\/\//i, "https://")
    else if (!/^https?:\/\//i.test(automaticLabel)) return null
  }
  if (!/^https?:\/\/[^/\\?#]/i.test(href) || href.length > 2048 || invisible.test(href) || encodedInvisible.test(href)) return null
  const authority = href.slice(href.indexOf("//") + 2).split(/[/?#]/, 1)[0]
  if (/[@%]/.test(authority)) return null
  let url: URL
  try { url = new URL(href) } catch { return null }
  if (!url.hostname || url.username || url.password || !["http:", "https:"].includes(url.protocol)) return null
  const http = url.protocol === "http:"
  const suffix = (url.search ? "?…" : "") + (url.hash ? "#…" : "")
  return {
    href: url.href,
    host: url.host,
    label: (http ? "http://" : "") + url.host + shortenPath(url.pathname) + suffix,
    inspectFirst: http || Boolean(url.port) || !url.hostname.includes(".") ||
      /(^|\.)xn--/.test(url.hostname) || /^(?:\[|[0-9.]+$)/.test(url.hostname),
  }
}
