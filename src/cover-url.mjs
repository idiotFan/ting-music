// Pure CDN cover thumbnail sizing helper (zero DOM dependencies).
// Avoids decoding multi-megabyte full-resolution album artwork inside small list rows.

const NETEASE_HOST = /(^|\.)(music\.126\.net|music\.163\.com|126\.net)$/i;
const QQ_ALBUM_ART = /\/music\/photo_new\/T002R\d+x\d+M000/;

/**
 * Returns a suitably sized CDN thumbnail URL for NetEase / QQ covers.
 * Non-CDN, local (`asset:` / `data:` / `blob:`), or already-parameterized URLs
 * are returned untouched.
 */
export function sizedCover(url, size) {
  if (!url || typeof url !== "string" || !Number.isFinite(size) || size <= 0)
    return url || "";
  if (!url.startsWith("http://") && !url.startsWith("https://")) return url;
  try {
    const parsed = new URL(url);
    if (NETEASE_HOST.test(parsed.hostname)) {
      if (!parsed.searchParams.has("param")) {
        const px = Math.round(size);
        parsed.searchParams.set("param", `${px}y${px}`);
        return parsed.toString();
      }
      return url;
    }
    if (
      parsed.hostname.toLowerCase() === "y.gtimg.cn" &&
      QQ_ALBUM_ART.test(parsed.pathname)
    ) {
      const qq = size <= 150 ? 150 : size <= 300 ? 300 : 500;
      parsed.pathname = parsed.pathname.replace(
        /T002R\d+x\d+M000/,
        `T002R${qq}x${qq}M000`,
      );
      return parsed.toString();
    }
  } catch {
    /* Leave malformed URLs as-is. */
  }
  return url;
}
