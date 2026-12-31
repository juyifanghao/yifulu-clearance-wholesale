const B64_CHARS =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function escapeAttr(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function encodeUtf8Bytes(input) {
  const str = String(input || "");
  const bytes = [];
  for (let i = 0; i < str.length; i += 1) {
    let code = str.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      const next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = ((code - 0xd800) << 10) + (next - 0xdc00) + 0x10000;
        i += 1;
      }
    }
    if (code <= 0x7f) {
      bytes.push(code);
    } else if (code <= 0x7ff) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code <= 0xffff) {
      bytes.push(
        0xe0 | (code >> 12),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    } else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return bytes;
}

function toBase64Utf8(input) {
  const bytes = encodeUtf8Bytes(input);
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const hasB1 = i + 1 < bytes.length;
    const hasB2 = i + 2 < bytes.length;
    const b1 = hasB1 ? bytes[i + 1] : 0;
    const b2 = hasB2 ? bytes[i + 2] : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    out += B64_CHARS[(triple >> 18) & 0x3f];
    out += B64_CHARS[(triple >> 12) & 0x3f];
    out += hasB1 ? B64_CHARS[(triple >> 6) & 0x3f] : "=";
    out += hasB2 ? B64_CHARS[triple & 0x3f] : "=";
  }
  return out;
}

function normalizeSize(raw) {
  const s = String(raw == null ? "" : raw).trim();
  if (!s) return "32rpx";
  if (/^\d+(?:\.\d+)?$/.test(s)) return s + "rpx";
  return s;
}

