"""黑盒场景内置确定性媒体夹具与相对时间变量构造器。"""
from __future__ import annotations

import base64
import datetime as dt

# 最小合法 1x1 像素透明 PNG（与 tools/http_acceptance.py 保持一致）
PNG_1X1_BASE64 = (
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jF1kAAAAASUVORK5CYII="
)

# 最小合法 PDF 文档（用于发票与红字发票 PDF 上传）
PDF_MINIMAL_BASE64 = base64.b64encode(
    b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n"
).decode("ascii")


def build_builtin_context() -> dict[str, object]:
    """构造单次场景执行可用的只读内置变量上下文。"""
    now = dt.datetime.now(dt.timezone.utc).replace(microsecond=0)

    def fmt(value: dt.datetime) -> str:
        return value.isoformat().replace("+00:00", "Z")

    return {
        "fixtures": {
            "pngBase64": PNG_1X1_BASE64,
            "pdfBase64": PDF_MINIMAL_BASE64,
        },
        "time": {
            "now": fmt(now),
            "minus1m": fmt(now - dt.timedelta(minutes=1)),
            "plus1h": fmt(now + dt.timedelta(hours=1)),
            "plus2d": fmt(now + dt.timedelta(days=2)),
            "plus7d": fmt(now + dt.timedelta(days=7)),
        },
    }
