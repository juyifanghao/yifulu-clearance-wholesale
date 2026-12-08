#!/usr/bin/env python3
"""纯标准库黑盒 HTTP 客户端与可序列化动作步骤定义。"""

from __future__ import annotations

import http.client
import json
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from typing import Any, Optional


@dataclass
class HttpResult:
    """一次 HTTP 请求的结构化观测结果。"""

    status: int
    data: Any
    envelope: dict[str, Any]
    raw_text: str
    error_code: Optional[str] = None
    tx_outcome: Optional[str] = None
    replayed: Optional[bool] = None

    @property
    def ok(self) -> bool:
        return 200 <= self.status < 300


class HttpRead500Error(RuntimeError):
    """全局只读快照接口返回 5xx（含连接崩溃 599）时抛出，便于统一转为 INV-1-NO-500 并触发缩减。"""

    def __init__(self, path: str, status: int, error_code: Optional[str], raw_text: str) -> None:
        super().__init__(f"只读查询接口异常 GET {path} -> HTTP {status} ({error_code}): {raw_text}")
        self.path = path
        self.status = status
        self.error_code = error_code
        self.raw_text = raw_text


@dataclass
class ActionStep:
    """单步可复现、可缩减的随机测试动作记录。"""

    index: int
    kind: str
    category: str  # "positive" 或 "adversarial"
    actor: str
    method: str
    path: str
    payload: Optional[dict[str, Any]] = None
    idempotency_key: Optional[str] = None
    headers: dict[str, str] = field(default_factory=dict)
    target_kind: Optional[str] = None
    target_id: Optional[str] = None
    meta: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "index": self.index,
            "kind": self.kind,
            "category": self.category,
            "actor": self.actor,
            "method": self.method,
            "path": self.path,
            "payload": self.payload,
            "idempotency_key": self.idempotency_key,
            "headers": self.headers,
            "target_kind": self.target_kind,
            "target_id": self.target_id,
            "meta": self.meta,
        }

    @classmethod
    def from_dict(cls, raw: dict[str, Any]) -> "ActionStep":
        return cls(
            index=int(raw.get("index", 0)),
            kind=str(raw["kind"]),
            category=str(raw.get("category", "positive")),
            actor=str(raw["actor"]),
            method=str(raw["method"]),
            path=str(raw["path"]),
            payload=raw.get("payload"),
            idempotency_key=raw.get("idempotency_key"),
            headers=dict(raw.get("headers") or {}),
            target_kind=raw.get("target_kind"),
            target_id=raw.get("target_id"),
            meta=dict(raw.get("meta") or {}),
        )