function buildSvgBody(name, c) {
  switch (name) {
    case "add":
      return `<path d="M12 5v14M5 12h14" fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round"/>`;
    case "assignment":
      return (
        `<rect x="5" y="4.5" width="14" height="16.5" rx="2" fill="none" stroke="${c}" stroke-width="1.8"/>` +
        `<path d="M9 4.5V3.5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v1" fill="none" stroke="${c}" stroke-width="1.8" stroke-linejoin="round"/>` +
        `<path d="M8.5 10h7M8.5 13.5h7M8.5 17h4.5" fill="none" stroke="${c}" stroke-width="1.8" stroke-linecap="round"/>`
      );
    case "bill":
      return (
        `<path d="M5 3.5h14v17l-2.3-1.6-2.35 1.6L12 18.9l-2.35 1.6L7.3 18.9 5 20.5v-17z" fill="none" stroke="${c}" stroke-width="1.8" stroke-linejoin="round"/>` +
        `<path d="M8.5 8.5h7M8.5 12h7M8.5 15.5h4" fill="none" stroke="${c}" stroke-width="1.8" stroke-linecap="round"/>`
      );
    case "calendar":
      return (
        `<rect x="3.5" y="5" width="17" height="15.5" rx="2" fill="none" stroke="${c}" stroke-width="1.8"/>` +
        `<path d="M3.5 9.5h17M8 3v3.5M16 3v3.5" fill="none" stroke="${c}" stroke-width="1.8" stroke-linecap="round"/>` +
        `<circle cx="8.5" cy="13.5" r="1.1" fill="${c}"/><circle cx="12" cy="13.5" r="1.1" fill="${c}"/><circle cx="15.5" cy="13.5" r="1.1" fill="${c}"/>` +
        `<circle cx="8.5" cy="17" r="1.1" fill="${c}"/><circle cx="12" cy="17" r="1.1" fill="${c}"/>`
      );
    case "call":
      return `<path d="M6.6 3.5h2.9l1.3 4-2.1 1.6a13 13 0 0 0 6.2 6.2l1.6-2.1 4 1.3v2.9a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 4.6 5.7a2 2 0 0 1 2-2.2z" fill="none" stroke="${c}" stroke-width="1.8" stroke-linejoin="round"/>`;
    case "camera":
      return (
        `<path d="M4 8.5a2 2 0 0 1 2-2h2.2l1.4-2h4.8l1.4 2H18a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-9z" fill="none" stroke="${c}" stroke-width="1.8" stroke-linejoin="round"/>` +
        `<circle cx="12" cy="13" r="3.4" fill="none" stroke="${c}" stroke-width="1.8"/>`
      );
    case "cart":
      return (
        `<path d="M3 4.5h2.4l2.1 9.6a1.5 1.5 0 0 0 1.5 1.2h8.4a1.5 1.5 0 0 0 1.45-1.15L20.5 7.5H6.2" fill="none" stroke="${c}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>` +
        `<circle cx="9.5" cy="19.2" r="1.5" fill="${c}"/>` +
        `<circle cx="17" cy="19.2" r="1.5" fill="${c}"/>`
      );
    case "chat-bubble":
      return (
        `<path d="M5 4.5h14a2 2 0 0 1 2 2v8.5a2 2 0 0 1-2 2H9.8l-4.3 3.2A.6.6 0 0 1 4.5 19.7V17H5a2 2 0 0 1-2-2V6.5a2 2 0 0 1 2-2z" fill="none" stroke="${c}" stroke-width="1.8" stroke-linejoin="round"/>` +
        `<circle cx="8.5" cy="10.8" r="1" fill="${c}"/><circle cx="12" cy="10.8" r="1" fill="${c}"/><circle cx="15.5" cy="10.8" r="1" fill="${c}"/>`
      );
    case "check":
      return `<path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="${c}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`;
    case "chevron-right":
      return `<path d="M9.5 6l6 6-6 6" fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`;
    case "close":
      return `<path d="M6 6l12 12M18 6L6 18" fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round"/>`;
    case "close-circle-filled":
      return `<path fill="${c}" fill-rule="evenodd" d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm-2.83 5.76L12 10.59l2.83-2.83 1.41 1.41L13.41 12l2.83 2.83-1.41 1.41L12 13.41l-2.83 2.83-1.41-1.41L10.59 12 7.76 9.17l1.41-1.41z"/>`;
    case "delete":
      return (
        `<path d="M4.5 6.5h15M9.5 6.5V4.8a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v1.7" fill="none" stroke="${c}" stroke-width="1.8" stroke-linecap="round"/>` +
        `<path d="M6.5 6.5l.8 12.2a2 2 0 0 0 2 1.8h5.4a2 2 0 0 0 2-1.8l.8-12.2" fill="none" stroke="${c}" stroke-width="1.8" stroke-linejoin="round"/>` +
        `<path d="M10.2 10.8v5.8M13.8 10.8v5.8" fill="none" stroke="${c}" stroke-width="1.8" stroke-linecap="round"/>`
      );
    case "discount":
      return (
        `<circle cx="12" cy="12" r="9" fill="none" stroke="${c}" stroke-width="1.8"/>` +
        `<path d="M8.8 15.2l6.4-6.4" fill="none" stroke="${c}" stroke-width="1.8" stroke-linecap="round"/>` +
        `<circle cx="9.2" cy="9.2" r="1.2" fill="${c}"/>` +
        `<circle cx="14.8" cy="14.8" r="1.2" fill="${c}"/>`
      );
    case "location":
      return (
        `<path d="M12 21s-6.5-5.8-6.5-11a6.5 6.5 0 0 1 13 0c0 5.2-6.5 11-6.5 11z" fill="none" stroke="${c}" stroke-width="1.8" stroke-linejoin="round"/>` +
        `<circle cx="12" cy="10" r="2.4" fill="none" stroke="${c}" stroke-width="1.8"/>`
      );
    case "lock-on":
      return (
        `<rect x="5" y="10.5" width="14" height="10" rx="2" fill="none" stroke="${c}" stroke-width="1.8"/>` +
        `<path d="M8.5 10.5V7.8a3.5 3.5 0 0 1 7 0v2.7" fill="none" stroke="${c}" stroke-width="1.8" stroke-linecap="round"/>` +
        `<circle cx="12" cy="15.2" r="1.3" fill="${c}"/>`
      );
    case "search":
      return (
        `<circle cx="10.8" cy="10.8" r="6.5" fill="none" stroke="${c}" stroke-width="1.9"/>` +
        `<path d="M15.8 15.8L20 20" fill="none" stroke="${c}" stroke-width="1.9" stroke-linecap="round"/>`
      );
    case "secured":
      return (
        `<path d="M12 3l7.5 3v5.7c0 4.6-3.1 8.1-7.5 9.3-4.4-1.2-7.5-4.7-7.5-9.3V6L12 3z" fill="none" stroke="${c}" stroke-width="1.8" stroke-linejoin="round"/>` +
        `<path d="M8.7 12.1l2.2 2.2 4.4-4.4" fill="none" stroke="${c}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`
      );
    case "service":
      return (
        `<path d="M5 13v-1a7 7 0 0 1 14 0v1" fill="none" stroke="${c}" stroke-width="1.8" stroke-linecap="round"/>` +
        `<rect x="3.5" y="12.5" width="3.5" height="5.5" rx="1.5" fill="none" stroke="${c}" stroke-width="1.8"/>` +
        `<rect x="17" y="12.5" width="3.5" height="5.5" rx="1.5" fill="none" stroke="${c}" stroke-width="1.8"/>` +
        `<path d="M18.5 18v.5a2.5 2.5 0 0 1-2.5 2.5h-3" fill="none" stroke="${c}" stroke-width="1.8" stroke-linecap="round"/>`
      );
    case "share":
      return (
        `<path d="M15 4.5l4.5 4.5L15 13.5" fill="none" stroke="${c}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>` +
        `<path d="M19.5 9h-6a4.5 4.5 0 0 0-4.5 4.5V15" fill="none" stroke="${c}" stroke-width="1.8" stroke-linecap="round"/>` +
        `<path d="M19 14.5V18a2 2 0 0 1-2 2H6.5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2H10" fill="none" stroke="${c}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`
      );
    case "shop":
      return (
        `<path d="M4 9.5L5.5 4.5h13L20 9.5a2.6 2.6 0 0 1-2.6 2.5 2.6 2.6 0 0 1-2.4-1.5 2.6 2.6 0 0 1-2.6 1.5 2.6 2.6 0 0 1-2.4-1.5 2.6 2.6 0 0 1-2.6 1.5A2.6 2.6 0 0 1 4 9.5z" fill="none" stroke="${c}" stroke-width="1.7" stroke-linejoin="round"/>` +
        `<path d="M5.5 12v7.5h13V12M9.8 19.5v-4.5h4.4v4.5" fill="none" stroke="${c}" stroke-width="1.7" stroke-linejoin="round"/>`
      );
    case "star":
      return `<path d="M12 3.3l2.68 5.43 6 .87-4.34 4.23 1.02 5.97L12 17l-5.36 2.8 1.02-5.97-4.34-4.23 6-.87L12 3.3z" fill="none" stroke="${c}" stroke-width="1.8" stroke-linejoin="round"/>`;
    case "star-filled":
      return `<path d="M12 3.1l2.74 5.56 6.14.89-4.44 4.33 1.05 6.11L12 17.1l-5.49 2.89 1.05-6.11-4.44-4.33 6.14-.89L12 3.1z" fill="${c}"/>`;
    default:
      return "";
  }
}

