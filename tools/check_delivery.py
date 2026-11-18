#!/usr/bin/env python3
"""离线静态校验，非Spring/MySQL/WXML编译器。"""
from pathlib import Path
import ast,json,re,subprocess,sys,xml.etree.ElementTree as ET
R=Path(__file__).resolve().parents[1]; results=[]
def check(name,fn):
 try:fn();results.append({'name':name,'result':'PASS'})
 except Exception as e:results.append({'name':name,'result':'FAIL','error':str(e)})
def files(ext):return [p for p in R.rglob('*'+ext)if not any(x in p.parts for x in ['.build','target','runtime-data'])]
for p in files('.json'):
 if 'results' in p.parts:continue
 check('JSON '+str(p.relative_to(R)),lambda p=p:json.loads(p.read_text()))
for p in R.glob('**/pom.xml'):check('XML '+str(p.relative_to(R)),lambda p=p:ET.parse(p))
for p in files('.js')+files('.cjs'):check('JS '+str(p.relative_to(R)),lambda p=p:subprocess.run(['node','--check',str(p)],check=True,capture_output=True,text=True))
for p in files('.py'):check('Python '+str(p.relative_to(R)),lambda p=p:ast.parse(p.read_text()))
for p in files('.wxml'):
 check('WXML XML-shape '+str(p.relative_to(R)),lambda p=p:ET.fromstring('<root xmlns:wx="urn:wx">'+p.read_text()+'</root>'))
api=json.loads((R/'docs/api/openapi.json').read_text());reg=json.loads((R/'docs/api/command-registry.json').read_text())
def paths():
 assert len(reg)==48
 assert len(api['paths'])==69
 for cmd in reg:assert '/api/commands/'+cmd in api['paths']
 assert 'get' in api['paths']['/api/order-media/{orderId}/{evidenceId}']
 for sid in range(15):assert len(list((R/'docs/sdd').glob(f'SDD-{sid:03}-*.md')))==1
check('48 commands / 69 paths / 15 SDD',paths)
fail=sum(x['result']=='FAIL'for x in results);result={'checks':results,'passed':len(results)-fail,'failed':fail,'limits':'JSON/XML/Node syntax and static links only. NOT actual WXML compiler or Maven/Spring/MySQL.'};(R/'verification/results/static-summary.json').write_text(json.dumps(result,ensure_ascii=False,indent=2));print(json.dumps({'passed':result['passed'],'failed':fail},ensure_ascii=False));[print(x)for x in results if x['result']=='FAIL'];sys.exit(1 if fail else 0)