class HttpClient:
    """基于 urllib.request 的无依赖黑盒 HTTP 客户端。"""

    def __init__(self, base_url: str, timeout: float = 12.0) -> None:
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout

    def request(
        self,
        method: str,
        path: str,
        payload: Optional[dict[str, Any]] = None,
        token: Optional[str] = None,
        idempotency_key: Optional[str] = None,
        extra_headers: Optional[dict[str, str]] = None,
    ) -> HttpResult:
        headers: dict[str, str] = {"Accept": "application/json"}
        if extra_headers:
            headers.update(extra_headers)
        if token:
            headers["Authorization"] = f"Bearer {token}"
        if idempotency_key:
            headers["Idempotency-Key"] = idempotency_key

        body_bytes: Optional[bytes] = None
        if payload is not None:
            headers["Content-Type"] = "application/json"
            body_bytes = json.dumps(payload, ensure_ascii=False).encode("utf-8")

        req = urllib.request.Request(
            self.base_url + path,
            data=body_bytes,
            headers=headers,
            method=method,
        )
        max_attempts = 2 if method == "GET" else 1
        status = 599
        raw_bytes = b""
        for attempt in range(max_attempts):
            try:
                with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                    status = resp.status
                    raw_bytes = resp.read()
                break
            except urllib.error.HTTPError as err:
                status = err.code
                raw_bytes = err.read()
                break
            except (ConnectionResetError, http.client.RemoteDisconnected, urllib.error.URLError) as err:
                err_str = str(err)
                is_transient_reset = (
                    isinstance(err, (ConnectionResetError, http.client.RemoteDisconnected))
                    or "10054" in err_str
                    or "RemoteDisconnected" in err_str
                )
                if attempt + 1 < max_attempts and is_transient_reset:
                    time.sleep(0.05)
                    continue
                return HttpResult(
                    status=599,
                    data={"transportError": err_str},
                    envelope={"transportError": err_str},
                    raw_text=err_str,
                    error_code="TRANSPORT_ERROR",
                )
            except Exception as err:
                return HttpResult(
                    status=599,
                    data={"transportError": str(err)},
                    envelope={"transportError": str(err)},
                    raw_text=str(err),
                    error_code="TRANSPORT_ERROR",
                )

        raw_text = raw_bytes.decode("utf-8", errors="replace")
        envelope: dict[str, Any] = {}
        data: Any = raw_text
        error_code: Optional[str] = None
        tx_outcome: Optional[str] = None
        replayed: Optional[bool] = None
        try:
            parsed = json.loads(raw_text) if raw_text else {}
            if isinstance(parsed, dict):
                envelope = parsed
                data = parsed.get("data", parsed)
                if isinstance(parsed.get("code"), str):
                    error_code = parsed["code"]
                elif isinstance(data, dict) and isinstance(data.get("code"), str):
                    error_code = data["code"]
                if isinstance(parsed.get("txOutcome"), str):
                    tx_outcome = parsed["txOutcome"]
                if isinstance(parsed.get("replayed"), bool):
                    replayed = parsed["replayed"]
            else:
                data = parsed
        except Exception:
            data = raw_text

        return HttpResult(
            status=status,
            data=data,
            envelope=envelope,
            raw_text=raw_text[:2000],
            error_code=error_code,
            tx_outcome=tx_outcome,
            replayed=replayed,
        )

    def command(
        self,
        name: str,
        payload: dict[str, Any],
        token: str,
        idempotency_key: str,
        extra_headers: Optional[dict[str, str]] = None,
    ) -> HttpResult:
        return self.request(
            "POST",
            f"/api/commands/{name}",
            payload=payload,
            token=token,
            idempotency_key=idempotency_key,
            extra_headers=extra_headers,
        )

    def query_all(
        self,
        view: str,
        token: str,
        scope: str = "platform",
        merchant_id: Optional[str] = None,
        supplier_id: Optional[str] = None,
        state: Optional[str] = None,
        max_pages: int = 200,
    ) -> list[dict[str, Any]]:
        """自动沿 nextCursor 翻页读取完整视图快照，避免分页截断导致漏检。"""
        items: list[dict[str, Any]] = []
        cursor: Optional[str] = None
        for _ in range(max_pages):
            params: dict[str, str] = {"view": view, "scope": scope}
            if merchant_id:
                params["merchantId"] = merchant_id
            if supplier_id:
                params["supplierId"] = supplier_id
            if state:
                params["state"] = state
            if cursor:
                params["cursor"] = cursor
            path = "/api/query?" + urllib.parse.urlencode(params)
            res = self.request("GET", path, token=token)
            if res.status >= 500:
                raise HttpRead500Error(path=path, status=res.status, error_code=res.error_code, raw_text=res.raw_text[:300])
            if not res.ok:
                raise RuntimeError(
                    f"查询视图失败 GET {path} -> HTTP {res.status} ({res.error_code}): {res.raw_text[:300]}"
                )
            page_items = res.data.get("items", []) if isinstance(res.data, dict) else []
            items.extend(page_items)
            cursor = res.data.get("nextCursor") if isinstance(res.data, dict) else None
            if not cursor:
                break
        if cursor:
            raise RuntimeError(
                f"查询视图分页超出上限 max_pages={max_pages}（游标未耗尽，禁止静默截断）: "
                f"view={view}, scope={scope}, collected={len(items)}"
            )
        return items

    def get_resource(self, kind: str, resource_id: str, token: str) -> HttpResult:
        return self.request("GET", f"/api/resources/{kind}/{urllib.parse.quote(resource_id, safe='')}", token=token)
