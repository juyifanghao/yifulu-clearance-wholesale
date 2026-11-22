#!/usr/bin/env python3
"""易富路混合 B2B（批发 + 清仓）一键本地演示启动器。

功能：
1. 若缺失编译产物（.build）自动运行 tools/verify.py；若缺失管理端静态产物（static/console）自动运行 tools/build_console.py。
2. 启动本地 JDK HttpServer 宿主（LocalServer）：
   STORE_BACKEND=file, LIVE_MODE=false, WECHAT_PAY_SIMULATOR_ENABLED=true,
   TEST_PAYMENTS_ENABLED=true, ALLOWED_CATEGORIES=GENERAL,HARDWARE,APPAREL,OFFICE,PACKAGING,EQUIPMENT,DISPLAY
3. 自动执行 tools/seed_demo.py 幂等灌入 7 大类目、3 类卖家、3 家直营自提门店、商品缩略图及样例交易。
4. 打印中文演示信息框（管理端 URL、微信开发者工具配置片段、各角色演示账号口令与提货码）。
5. 支持 --verify-only 自检模式：启动 -> 灌数 -> 校验看板/目录/缩略图/控制台 -> 干净停机并释放端口后退出 0。
"""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import sys
import time
from typing import Any
import unicodedata
import urllib.error
import urllib.request

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

ROOT = Path(__file__).resolve().parents[1]
ALLOWED_CATEGORIES = "GENERAL,HARDWARE,APPAREL,OFFICE,PACKAGING,EQUIPMENT,DISPLAY"


def ensure_backend_compiled() -> None:
    entry_class = ROOT / ".build" / "com" / "yifulu" / "market" / "app" / "LocalServer.class"
    if entry_class.is_file():
        return
    print("[1/4] 未检测到 .build 编译产物，正在调用 tools/verify.py 编译后端源码...")
    subprocess.run([sys.executable, str(ROOT / "tools" / "verify.py")], cwd=ROOT, check=True)


def ensure_console_built() -> None:
    console_index = ROOT / "market-app" / "src" / "main" / "resources" / "static" / "console" / "index.html"
    if console_index.is_file():
        return
    print("[2/4] 未检测到 static/console 前端产物，正在调用 tools/build_console.py 构建管理端...")
    cmd = [sys.executable, str(ROOT / "tools" / "build_console.py")]
    if (ROOT / "clients" / "admin-web" / "node_modules").is_dir():
        cmd.append("--skip-install")
    subprocess.run(cmd, cwd=ROOT, check=True)