const ICON_SRC_CACHE_MAX = 200;
/** @type {Map<string, string>} */
const ICON_SRC_CACHE = new Map();

function resolveIconSrc(name, color) {
  const cleanName = String(name || "").trim();
  if (!cleanName) return "";
  if (/^(?:\/|https?:\/\/|data:)/i.test(cleanName)) {
    return cleanName;
  }
  const cleanColor = escapeAttr(String(color || "").trim() || "#1F2329");
  const cacheKey = cleanName + "\0" + cleanColor;
  const cached = ICON_SRC_CACHE.get(cacheKey);
  if (cached !== undefined) return cached;
  const body = buildSvgBody(cleanName, cleanColor);
  if (!body) return "";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="48" height="48">${body}</svg>`;
  const dataUri = "data:image/svg+xml;base64," + toBase64Utf8(svg);
  if (ICON_SRC_CACHE.size >= ICON_SRC_CACHE_MAX) {
    const oldestKey = ICON_SRC_CACHE.keys().next().value;
    if (oldestKey !== undefined) ICON_SRC_CACHE.delete(oldestKey);
  }
  ICON_SRC_CACHE.set(cacheKey, dataUri);
  return dataUri;
}

Component({
  externalClasses: ["t-class"],
  properties: {
    name: {
      type: String,
      value: "",
    },
    size: {
      type: String,
      value: "32rpx",
    },
    color: {
      type: String,
      value: "#1F2329",
    },
    customStyle: {
      type: String,
      value: "",
    },
  },
  data: {
    src: "",
    sizeStyle: "32rpx",
  },
  observers: {
    "name, color, size"(name, color, size) {
      const src = resolveIconSrc(name, color);
      const sizeStyle = normalizeSize(size);
      if (src === this.data.src && sizeStyle === this.data.sizeStyle) return;
      this.setData({ src, sizeStyle });
    },
  },
  lifetimes: {
    attached() {
      if (this.data.src) return;
      const props = /** @type {any} */ (this.data);
      const src = resolveIconSrc(props.name, props.color);
      const sizeStyle = normalizeSize(props.size);
      if (src === this.data.src && sizeStyle === this.data.sizeStyle) return;
      this.setData({ src, sizeStyle });
    },
  },
  methods: {
    onClick(e) {
      this.triggerEvent("click", e && e.detail ? e.detail : {});
    },
  },
});
