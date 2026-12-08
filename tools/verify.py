#!/usr/bin/env python3
"""真实 JDK 行为验证；不下载依赖，不创建 Spring/JUnit 伪桩。"""
from pathlib import Path
import datetime,subprocess,sys,json,time
if hasattr(sys.stdout,'reconfigure'):sys.stdout.reconfigure(encoding='utf-8',errors='replace')
if hasattr(sys.stderr,'reconfigure'):sys.stderr.reconfigure(encoding='utf-8',errors='replace')
ROOT=Path(__file__).resolve().parents[1]
def _git(*args):
    try: return subprocess.run(['git',*args],cwd=ROOT,text=True,encoding='utf-8',errors='replace',stdout=subprocess.PIPE,stderr=subprocess.DEVNULL).stdout.strip()
    except Exception: return ''
started_at=datetime.datetime.now(datetime.timezone.utc).isoformat()
BUILD=ROOT/'.build'; BUILD.mkdir(exist_ok=True)
LOG=ROOT/'verification/results';LOG.mkdir(parents=True,exist_ok=True)
sources=sorted(str(p) for p in ROOT.glob('market-*/src/main/java/**/*.java') if '/app/spring/' not in p.as_posix() and '/infrastructure/mybatis/' not in p.as_posix())
tests=sorted(str(p) for p in (ROOT/'verification/java').rglob('*.java'))
arg=BUILD/'sources.txt';arg.write_text('\n'.join('"'+p.replace('\\','/')+'"' for p in sources+tests),encoding='utf-8')
start=time.time()
cmd=['javac','-J-Dfile.encoding=UTF-8','-J-Dsun.stdout.encoding=UTF-8','-J-Dsun.stderr.encoding=UTF-8','--release','17','-encoding','UTF-8','-d',str(BUILD),'@'+str(arg)]
r=subprocess.run(cmd,cwd=ROOT,text=True,encoding='utf-8',errors='replace',stdout=subprocess.PIPE,stderr=subprocess.STDOUT)
(LOG/'javac.log').write_text(r.stdout,encoding='utf-8')
print(f'JDK source compile: {len(sources)} production + {len(tests)} verification files; exit={r.returncode}')
if r.returncode: print(r.stdout);sys.exit(r.returncode)

schema=subprocess.run(['java','-Dfile.encoding=UTF-8','-Dsun.stdout.encoding=UTF-8','-Dsun.stderr.encoding=UTF-8','-cp',str(BUILD),'com.yifulu.market.verification.ApiSchemaExporter'],cwd=ROOT,text=True,encoding='utf-8',errors='replace',stdout=subprocess.PIPE,stderr=subprocess.STDOUT)
(LOG/'openapi-export.log').write_text(schema.stdout,encoding='utf-8')
print(schema.stdout.strip())
if schema.returncode:sys.exit(schema.returncode)
generated=subprocess.run([sys.executable,str(ROOT/'tools/generate_client_contracts.py')],cwd=ROOT,text=True,encoding='utf-8',errors='replace',stdout=subprocess.PIPE,stderr=subprocess.STDOUT)
print(generated.stdout.strip())
if generated.returncode:sys.exit(generated.returncode)
docs_gate=subprocess.run([sys.executable,str(ROOT/'tools/check_api_docs.py')],cwd=ROOT,text=True,encoding='utf-8',errors='replace',stdout=subprocess.PIPE,stderr=subprocess.STDOUT)
(LOG/'api-docs-gate.log').write_text(docs_gate.stdout,encoding='utf-8')
print(docs_gate.stdout.strip())
if docs_gate.returncode:
    if 'ModuleNotFoundError' in docs_gate.stdout:
        print('Hint: install API doc gate dependencies via `python -m pip install -r tools/requirements.txt`',file=sys.stderr)
    sys.exit(docs_gate.returncode)

combined=[];exit_code=0;suites={}
for suite,name in [('CoreVerification','core'),('WechatVerification','wechat'),('Round4TradeAuthVerification','round4-trade-auth')]:
    r=subprocess.run(['java','-Dfile.encoding=UTF-8','-Dsun.stdout.encoding=UTF-8','-Dsun.stderr.encoding=UTF-8','-ea','-cp',str(BUILD),'com.yifulu.market.verification.'+suite],cwd=ROOT,text=True,encoding='utf-8',errors='replace',stdout=subprocess.PIPE,stderr=subprocess.STDOUT)
    (LOG/(name+'-verification.log')).write_text(r.stdout,encoding='utf-8');print(r.stdout)
    suites[name]={'passed':sum(x.startswith('PASS ') for x in r.stdout.splitlines()),'failed':sum(x.startswith('FAIL ') for x in r.stdout.splitlines()),'exit_code':r.returncode}
    combined.extend(r.stdout.splitlines());exit_code=exit_code or r.returncode
status={'java_release':17,'production_sources_compiled':len(sources),'verification_sources_compiled':len(tests),'excluded':'market-app/app/spring (real Maven dependencies not available locally)','passed':sum(x.startswith('PASS ') for x in combined),'failed':sum(x.startswith('FAIL ') for x in combined),'exit_code':exit_code,'suites':suites,'seconds':round(time.time()-start,2),'commit':_git('rev-parse','HEAD'),'dirty':bool(_git('status','--porcelain')),'startedAt':started_at,'finishedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'test_storage':'MemoryUnitOfWork; FileUnitOfWork restart. WeChat crypto uses generated test keys and fake Wire, NOT live provider. NOT MySQL.'}
(LOG/'core-summary.json').write_text(json.dumps(status,ensure_ascii=False,indent=2),encoding='utf-8');sys.exit(exit_code)