def load_or_create_bootstrap(
    data_dir: Path,
    cli_admin_login: str | None,
    cli_admin_password: str | None,
) -> dict[str, str]:
    """在同一 data-dir 下持久化本地管理员密钥与自提签名密钥，保证重跑幂等且既有提货码不断裂。"""
    data_dir.mkdir(parents=True, exist_ok=True)
    bootstrap_file = data_dir / "demo-bootstrap.json"
    saved: dict[str, str] = {}
    if bootstrap_file.is_file():
        try:
            saved = json.loads(bootstrap_file.read_text(encoding="utf-8"))
        except Exception:
            saved = {}

    admin_login = (
        cli_admin_login
        or saved.get("adminLogin")
        or os.environ.get("BOOTSTRAP_ADMIN_LOGIN")
        or "market_admin"
    )
    admin_password = (
        cli_admin_password
        or saved.get("adminPassword")
        or os.environ.get("BOOTSTRAP_ADMIN_PASSWORD")
        or f"YfAdmin!{secrets.token_urlsafe(12)}"
    )
    if len(admin_password) < 12:
        raise SystemExit("管理员密码长度不能少于 12 位")

    pickup_secret = (
        saved.get("pickupSecret")
        or os.environ.get("PICKUP_SECRET")
        or secrets.token_hex(32)
    )
    if len(pickup_secret) < 32:
        pickup_secret = secrets.token_hex(32)

    doc = {
        "adminLogin": admin_login,
        "adminPassword": admin_password,
        "pickupSecret": pickup_secret,
    }
    bootstrap_file.write_text(json.dumps(doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return doc


def is_port_open(host: str, port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.settimeout(0.3)
        return sock.connect_ex((host, port)) == 0


def http_get_json(url: str, token: str | None = None) -> Any:
    headers = {"Accept": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(url, headers=headers, method="GET")
    with urllib.request.urlopen(req, timeout=10) as resp:
        raw = json.loads(resp.read().decode("utf-8"))
        return raw.get("data", raw) if isinstance(raw, dict) else raw


def http_get_bytes(url: str) -> tuple[int, str, bytes]:
    req = urllib.request.Request(url, method="GET")
    with urllib.request.urlopen(req, timeout=10) as resp:
        return resp.status, resp.headers.get("Content-Type", ""), resp.read()


def wait_for_server(proc: subprocess.Popen[Any], base_url: str, log_path: Path) -> None:
    for _ in range(180):
        if proc.poll() is not None:
            tail = log_path.read_text(encoding="utf-8", errors="replace")[-2000:] if log_path.is_file() else ""
            raise RuntimeError(f"LocalServer 进程提前退出 (code={proc.returncode}):\n{tail}")
        try:
            health = http_get_json(f"{base_url}/api/health")
            if isinstance(health, dict) and health.get("status") == "UP":
                return
        except Exception:
            time.sleep(0.15)
    raise RuntimeError(f"等待 {base_url}/api/health 就绪超时")


def stop_server(proc: subprocess.Popen[Any] | None, host: str, port: int) -> None:
    if proc is not None and proc.poll() is None:
        proc.terminate()
        try:
            proc.wait(timeout=8)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait(timeout=5)
    for _ in range(40):
        if not is_port_open(host, port):
            return
        time.sleep(0.1)


def verify_seeded_state(base_url: str, admin_login: str, admin_password: str, seed_doc: dict[str, Any]) -> dict[str, Any]:
    health = http_get_json(f"{base_url}/api/health")
    assert health.get("liveMode") is False, f"expected liveMode=false, got {health}"
    assert health.get("wechatPaySimulator") is True, f"expected wechatPaySimulator=true, got {health}"
    assert health.get("wechatPayMode") == "SIMULATOR", f"expected SIMULATOR, got {health}"

    html_status, html_ct, html_bytes = http_get_bytes(f"{base_url}/console/")
    assert html_status == 200 and "text/html" in html_ct and len(html_bytes) > 50, "/console/ 未正常返回 HTML"

    categories = http_get_json(f"{base_url}/api/categories")
    cat_codes = {c["code"] for c in categories}
    expected_codes = set(ALLOWED_CATEGORIES.split(","))
    assert expected_codes.issubset(cat_codes), f"类目缺失: {expected_codes - cat_codes}"

    clearance = http_get_json(f"{base_url}/api/catalog?scene=CLEARANCE")
    wholesale = http_get_json(f"{base_url}/api/catalog?scene=WHOLESALE")
    c_items = clearance.get("items", [])
    w_items = wholesale.get("items", [])
    assert len(c_items) >= 4, f"清仓在售不足 4 个: {len(c_items)}"
    assert len(w_items) >= 8, f"批发在售不足 8 个: {len(w_items)}"

    # 校验 240x240 产品缩略图真实可读且非 1x1 占位图
    first_w = w_items[0]
    first_img = first_w["images"][0]
    img_status, img_ct, img_bytes = http_get_bytes(f"{base_url}/api/media/{first_w['id']}/{first_img}")
    assert img_status == 200 and "image/png" in img_ct and img_bytes.startswith(b"\x89PNG"), "商品缩略图读取失败"
    assert len(img_bytes) > 300, f"商品缩略图疑似过小 ({len(img_bytes)} bytes)"

    # 校验多规格 SPU 兄弟 SKU 与自营 3 家门店自提点
    cup_item = next((x for x in w_items if x.get("spuId") == "spu-pp-cup"), None)
    assert cup_item is not None, "未找到多规格注塑杯商品"
    cup_detail = http_get_json(f"{base_url}/api/catalog/{cup_item['id']}")
    assert len(cup_detail.get("siblingSkus", [])) >= 2, "多规格商品未返回 siblingSkus"

    self_item = next((x for x in w_items if x.get("sellerType") == "SELF_OPERATED"), None)
    assert self_item is not None, "未找到 SELF_OPERATED 自营商品"
    self_shop = http_get_json(f"{base_url}/api/shops/{self_item['merchantId']}")
    assert len(self_shop.get("pickupPoints", [])) >= 3, f"自营门店自提点不足 3 个: {self_shop}"

    # 校验平台与自营商家看板指标 > 0
    login_req = urllib.request.Request(
        f"{base_url}/api/auth/login",
        data=json.dumps({"login": admin_login, "password": admin_password}).encode("utf-8"),
        headers={"Content-Type": "application/json", "Accept": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(login_req, timeout=10) as resp:
        admin_token = json.loads(resp.read().decode("utf-8"))["data"]["token"]

    platform_dash = http_get_json(f"{base_url}/api/dashboard?scope=platform&window=30d", token=admin_token)
    assert int(platform_dash.get("activeMerchants", 0)) >= 3, f"活跃商家数异常: {platform_dash}"
    assert int(platform_dash.get("paidOrders", 0)) >= 3, f"已付订单数异常: {platform_dash}"
    assert int(platform_dash.get("paidGmvCents", 0)) > 0, f"GMV 异常: {platform_dash}"

    return {
        "categories": len(cat_codes),
        "clearanceListings": len(c_items),
        "wholesaleListings": len(w_items),
        "selfPickupPoints": len(self_shop.get("pickupPoints", [])),
        "paidOrders": platform_dash.get("paidOrders"),
        "paidGmvCents": platform_dash.get("paidGmvCents"),
        "thumbnailBytes": len(img_bytes),
        "readyPickupCode": seed_doc.get("samples", {}).get("readyPickupCode", ""),
    }


def _pad_cjk(text: str, target_width: int) -> str:
    width = sum(2 if unicodedata.east_asian_width(ch) in ("W", "F") else 1 for ch in text)
    return text + " " * max(1, target_width - width)


def print_demo_banner(host: str, port: int, data_dir: Path, cred_path: Path, seed_doc: dict[str, Any]) -> None:
    display_host = "127.0.0.1" if host in ("0.0.0.0", "::") else host
    base_url = f"http://{display_host}:{port}"
    samples = seed_doc.get("samples", {})
    border = "═" * 92
    thin = "─" * 92
    print()
    print(f"╔{border}╗")
    print(f"║  易富路混合 B2B（批发 + 清仓）本地演示环境已就绪（非生产模式 · 模拟微信支付不扣款）        ║")
    print(f"╠{border}╣")
    print(f"║  【一、电脑浏览器打开管理端 / 商家工作台】                                                 ║")
    print(f"║    平台/审核/财务端 : {base_url}/console/")
    print(f"║    商家工作台直达   : {base_url}/console/#merchant")
    print(f"║    分步演示剧本手册 : docs/演示手册-混合B2B双板块.md                                       ║")
    print(f"╠{thin}╣")
    print(f"║  【二、微信开发者工具（买家小程序 clients/mini-program）本地联调配置】                     ║")
    print(f"║    1) 导入目录 clients/mini-program（测试号/游客模式均可），右上角「详情 -> 本地设置」     ║")
    print(f"║       勾选「不校验合法域名、web-view（业务域名）、TLS 版本以及 HTTPS 证书」。              ║")
    print(f"║    2) 仅在本地演示机临时修改 clients/mini-program/config.js（切勿 git commit 提交）：      ║")
    print(f'║       module.exports = {{ apiBase: "{base_url}", allowDevelopmentPassword: true }};')
    print(f"╠{thin}╣")
    print(f"║  【三、全角色演示账号口令（运行期生成，亦保存在 {cred_path.name}）】")
    header = f"║  {_pad_cjk('角色说明', 38)}{_pad_cjk('登录账号', 21)}{_pad_cjk('登录密码', 26)}登录端"
    print(header)
    for acc in seed_doc.get("accounts", []):
        role_col = _pad_cjk(str(acc["label"]), 38)
        login_col = _pad_cjk(str(acc["login"]), 21)
        pwd_col = _pad_cjk(str(acc["password"]), 26)
        print(f"║  {role_col}{login_col}{pwd_col}{acc['workspace']}")
    print(f"╠{thin}╣")
    print(f"║  【四、立即可演示的预置业务亮点】                                                          ║")
    print(f"║    • 待回复清仓询盘单 : {samples.get('pendingInquiryId', '-')}")
    print(f"║    • 待发货批发快递单 : {samples.get('paidPendingShipOrderId', '-')}")
    print(
        f"║    • 二号直营店待自提 : 订单 {samples.get('readyPickupOrderId', '-')} | 8位提货码: {samples.get('readyPickupCode') or '已核销'}"
    )
    print(
        f"║    • 待审售后退款申请 : 售后单 {samples.get('openAfterSalesId', '-')}（对应已完成订单 {samples.get('completedOrderId', '-')}）"
    )
    print(f"║    • 本地数据目录     : {data_dir}")
    print(f"╚{border}╝")
    print()


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="一键启动并初始化易富路混合 B2B 本地演示环境")
    parser.add_argument(
        "--host",
        default=os.environ.get("BIND_HOST", "127.0.0.1"),
        help="监听地址（默认 127.0.0.1）",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=int(os.environ.get("PORT", "8080")),
        help="监听端口（默认 8080）",
    )
    parser.add_argument(
        "--data-dir",
        default=os.environ.get("DATA_DIR", str(ROOT / "runtime-data" / "demo")),
        help="本地文件存储目录（默认 runtime-data/demo）",
    )
    parser.add_argument(
        "--admin-login",
        default="",
        help="可选：指定平台管理员账号名（首次初始化生效，后续沿用 data-dir 记录）",
    )
    parser.add_argument(
        "--admin-password",
        default="",
        help="可选：指定平台管理员密码（不少于 12 位）",
    )
    parser.add_argument(
        "--verify-only",
        action="store_true",
        help="自动启动、执行种子脚本、核验看板与商品计数 > 0 后自动关闭进程并退出 0",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    data_dir = Path(args.data_dir).resolve()
    host = args.host
    port = int(args.port)

    if is_port_open(host, port):
        raise SystemExit(
            f"端口 {host}:{port} 已被占用。请先停止旧实例，或通过 --port 指定空闲端口（同一 data-dir 仅允许单实例运行）。"
        )

    ensure_backend_compiled()
    ensure_console_built()

    bootstrap = load_or_create_bootstrap(
        data_dir,
        args.admin_login or None,
        args.admin_password or None,
    )
    cred_path = data_dir / "demo-accounts.json"
    log_path = data_dir / "demo-server.log"

    env = {
        **os.environ,
        "BIND_HOST": host,
        "PORT": str(port),
        "DATA_DIR": str(data_dir),
        "STORE_BACKEND": "file",
        "LIVE_MODE": "false",
        "WECHAT_PAY_SIMULATOR_ENABLED": "true",
        "WECHAT_PAY_ENABLED": "false",
        "TEST_PAYMENTS_ENABLED": "true",
        "BANK_TRANSFER_ENABLED": "false",
        "ALLOWED_CATEGORIES": ALLOWED_CATEGORIES,
        "PICKUP_SECRET": bootstrap["pickupSecret"],
        "BOOTSTRAP_ADMIN_LOGIN": bootstrap["adminLogin"],
        "BOOTSTRAP_ADMIN_PASSWORD": bootstrap["adminPassword"],
        # 清空可能冲突的真实微信商户环境变量，确保演示模拟器稳定启动
        "WECHAT_PAY_ACCOUNTS_FILE": "",
        "WECHAT_MCH_ID": "",
        "WECHAT_MERCHANT_SERIAL": "",
        "WECHAT_PRIVATE_KEY_FILE": "",
        "WECHAT_API_V3_KEY": "",
        "WX_MERCHANT_API_V3_KEY": "",
        "FUNDS_APPROVAL_REF": "",
    }

    connect_host = "127.0.0.1" if host in ("0.0.0.0", "::") else host
    base_url = f"http://{connect_host}:{port}"

    proc: subprocess.Popen[Any] | None = None
    log_handle = log_path.open("a", encoding="utf-8")
    try:
        print(f"[3/4] 正在启动 LocalServer ({base_url}, data_dir={data_dir})...")
        proc = subprocess.Popen(
            [
                "java",
                "-Dfile.encoding=UTF-8",
                "-Dsun.stdout.encoding=UTF-8",
                "-Dsun.stderr.encoding=UTF-8",
                "-cp",
                str(ROOT / ".build"),
                "com.yifulu.market.app.LocalServer",
            ],
            cwd=ROOT,
            env=env,
            stdout=log_handle,
            stderr=subprocess.STDOUT,
        )
        wait_for_server(proc, base_url, log_path)

        print("[4/4] 正在运行 tools/seed_demo.py 幂等同步混合 B2B 演示数据...")
        subprocess.run(
            [
                sys.executable,
                str(ROOT / "tools" / "seed_demo.py"),
                "--base-url",
                base_url,
                "--admin-login",
                bootstrap["adminLogin"],
                "--admin-password",
                bootstrap["adminPassword"],
                "--credentials-out",
                str(cred_path),
                "--quiet",
            ],
            cwd=ROOT,
            check=True,
        )
        seed_doc = json.loads(cred_path.read_text(encoding="utf-8"))
        print_demo_banner(host, port, data_dir, cred_path, seed_doc)

        if args.verify_only:
            verified = verify_seeded_state(
                base_url,
                bootstrap["adminLogin"],
                bootstrap["adminPassword"],
                seed_doc,
            )
            print("VERIFY_OK", json.dumps(verified, ensure_ascii=False))
            return 0

        print("服务持续运行中（日志位于 demo-server.log）。按 Ctrl+C 安全停止演示服务...")
        while True:
            if proc.poll() is not None:
                raise RuntimeError(f"LocalServer 意外退出，返回码 {proc.returncode}")
            time.sleep(1.0)
    except KeyboardInterrupt:
        print("\n收到中断信号，正在安全停止 LocalServer...")
        return 0
    finally:
        stop_server(proc, connect_host, port)
        log_handle.close()


if __name__ == "__main__":
    raise SystemExit(main())
