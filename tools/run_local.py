#!/usr/bin/env python3
"""JDK17+ 本地宿主，与 Spring 使用同一领域/Case/路由。默认不连接真实资金。"""
from pathlib import Path
import subprocess,sys,os
r=Path(__file__).resolve().parents[1]
if not (r/'.build/com/yifulu/market/app/LocalServer.class').exists():
    subprocess.run([sys.executable,str(r/'tools/verify.py')],check=True,cwd=r)
required=['PICKUP_SECRET','BOOTSTRAP_ADMIN_LOGIN','BOOTSTRAP_ADMIN_PASSWORD']
missing=[x for x in required if not os.environ.get(x)]
if missing: raise SystemExit('Set environment variables first: '+', '.join(missing)+'; see README')
subprocess.run(['java','-Dfile.encoding=UTF-8','-Dsun.stdout.encoding=UTF-8','-Dsun.stderr.encoding=UTF-8','-cp',str(r/'.build'),'com.yifulu.market.app.LocalServer'],check=True,cwd=r)
