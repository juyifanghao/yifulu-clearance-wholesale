#!/usr/bin/env python3
"""实际 HTTP + Spring Boot (MySQL V2) 进程重启验收，绝不请求真实微信。
运行：python tools/http_acceptance.py --spawn
需提供专用 *_test MySQL 连接（MYSQL_TEST_URL/JDBC_URL、MYSQL_TEST_USER/DB_USER、MYSQL_TEST_PASSWORD/DB_PASSWORD）。
外部生产服务器验收请使用人工 UAT 清单，避免本脚本对业务库写入测试商家。
"""
from pathlib import Path
import argparse,base64,json,os,secrets,socket,subprocess,sys,tempfile,time,urllib.request,urllib.error,uuid,shutil,datetime as dt
if hasattr(sys.stdout,'reconfigure'):sys.stdout.reconfigure(encoding='utf-8',errors='replace')
if hasattr(sys.stderr,'reconfigure'):sys.stderr.reconfigure(encoding='utf-8',errors='replace')
ROOT=Path(__file__).resolve().parents[1];RESULTS=ROOT/'verification/results';RESULTS.mkdir(exist_ok=True)
def _git(*args):
    try: return subprocess.run(['git',*args],cwd=ROOT,text=True,encoding='utf-8',errors='replace',stdout=subprocess.PIPE,stderr=subprocess.DEVNULL).stdout.strip()
    except Exception: return ''
PNG='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jF1kAAAAASUVORK5CYII='
def _find_fat_jar():
 target=ROOT/'market-app'/'target'
 if not target.is_dir():return None
 jars=sorted(p for p in target.glob('market-app-*.jar') if not p.name.endswith('.original') and p.is_file())
 return jars[-1] if jars else None
def _resolve_mvn():
 for cand in ('mvn.cmd','mvn'):
  found=shutil.which(cand)
  if found:return found
 raise SystemExit('Maven (mvn) not found in PATH; install Maven or build market-app fat-jar first.')
class TestServer:
 def __init__(self,jar_path,jdbc_url,db_user,db_password,extra_env=None):
  self.jar=jar_path;self.path=Path(tempfile.mkdtemp(prefix='yifulu-http-'));self.log=(self.path/'server.log').open('w',encoding='utf-8');s=socket.socket();s.bind(('127.0.0.1',0));self.port=s.getsockname()[1];s.close();self.base=f'http://127.0.0.1:{self.port}';self.password=secrets.token_urlsafe(24)
  self.web=self.path/'web';(self.web/'console'/'assets').mkdir(parents=True);(self.web/'console'/'index.html').write_text('<!doctype html><div id="root" data-fixture="console"></div>',encoding='utf-8');(self.web/'console'/'assets'/'app.js').write_text('void 0;',encoding='utf-8');(self.web/'console'/'assets'/'photo.jpg').write_bytes(b'\xff\xd8\xff\xd9')
  self.env={**os.environ,'PORT':str(self.port),'SERVER_ADDRESS':'127.0.0.1','STORE_BACKEND':'mysql-v2','JDBC_URL':jdbc_url,'DB_USER':db_user,'DB_PASSWORD':db_password,'DATA_DIR':str(self.path/'data'),'DISK_MIN_FREE_BYTES':'1024','PICKUP_SECRET':secrets.token_hex(32),'BOOTSTRAP_ADMIN_LOGIN':'test_admin','BOOTSTRAP_ADMIN_PASSWORD':self.password,'LIVE_MODE':'false','TEST_PAYMENTS_ENABLED':'true','BANK_TRANSFER_ENABLED':'true','WECHAT_PAY_ENABLED':'false','WECHAT_PAY_SIMULATOR_ENABLED':'false','WECHAT_MCH_ID':'','WECHAT_PAY_ACCOUNTS_FILE':'','FUNDS_APPROVAL_REF':'','WECHAT_APP_ID':'','WECHAT_APP_SECRET':''}
  if extra_env:self.env.update(extra_env)
  self.process=None
 def start(self):
  self.process=subprocess.Popen(['java','-Dfile.encoding=UTF-8','-Dsun.stdout.encoding=UTF-8','-Dsun.stderr.encoding=UTF-8','-jar',str(self.jar),f'--server.address=127.0.0.1',f'--server.port={self.port}',f'--spring.web.resources.static-locations={self.web.as_uri()}/'],cwd=ROOT,env=self.env,stdout=self.log,stderr=subprocess.STDOUT)
  for _ in range(300):
   if self.process.poll() is not None:raise RuntimeError('Server failed to start; '+(self.path/'server.log').read_text(encoding='utf-8',errors='replace')[-2000:])
   try:urllib.request.urlopen(self.base+'/api/health',timeout=1);return
   except Exception:time.sleep(.2)
  raise RuntimeError('Server health did not become ready')
 def stop(self):
  if self.process and self.process.poll() is None:
   self.process.terminate()
   try:self.process.wait(timeout=8)
   except subprocess.TimeoutExpired:self.process.kill();self.process.wait()
 def close(self):
  self.stop();self.log.close();shutil.rmtree(self.path)
def run():
 started_at=dt.datetime.now(dt.timezone.utc).isoformat()
 parser=argparse.ArgumentParser();parser.add_argument('--spawn',action='store_true',required=True);parser.parse_args()
 jar=_find_fat_jar()
 if jar is None:
  subprocess.run([_resolve_mvn(),'-B','-ntp','package'],check=True,cwd=ROOT)
  jar=_find_fat_jar()
  if jar is None:raise SystemExit('Failed to locate packaged market-app fat-jar under market-app/target/')
 jdbc_url=os.environ.get('MYSQL_TEST_URL') or os.environ.get('JDBC_URL','')
 db_user=os.environ.get('MYSQL_TEST_USER') or os.environ.get('DB_USER','')
 db_password=os.environ.get('MYSQL_TEST_PASSWORD') if 'MYSQL_TEST_PASSWORD' in os.environ else os.environ.get('DB_PASSWORD','')
 if '_test' not in jdbc_url or not db_user:
  raise SystemExit('Set MYSQL_TEST_URL (pointing to an isolated *_test database) and MYSQL_TEST_USER/MYSQL_TEST_PASSWORD')
 server=TestServer(jar,jdbc_url,db_user,db_password);checks=[];process_restart=False
 def record(name,condition=True):
  assert condition,name;checks.append({'id':f'H{len(checks)+1:03}','name':name,'result':'PASS'});print('PASS',checks[-1]['id'],name)
 def request(method,path,data=None,token=None,key=None,expected=200,headers=None):
  h={'Accept':'application/json',**(headers or {})}
  if token:h['Authorization']='Bearer '+token
  if key:h['Idempotency-Key']=key
  raw=None
  if data is not None:h['Content-Type']='application/json';raw=json.dumps(data,ensure_ascii=False).encode('utf-8')
  req=urllib.request.Request(server.base+path,data=raw,headers=h,method=method)
  try:
   with urllib.request.urlopen(req,timeout=12)as response:status=response.status;body=response.read()
  except urllib.error.HTTPError as e:status=e.code;body=e.read()
  if status!=expected:raise AssertionError(f'{method} {path}: expected {expected}, actual {status}: {body[:800].decode(errors="replace")}')
  try:value=json.loads(body)
  except Exception:return body
  return value.get('data',value)
 def cmd(name,payload,token,key=None,expected=200):return request('POST','/api/commands/'+name,payload,token,key or uuid.uuid4().hex,expected)
 def place_payload(preview,selections,dlv,pickup_point_id=None,disclosure_ack=None):
  p={'selections':selections,'delivery':dlv,'expectedTotalCents':preview['totalCents'],'expectedPreviewId':preview['id']}
  if pickup_point_id is not None:p['pickupPointId']=pickup_point_id
  if disclosure_ack is not None:p['disclosureAcknowledged']=disclosure_ack
  return p
 def evidence(token,purpose):return cmd('evidence.upload',{'mediaType':'image/png','base64':PNG,'purpose':purpose},token)['id']
 def query(kind,token,scope='buyer',merchantId='',state=''):
  from urllib.parse import urlencode
  return request('GET','/api/query?'+urlencode({'view':kind,'scope':scope,'merchantId':merchantId,'state':state}),token=token)
 try:
  server.start();h=request('GET','/api/health');record('真实本地 HTTP 宿主启动，明确为非生产模式且默认关闭模拟器',not h['liveMode'] and h['testPayments'] and not h['wechatPayments'] and not h['wechatPaySimulator'] and h['wechatPayMode']=='DISABLED')
  record('health 明确暴露微信发货同步与物流适配器默认未配置 fail-closed',h['wechatShippingUpload']==False and h['logisticsTrackingProvider']=='NONE' and h['waybillProvider']=='NONE')
  class NoRedirect(urllib.request.HTTPErrorProcessor):
   def http_response(self,req,resp):return resp
  no_redirect=urllib.request.build_opener(NoRedirect)
  r_root=no_redirect.open(urllib.request.Request(server.base+'/',method='GET'),timeout=12);r_jpg=no_redirect.open(urllib.request.Request(server.base+'/console/assets/photo.jpg',method='GET'),timeout=12)
  record('根路径无index.html时302重定向到/console/且静态JPEG返回image/jpeg',r_root.status==302 and (r_root.headers.get('Location') or '').endswith('/console/') and r_jpg.status==200 and r_jpg.headers.get('Content-Type')=='image/jpeg')
  r_slash=no_redirect.open(urllib.request.Request(server.base+'/console',method='GET'),timeout=12);record('管理端目录无尾斜杠重定向到 /console/',r_slash.status in (301,302) and (r_slash.headers.get('Location') or '').endswith('/console/'))
  r_html=no_redirect.open(urllib.request.Request(server.base+'/console/',method='GET'),timeout=12);html_body=r_html.read().decode('utf-8',errors='replace')
  record('管理端 /console/ 返回 HTML 与安全响应头',r_html.status==200 and 'text/html' in (r_html.headers.get('Content-Type') or '') and 'data-fixture="console"' in html_body and r_html.headers.get('X-Content-Type-Options')=='nosniff')
  r_js=no_redirect.open(urllib.request.Request(server.base+'/console/assets/app.js',method='GET'),timeout=12);record('管理端相对静态脚本正常读取',r_js.status==200 and 'javascript' in (r_js.headers.get('Content-Type') or ''))
  root=request('POST','/api/auth/login',{'login':'test_admin','password':server.password})['token']
  users={}
  for who in ['seller','buyer','other','reviewer','finance','finance2']:
   users[who]=request('POST','/api/auth/register',{'login':'test_'+who,'password':secrets.token_urlsafe(20)})
  seller,buyer,other,reviewer,finance,finance2=[users[n]['token']for n in ['seller','buyer','other','reviewer','finance','finance2']]
  request('POST','/api/wechat/simulator/pay',{'paymentId':'none','outcome':'SUCCESS'},token=buyer,expected=404);record('模拟器未开启时模拟支付入口返回404')
  cmd('platform.roles',{'userId':users['reviewer']['userId'],'roles':['REVIEWER']},root);cmd('platform.roles',{'userId':users['finance']['userId'],'roles':['FINANCE']},root);cmd('platform.roles',{'userId':users['finance2']['userId'],'roles':['FINANCE']},root);record('真实注册会话和平台角色授权')
  request('GET','/api/me',expected=401,headers={'X-User-Id':users['buyer']['userId'],'X-Role':'ADMIN'});record('伪造请求头不能登录')
  me=request('GET','/api/me',token=buyer);record('普通买家可登录且未获企业/平台权限',not me['platformRoles'] and 'passwordHash' not in me)
  proof=evidence(seller,'QUALIFICATION');img=evidence(seller,'PRODUCT')
  merchant=cmd('merchant.apply',{'legalName':'HTTP验收商家','qualificationRef':proof,'categories':['GENERAL','EQUIPMENT']},seller)
  review={'merchantId':merchant['id'],'approve':True,'reason':'仅用于本地验收','payeeRef':'http-test-payee'}
  cmd('merchant.review',review,seller,expected=403);record('卖家不能自审准入')
  cmd('merchant.review',review,reviewer);record('独立审核员审核通过商家')
  from datetime import datetime,timedelta,timezone
  future=(datetime.now(timezone.utc)+timedelta(days=2)).isoformat().replace('+00:00','Z')
  disclosure={'condition':'USED_EQUIPMENT','defects':'外壳划痕，已拍照披露','manufactureYear':2020,'publicLocation':'测试城市','images':[img],'handoverTerms':'双方核验后交付','afterSalesTerms':'仅验收样例，不是正式运营条款','policyVersion':'test-1'}
  lot=cmd('clearance.create',{'merchantId':merchant['id'],'title':'二手设备整批','category':'EQUIPMENT','saleMode':'TAKE_ALL','assets':[{'assetRef':'http-test-asset','name':'冷柜','quantity':12,'unit':'台'}],'priceCents':3000000,'negotiable':True,'disclosure':disclosure,'deliveryMethods':['SHIP','PICKUP'],'deliveryFeeCents':10000,'expiresAt':future},seller)
  cmd('listing.review',{'listingId':lot['id'],'expectedContentVersion':lot['version'],'approve':True,'reason':'本地图片披露核对'},reviewer);record('清仓批次创建和独立商品审核')
  public=request('GET','/api/catalog/'+lot['id']);record('整批公开为一个销售单位且保留十二台资产清单',public['available']==1 and public['assets'][0]['quantity']==12)
  raw=request('GET',f'/api/media/{lot["id"]}/{img}');record('仅审核后的产品图片可公开读取',raw.startswith(b'\x89PNG'))
  request('GET',f'/api/media/{lot["id"]}/{proof}',expected=404);record('营业资质不能当商品图片公开')
  delivery={'method':'SHIP','receiver':'验收买家','phone':'13800000000','address':'仅用于本地测试的收货地址'}
  lot_sel=[{'listingId':lot['id'],'quantity':1,'quotationId':''}]
  preview=cmd('checkout.preview',{'selections':lot_sel,'delivery':delivery},buyer)
  otherpreview=cmd('checkout.preview',{'selections':lot_sel,'delivery':delivery},other)
  lot_order_payload=place_payload(preview,lot_sel,delivery,disclosure_ack=True)
  orderkey=uuid.uuid4().hex;order=cmd('order.place',lot_order_payload,buyer,orderkey);repeat=cmd('order.place',lot_order_payload,buyer,orderkey);record('同键相同请求返回原订单',repeat['id']==order['id'])
  record('整批总价未乘资产数量',order['goodsCents']==3000000 and order['totalCents']==3010000)
  request('GET','/api/resources/orders/'+order['id'],token=other,expected=404);record('其他买家不可查看订单')
  cmd('order.place',place_payload(otherpreview,lot_sel,delivery,disclosure_ack=True),other,expected=409);record('已被预占整批不能再生成第二笔订单')
  p=cmd('payment.create',{'orderId':order['id'],'channel':'TEST'},buyer)
  fact={'paymentId':p['id'],'amountCents':p['amountCents'],'payeeRef':p['payeeRef'],'providerTradeNo':'TEST-HTTP-NO-REAL-MONEY'}
  cmd('payment.testConfirm',fact,buyer,expected=403);record('买家不能自行标记付款')
  cmd('payment.testConfirm',fact,finance);cmd('payment.testConfirm',fact,finance);paid=request('GET','/api/resources/orders/'+order['id'],token=buyer);record('测试支付事实重复仅记一次',paid['paymentState']=='PAID')
  waybill_request={'merchantId':merchant['id'],'orderId':order['id'],'carrierCode':'SF'}
  unavailable_waybill=request('POST','/api/waybills/issue',waybill_request,token=seller,expected=503)
  shipment=cmd('shipment.create',{'orderId':order['id'],'quantities':{order['lines'][0]['lineId']:1},'carrier':'测试物流','trackingNo':'TEST0001','pickupLocation':'','pickupExpiresAt':None},seller)
  received=cmd('shipment.receive',{'shipmentId':shipment['id'],'cumulative':shipment['quantities']},buyer);again=cmd('shipment.receive',{'shipmentId':shipment['id'],'cumulative':shipment['quantities']},buyer);record('真实HTTP收货重试不重复累计',received['received']==again['received'])
  afterproof=evidence(buyer,'AFTERSALES');a=cmd('aftersales.open',{'orderId':order['id'],'type':'REFUND_ONLY','quantities':{order['lines'][0]['lineId']:1},'includeFreight':False,'reason':'本地测试质量差异','evidenceIds':[afterproof]},buyer)
  cmd('aftersales.review',{'afterSalesId':a['id'],'approve':True,'reason':'核对验收证据'},seller);refund=cmd('refund.request',{'afterSalesId':a['id']},seller)
  record('退款意图不是到账事实',refund['state']=='REQUESTED')
  cmd('refund.confirm',{'refundId':refund['id'],'externalReference':'TEST-HTTP-REFUND','amountCents':refund['amountCents']},finance);record('有独立退款回执后才确认成功',request('GET','/api/resources/refunds/'+refund['id'],token=buyer)['state']=='SUCCEEDED')
  offer=cmd('wholesale.create',{'merchantId':merchant['id'],'spuId':'http-spu','skuCode':'http-sku','title':'批发包装耗材','category':'GENERAL','unit':'件','minOrderQty':20,'purchaseStep':10,'tiers':[{'threshold':1,'unitPriceCents':1000},{'threshold':50,'unitPriceCents':900}],'mixedGroupId':'','deliveryMethods':['SHIP'],'deliveryFeeCents':300,'description':'20件起、每次增加10件','images':[img],'stock':100},seller)
  cmd('listing.review',{'listingId':offer['id'],'expectedContentVersion':offer['version'],'approve':True,'reason':'审核价规'},reviewer)
  cart=cmd('cart.change',{'listingId':offer['id'],'quantity':20,'expectedVersion':-1},buyer);record('服务端进货车写入')
  cmd('checkout.preview',{'selections':[{'listingId':offer['id'],'quantity':25,'quotationId':''}],'delivery':delivery},buyer,expected=422);record('HTTP拒绝25件的不合法步进')
  cmd('merchant.sellerType',{'merchantId':merchant['id'],'sellerType':'SELF_OPERATED','reason':'商家自封被拒'},seller,expected=403)
  updated_merchant=cmd('merchant.sellerType',{'merchantId':merchant['id'],'sellerType':'SELF_OPERATED','reason':'核定为公司自营主体'},reviewer)
  record('独立审核员设定卖家类型为自营且同步公开读模型',updated_merchant['sellerType']=='SELF_OPERATED' and updated_merchant['selfOperated'] is True and request('GET','/api/shops/'+merchant['id'])['sellerType']=='SELF_OPERATED' and request('GET','/api/catalog?scene=WHOLESALE')['items'][0]['sellerType']=='SELF_OPERATED')
  bulk_sel=[{'listingId':offer['id'],'quantity':20,'quotationId':''}]
  bulkpreview=cmd('checkout.preview',{'selections':bulk_sel,'delivery':delivery},buyer);bulk=cmd('order.place',place_payload(bulkpreview,bulk_sel,delivery),buyer)
  bank=cmd('payment.create',{'orderId':bulk['id'],'channel':'BANK'},buyer);voucher=cmd('payment.voucher',{'paymentId':bank['id'],'evidenceIds':[evidence(buyer,'PAYMENT')],'payerNote':'SCREENSHOT-ONLY'},buyer);record('上传银行水单不等于收款',request('GET','/api/resources/payments/'+bank['id'],token=buyer)['state']=='PENDING')
  cmd('order.cancel',{'orderId':bulk['id']},buyer);record('银行付款事实不明时进入CLOSING而非放库存',request('GET','/api/resources/orders/'+bulk['id'],token=buyer)['state']=='CLOSING')
  cmd('payment.closeUnpaid',{'orderId':bulk['id'],'paymentId':bank['id'],'bankCheckReference':'TEST-STATEMENT-CONFIRMED-NO-PAYMENT'},finance);record('核实未收款后才取消释放',request('GET','/api/resources/orders/'+bulk['id'],token=buyer)['state']=='CANCELLED')
  other_proof=evidence(other,'QUALIFICATION');other_merchant=cmd('merchant.apply',{'legalName':'HTTP工厂卖家','qualificationRef':other_proof,'categories':['GENERAL']},other)
  other_merchant=cmd('merchant.review',{'merchantId':other_merchant['id'],'approve':True,'reason':'工厂验厂通过','payeeRef':'http-factory-payee','sellerType':'FACTORY'},reviewer)
  record('准入审核可直接设定FACTORY卖家类型',other_merchant['sellerType']=='FACTORY' and other_merchant['selfOperated'] is False)
  cmd('merchant.pickupPointCreate',{'merchantId':merchant['id'],'name':'越权网点','address':'越权路1号','contactPhone':'13900000000','businessHours':'09:00-18:00'},other,expected=403)
  pp_active=cmd('merchant.pickupPointCreate',{'merchantId':merchant['id'],'name':'城东直营一店','address':'杭州市上城区九堡100号','contactPhone':'0571-88001111','businessHours':'08:30-18:30'},seller)
  pp_temp=cmd('merchant.pickupPointCreate',{'merchantId':merchant['id'],'name':'城西临时店','address':'杭州市西湖区200号','contactPhone':'0571-88002222','businessHours':'09:00-17:00'},seller)
  other_pp=cmd('merchant.pickupPointCreate',{'merchantId':other_merchant['id'],'name':'工厂提货处','address':'义乌市工业园8号','contactPhone':'0579-88003333','businessHours':'09:00-17:00'},other)
  cmd('merchant.pickupPointUpdate',{'pickupPointId':pp_active['id'],'name':'越权改名','address':'越权地址','contactPhone':'000','businessHours':'','enabled':False},other,expected=403);record('跨商家创建和修改自提网点均被403拒绝')
  pickup_offer=cmd('wholesale.create',{'merchantId':merchant['id'],'spuId':'http-pickup-spu','skuCode':'http-pickup-sku','title':'自营支持门店自提商品','category':'GENERAL','unit':'件','minOrderQty':2,'purchaseStep':2,'tiers':[{'threshold':1,'unitPriceCents':1500}],'mixedGroupId':'','deliveryMethods':['SHIP','PICKUP'],'deliveryFeeCents':600,'description':'支持门店自提与快递','images':[img],'stock':40},seller)
  cmd('listing.review',{'listingId':pickup_offer['id'],'expectedContentVersion':pickup_offer['version'],'approve':True,'reason':'自提商品审核通过'},reviewer)
  cmd('checkout.preview',{'selections':[{'listingId':pickup_offer['id'],'quantity':2,'quotationId':''}],'delivery':{'method':'SHIP','receiver':'买家','phone':'13800000000','address':''}},buyer,expected=422)
  cmd('checkout.preview',{'selections':[{'listingId':pickup_offer['id'],'quantity':2,'quotationId':''}],'delivery':{'method':'PICKUP','receiver':'买家','phone':'13800000000','address':'','pickupPointId':other_pp['id']}},buyer,expected=422);record('空收货地址SHIP与跨商家自提网点均被422拒绝')
  pickup_sel=[{'listingId':pickup_offer['id'],'quantity':2,'quotationId':''}]
  stale_dlv={'method':'PICKUP','receiver':'买家','phone':'13800000000','address':'','pickupPointId':pp_temp['id']}
  stale_pickup_preview=cmd('checkout.preview',{'selections':pickup_sel,'delivery':stale_dlv},buyer)
  cmd('merchant.pickupPointUpdate',{'pickupPointId':pp_temp['id'],'name':pp_temp['name'],'address':pp_temp['address'],'contactPhone':pp_temp['contactPhone'],'businessHours':pp_temp['businessHours'],'enabled':False},seller)
  cmd('order.place',place_payload(stale_pickup_preview,pickup_sel,stale_dlv,pickup_point_id=pp_temp['id']),buyer,expected=422);record('预览后停用自提网点在下单阶段被拦截且公开接口隐藏停用网点',len(request('GET','/api/shops/'+merchant['id'])['pickupPoints'])==1 and len(request('GET','/api/catalog/'+pickup_offer['id'])['pickupPoints'])==1 and len(query('pickupPoints',seller,scope='merchant',merchantId=merchant['id'])['items'])==2)
  ok_dlv={'method':'PICKUP','receiver':'门店提货人','phone':'13811112222','address':''}
  ok_pickup_preview=cmd('checkout.preview',{'selections':pickup_sel,'delivery':ok_dlv,'pickupPointId':pp_active['id']},buyer)
  pickup_order=cmd('order.place',place_payload(ok_pickup_preview,pickup_sel,ok_dlv,pickup_point_id=pp_active['id']),buyer)
  cmd('merchant.pickupPointUpdate',{'pickupPointId':pp_active['id'],'name':'城东直营一店(迁址)','address':'杭州市上城区新址999号','contactPhone':'0571-99999999','businessHours':'10:00-16:00','enabled':True},seller)
  pickup_pay=cmd('payment.create',{'orderId':pickup_order['id'],'channel':'TEST'},buyer)
  cmd('payment.testConfirm',{'paymentId':pickup_pay['id'],'amountCents':pickup_pay['amountCents'],'payeeRef':pickup_pay['payeeRef'],'providerTradeNo':'TEST-HTTP-PICKUP-NO-REAL-MONEY'},finance)
  pickup_ship=cmd('shipment.create',{'orderId':pickup_order['id'],'quantities':{pickup_order['lines'][0]['lineId']:2},'carrier':'','trackingNo':'','pickupLocation':'','pickupExpiresAt':future},seller)
  pickup_code=request('GET','/api/pickup-code/'+pickup_ship['id'],token=buyer)['code']
  cmd('shipment.pickup',{'shipmentId':pickup_ship['id'],'code':pickup_code},seller)
  record('自提免手填地址、历史订单网点快照不变且默认带出备货网点完成核销',pickup_order['freightCents']==0 and pickup_ship['pickupLocation']=='城东直营一店 · 杭州市上城区九堡100号' and request('GET','/api/resources/orders/'+pickup_order['id'],token=buyer)['state']=='COMPLETED')
  request('POST','/api/admin/run-jobs',{},root);record('本地Outbox消息实际落地Inbox',len(query('inbox',buyer)['items'])>0)
  wx_syncs=request('GET','/api/query?view=wechatShipping&scope=platform',token=finance)['items']
  record('Outbox异步消费生成微信发货同步单且非微信实单安全跳过',len(wx_syncs)>0 and all(x['state']=='SKIPPED_NON_WECHAT' for x in wx_syncs))
  request('GET','/api/shipments/'+shipment['id']+'/tracking',token=buyer,expected=503)
  request('GET','/api/shipments/'+shipment['id']+'/tracking',token=other,expected=404)
  closed_order_waybill=request('POST','/api/waybills/issue',waybill_request,token=seller,expected=422)
  record('可发货订单面单未配置返回503，已结束订单拒绝取号，无关买家物流轨迹返回404',
         unavailable_waybill['code']=='WAYBILL_NOT_CONFIGURED' and closed_order_waybill['code']=='ORDER_NOT_FULFILLABLE')
  server.stop();server.start();process_restart=True;record('服务进程确实停止并重新启动')
  reloaded_pickup_order=request('GET','/api/resources/orders/'+pickup_order['id'],token=buyer);record('重启后自提订单网点快照与商家自营身份持久保留',reloaded_pickup_order['delivery']['address']=='杭州市上城区九堡100号' and reloaded_pickup_order['delivery']['pickupPointName']=='城东直营一店' and request('GET','/api/shops/'+merchant['id'])['sellerType']=='SELF_OPERATED')
  cart_reload=request('GET','/api/cart',token=buyer);record('新进程从文件数据库重载购物车',cart_reload['items'][0]['quantity']==20)
  persisted=request('GET','/api/resources/orders/'+order['id'],token=buyer);record('新进程重载原订单与退款预算',persisted['refundBudget']['paidCents'][order['lines'][0]['lineId']]==3000000)
  replay=cmd('order.place',lot_order_payload,buyer,orderkey);record('重启后仍返回原幂等结果',replay['id']==order['id'])
  sup_a=cmd('supplier.create',{'merchantId':merchant['id'],'name':'HTTP直发A厂','contactName':'王厂','contactPhone':'13988880001','note':'月结'},seller)
  sup_b=cmd('supplier.create',{'merchantId':merchant['id'],'name':'HTTP直发B厂','contactName':'李厂','contactPhone':'13988880002','note':'现结'},seller)
  cmd('supplier.setMembers',{'supplierId':sup_a['id'],'memberUserIds':[users['other']['userId']]},seller)
  me_sup=request('GET','/api/me',token=other);record('绑定代发供应商账号后/api/me暴露SUPPLIER工作空间',('SUPPLIER' in me_sup['workspaces']) and len(me_sup['suppliers'])==1)
  drop_a=cmd('wholesale.create',{'merchantId':merchant['id'],'spuId':'SPU-HTTP-DROP-A','skuCode':'SKU-HTTP-DROP-A','title':'HTTP直发A品','category':'GENERAL','unit':'箱','minOrderQty':1,'purchaseStep':1,'tiers':[{'threshold':1,'unitPriceCents':1800}],'mixedGroupId':'','deliveryMethods':['SHIP'],'deliveryFeeCents':0,'description':'直发说明','images':[img],'stock':20,'fulfillmentMode':'SUPPLIER_DROPSHIP','supplierId':sup_a['id'],'supplierSkuCode':'EXT-A1','supplierCostCents':1100},seller)
  drop_b=cmd('wholesale.create',{'merchantId':merchant['id'],'spuId':'SPU-HTTP-DROP-B','skuCode':'SKU-HTTP-DROP-B','title':'HTTP直发B品','category':'GENERAL','unit':'箱','minOrderQty':1,'purchaseStep':1,'tiers':[{'threshold':1,'unitPriceCents':2200}],'mixedGroupId':'','deliveryMethods':['SHIP'],'deliveryFeeCents':0,'description':'直发说明','images':[img],'stock':20,'fulfillmentMode':'SUPPLIER_DROPSHIP','supplierId':sup_b['id'],'supplierSkuCode':'EXT-B1','supplierCostCents':1300},seller)
  cmd('listing.review',{'listingId':drop_a['id'],'expectedContentVersion':drop_a['version'],'approve':True,'reason':'通过'},reviewer)
  cmd('listing.review',{'listingId':drop_b['id'],'expectedContentVersion':drop_b['version'],'approve':True,'reason':'通过'},reviewer)
  mix_drop_sel=[{'listingId':drop_a['id'],'quantity':2,'quotationId':''},{'listingId':drop_b['id'],'quantity':3,'quotationId':''}]
  mix_drop_prev=cmd('checkout.preview',{'selections':mix_drop_sel,'delivery':delivery},buyer)
  mix_drop_ord=cmd('order.place',place_payload(mix_drop_prev,mix_drop_sel,delivery),buyer)
  mix_drop_pay=cmd('payment.create',{'orderId':mix_drop_ord['id'],'channel':'TEST'},buyer)
  cmd('payment.testConfirm',{'paymentId':mix_drop_pay['id'],'amountCents':mix_drop_pay['amountCents'],'payeeRef':mix_drop_pay['payeeRef'],'providerTradeNo':'TEST-HTTP-DROPSHIP-NO-REAL-MONEY'},finance)
  sup_a_disps=request('GET','/api/query?view=dispatches&scope=supplier',token=other)['items']
  record('付款后按供应商拆分隔离派单且供应商视图隐藏内部成本与原订单',len(sup_a_disps)==1 and sup_a_disps[0]['supplierId']==sup_a['id'] and sup_a_disps[0]['lines'][0]['supplierCostCents'] is None)
  request('GET','/api/resources/orders/'+mix_drop_ord['id'],token=other,expected=404);record('代发供应商账号无法读取原始TradeOrder')
  ship_portal=cmd('dispatch.ship',{'dispatchId':sup_a_disps[0]['id'],'quantities':{drop_a['id']:2},'carrier':'顺丰','carrierCode':'SF','trackingNo':'SF-HTTP-001'},other)
  fixed_portal=cmd('shipment.correctTracking',{'shipmentId':ship_portal['id'],'carrier':'顺丰速运','carrierCode':'SF','trackingNo':'SF-HTTP-002','reason':'单号纠错'},other)
  cmd('shipment.correctTracking',{'shipmentId':ship_portal['id'],'carrier':'圆通','carrierCode':'YTO','trackingNo':'YTO-003','reason':'二次纠错应被拒'},other,expected=422)
  record('供应商门户发货成功且签收前最多允许更正一次单号',ship_portal['trackingSource']=='SUPPLIER_PORTAL' and fixed_portal['trackingNo']=='SF-HTTP-002' and fixed_portal['previousTrackingNo']=='SF-HTTP-001')
  key_b=request('POST',f'/api/suppliers/{sup_b["id"]}/api-key',{},token=seller)
  sup_b_disp=request('GET',f'/api/query?view=dispatches&scope=merchant&merchantId={merchant["id"]}&supplierId={sup_b["id"]}',token=seller)['items'][0]
  sup_b_list=request('GET',f'/api/query?view=suppliers&scope=merchant&merchantId={merchant["id"]}',token=seller)['items']
  record('供应商查询响应不暴露apiKeyHash',all('apiKeyHash' not in row for row in sup_b_list))
  api_payload={'dispatchId':sup_b_disp['id'],'externalShipmentNo':'ERP-HTTP-9001','quantities':{drop_b['id']:3},'carrier':'京东物流','carrierCode':'JD','trackingNo':'JD-HTTP-9001'}
  request('POST','/api/supplier-api/shipments',api_payload,expected=401,headers={'X-Supplier-Id':sup_b['id'],'X-Supplier-Key':'invalid-key'})
  ship_api=request('POST','/api/supplier-api/shipments',api_payload,headers={'X-Supplier-Id':sup_b['id'],'X-Supplier-Key':key_b['apiKey']})
  ship_api_replay=request('POST','/api/supplier-api/shipments',api_payload,headers={'X-Supplier-Id':sup_b['id'],'X-Supplier-Key':key_b['apiKey']})
  record('供应商ERP回调API按密钥鉴权且externalShipmentNo重放幂等',ship_api['trackingSource']=='SUPPLIER_API' and ship_api_replay['id']==ship_api['id'])
  recon_json=request('GET',f'/api/reports/supplier-reconciliation?merchantId={merchant["id"]}',token=seller)
  recon_csv=request('GET',f'/api/reports/supplier-reconciliation?merchantId={merchant["id"]}&format=csv',token=seller)
  record('按供应商导出代发对账明细支持JSON与UTF-8 BOM CSV',recon_json['summary']['shippedQty']==5 and recon_json['summary']['estimatedShippedCostCents']==6100 and recon_csv.startswith(b'\xef\xbb\xbfdispatchId,') and b'SF-HTTP-002' in recon_csv and b'JD-HTTP-9001' in recon_csv)
  cmd('platform.roles',{'userId':users['reviewer']['userId'],'roles':[]},root);cmd('merchant.review',review,reviewer,expected=403);record('旧登录会话权限撤销立即生效')
  cmd('listing.suspend',{'listingId':lot['id'],'reason':'核对下架后成交证据留存'},seller)
  historical=request('GET',f'/api/order-media/{order["id"]}/{img}',token=buyer);record('商品下架后本人仍可读成交快照图片',historical.startswith(b'\x89PNG'))
  request('GET',f'/api/order-media/{order["id"]}/{img}',token=other,expected=404);record('历史成交图片仍有订单归属保护')
  request('GET',f'/api/order-media/{order["id"]}/{proof}',token=buyer,expected=404);record('历史图片接口不能读取无关营业资质')
  server.stop();server.env['WECHAT_PAY_SIMULATOR_ENABLED']='true';server.env['WECHAT_SHIPPING_SIMULATOR_ENABLED']='true';server.env['LOGISTICS_TRACKING_PROVIDER']='SIMULATOR';server.env['WAYBILL_PROVIDER']='SIMULATOR';server.start()
  hsim=request('GET','/api/health');record('开启演示模拟支付与模拟物流沙箱时health明确暴露SIMULATOR且保持真实支付关闭',hsim['wechatPaySimulator'] and hsim['wechatPayMode']=='SIMULATOR' and not hsim['wechatPayments'] and hsim['wechatShippingMode']=='SIMULATOR' and hsim['logisticsTrackingProvider']=='SIMULATOR' and hsim['waybillProvider']=='SIMULATOR')
  simpreview=cmd('checkout.preview',{'selections':bulk_sel,'delivery':delivery},buyer);simorder=cmd('order.place',place_payload(simpreview,bulk_sel,delivery),buyer)
  simp=cmd('payment.create',{'orderId':simorder['id'],'channel':'WECHAT'},buyer);simpre=request('POST','/api/wechat/prepay',{'paymentId':simp['id']},token=buyer)
  record('模拟预支付返回SIMULATED且不直接置订单已付',simpre['signType']=='SIMULATED' and request('GET','/api/resources/orders/'+simorder['id'],token=buyer)['state']=='PENDING_PAYMENT')
  request('POST','/api/wechat/simulator/pay',{'paymentId':simp['id'],'outcome':'SUCCESS'},token=other,expected=404);record('非订单归属人不可触发模拟支付')
  request('POST','/api/wechat/simulator/pay',{'paymentId':simp['id'],'outcome':'SUCCESS'},token=buyer);request('POST','/api/wechat/simulator/pay',{'paymentId':simp['id'],'outcome':'SUCCESS'},token=buyer)
  simpaid=request('GET','/api/resources/orders/'+simorder['id'],token=buyer);record('模拟支付经WechatPaymentCases对账入账且重放幂等',simpaid['paymentState']=='PAID' and simpaid['state']=='ACTIVE')
  sim_wb=request('POST','/api/waybills/issue',{'merchantId':merchant['id'],'orderId':simorder['id'],'carrierCode':'SF'},token=seller)
  sim_ship=cmd('shipment.create',{'orderId':simorder['id'],'quantities':{simorder['lines'][0]['lineId']:20},'carrier':'顺丰速运','carrierCode':'SF','trackingNo':sim_wb['trackingNo'],'pickupLocation':'','pickupExpiresAt':future},seller)
  jobs_out=request('POST','/api/admin/run-jobs',{},token=root)
  sim_tr=request('GET',f'/api/shipments/{sim_ship["id"]}/tracking',token=buyer)
  receipt_path='/api/resources/wechatShipping/wxship_'+sim_ship['id']
  receipt=request('GET',receipt_path,token=finance)
  deadline=time.monotonic()+8
  while receipt['state']=='PENDING' and time.monotonic()<deadline:
   time.sleep(.1)
   receipt=request('GET',receipt_path,token=finance)
  sweep=jobs_out['wechatShippingSweep']
  record('沙箱电子面单取号、沙箱物流轨迹查询与模拟微信发货同步端到端闭环',
         sim_wb['provider']=='SIMULATOR' and sim_wb['trackingNo'].startswith('SF1688')
         and sim_tr['provider']=='SIMULATOR' and len(sim_tr['events'])>=4
         and isinstance(sweep['synced'],int) and sweep['synced']>=0 and sweep['failed']==0
         and receipt['state']=='SYNCED' and receipt['attempts']==1 and receipt['providerTraceId'].startswith('SIM_WXS_')
         and receipt['orderId']==simorder['id'] and receipt['shipmentId']==sim_ship['id']
         and receipt['trackingNo']==sim_wb['trackingNo'])
  pdf_b64=base64.b64encode(b'%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n').decode()
  cmd('evidence.upload',{'mediaType':'application/pdf','base64':pdf_b64,'purpose':'PRODUCT'},finance,expected=422)
  cmd('evidence.upload',{'mediaType':'application/pdf','base64':PNG,'purpose':'INVOICE'},finance,expected=422)
  inv_pdf=cmd('evidence.upload',{'mediaType':'application/pdf','base64':pdf_b64,'purpose':'INVOICE'},finance)['id']
  inv_prof=cmd('invoice.profileSave',{'invoiceType':'NORMAL','buyerKind':'ENTERPRISE','title':'HTTP验收采购企业','taxId':'91330100MA27X88888','email':'fin@httpbuyer.com'},buyer)
  inv_req=cmd('invoice.request',{'orderId':simorder['id'],'profileId':inv_prof['id']},buyer)
  record('自营已付订单可申请开票且金额由服务端计算',inv_req['state']=='REQUESTED' and inv_req['amountCents']==simpaid['totalCents'])
  inv_issued=cmd('invoice.issue',{'invoiceId':inv_req['id'],'invoiceNo':'HTTP-INV-2026-001','evidenceId':inv_pdf},finance)
  record('财务上传PDF电子发票开具成功',inv_issued['state']=='ISSUED' and inv_issued['evidenceId']==inv_pdf)
  dl_pdf=request('GET','/api/evidence/'+inv_pdf,token=buyer)
  request('GET','/api/evidence/'+inv_pdf,token=other,expected=404)
  record('买家本人可下载PDF电子发票且无关用户404隔离',isinstance(dl_pdf,bytes) and dl_pdf.startswith(b'%PDF-'))
  simas=cmd('aftersales.open',{'orderId':simorder['id'],'type':'REFUND_ONLY','quantities':{simorder['lines'][0]['lineId']:10},'includeFreight':False,'reason':'演示模拟原路退款验收','evidenceIds':[afterproof]},buyer)
  cmd('aftersales.review',{'afterSalesId':simas['id'],'approve':True,'reason':'同意演示退款'},seller);simref=cmd('refund.request',{'afterSalesId':simas['id']},seller)
  cmd('refund.confirm',{'refundId':simref['id'],'externalReference':'MANUAL','amountCents':simref['amountCents']},finance,expected=422)
  simrefdone=request('POST','/api/wechat/refund',{'refundId':simref['id']},token=finance);record('模拟微信原路退款经渠道适配器核验完成',simrefdone['state']=='SUCCEEDED' and simrefdone['providerRefundNo'].startswith('SIMULATED_'))
  inv_after_refund=request('GET','/api/resources/invoices/'+inv_req['id'],token=buyer)
  record('已开发票订单退款成功后自动标记为待红冲',inv_after_refund['state']=='RED_FLUSH_REQUIRED' and simref['id'] in inv_after_refund['redFlushReason'])
  red_pdf_b64=base64.b64encode(b'%PDF-1.4\n%HTTP-RED-FLUSH\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n').decode()
  red_pdf=cmd('evidence.upload',{'mediaType':'application/pdf','base64':red_pdf_b64,'purpose':'INVOICE'},finance)['id']
  red_registration={'invoiceId':inv_req['id'],'redFlushInvoiceNo':'HTTP-RED-2026-001','redFlushEvidenceId':red_pdf}
  pending_red=cmd('invoice.markRedFlushed',red_registration,finance)
  record('旧格式红冲登记等候财务核实金额',pending_red['state']=='RED_FLUSH_PENDING_VERIFICATION')
  inv_flushed=cmd('invoice.markRedFlushed',{**red_registration,'actualRedAmountCents':inv_issued['amountCents']},finance)
  dl_red=request('GET','/api/evidence/'+red_pdf,token=buyer)
  record('财务登记红冲完成且买家可下载红字发票PDF',inv_flushed['state']=='RED_FLUSHED' and isinstance(dl_red,bytes) and dl_red.startswith(b'%PDF-'))
  simas2=cmd('aftersales.open',{'orderId':simorder['id'],'type':'REFUND_ONLY','quantities':{simorder['lines'][0]['lineId']:2},'includeFreight':False,'reason':'验证财务双人复核四眼原则','evidenceIds':[afterproof]},buyer)
  cmd('aftersales.review',{'afterSalesId':simas2['id'],'approve':True,'reason':'同意二次部分退款'},seller);simref2=cmd('refund.request',{'afterSalesId':simas2['id']},finance)
  self_wx_err=request('POST','/api/wechat/refund',{'refundId':simref2['id']},token=finance,expected=403)
  simref2done=request('POST','/api/wechat/refund',{'refundId':simref2['id']},token=finance2)
  record('平台财务发起退款必须由另一名独立财务复核执行',self_wx_err.get('code')=='MAKER_CHECKER_REQUIRED' and simref2done['state']=='SUCCEEDED' and simref2done['requestedBy']==users['finance']['userId'] and simref2done['authorizedBy']==users['finance2']['userId'])
  b1_sku2=cmd('wholesale.create',{'merchantId':merchant['id'],'spuId':'http-spu','skuCode':'http-sku-2','title':'批发包装胶带B款','category':'GENERAL','unit':'件','minOrderQty':10,'purchaseStep':5,'tiers':[{'threshold':1,'unitPriceCents':800}],'mixedGroupId':'','deliveryMethods':['SHIP','PICKUP'],'deliveryFeeCents':300,'description':'规格B','images':[img],'stock':80},seller)
  cmd('platform.roles',{'userId':users['reviewer']['userId'],'roles':['REVIEWER']},root)
  cmd('listing.review',{'listingId':b1_sku2['id'],'expectedContentVersion':b1_sku2['version'],'approve':True,'reason':'审核通过'},reviewer)
  batch_key=uuid.uuid4().hex
  batch_res=cmd('cart.batchChange',{'items':[{'listingId':offer['id'],'delta':10,'selected':True},{'listingId':b1_sku2['id'],'delta':15,'selected':True}]},buyer,batch_key)
  batch_replay=cmd('cart.batchChange',{'items':[{'listingId':offer['id'],'delta':10,'selected':True},{'listingId':b1_sku2['id'],'delta':15,'selected':True}]},buyer,batch_key)
  cmd('listing.suspend',{'listingId':b1_sku2['id'],'reason':'测试批量回滚'},seller)
  cmd('cart.batchChange',{'items':[{'listingId':offer['id'],'delta':10},{'listingId':b1_sku2['id'],'delta':5}]},buyer,expected=422)
  cart_after_b1=request('GET','/api/cart',token=buyer)
  record('cart.batchChange原子多SKU加购、幂等重放不翻倍且单SKU失效整批0写入回滚',batch_res['version']==batch_replay['version'] and {x['listingId']:x['quantity'] for x in cart_after_b1['items']}[offer['id']]==30 and {x['listingId']:x['quantity'] for x in cart_after_b1['items']}[b1_sku2['id']]==15)
  enrich_page=request('GET',f'/api/query?view=listings&scope=merchant&merchantId={merchant["id"]}&enrich=true',token=seller)
  record('/api/query支持enrich=true单次批量返回商品详情、库存与店铺摘要',len(enrich_page['items'])>=2 and all('_detail' in x and '_inventory' in x and '_merchantName' in x and x['_sellerType']=='SELF_OPERATED' for x in enrich_page['items']))
  lk_dlv={'method':'PICKUP','receiver':'核销预览买家','phone':'13866667777','address':''}
  lk_prev=cmd('checkout.preview',{'selections':pickup_sel,'delivery':lk_dlv,'pickupPointId':pp_active['id']},buyer)
  lk_ord=cmd('order.place',place_payload(lk_prev,pickup_sel,lk_dlv,pickup_point_id=pp_active['id']),buyer)
  lk_pay=cmd('payment.create',{'orderId':lk_ord['id'],'channel':'TEST'},buyer)
  cmd('payment.testConfirm',{'paymentId':lk_pay['id'],'amountCents':lk_pay['amountCents'],'payeeRef':lk_pay['payeeRef'],'providerTradeNo':'TEST-HTTP-LOOKUP-NO-REAL-MONEY'},finance)
  lk_ship=cmd('shipment.create',{'orderId':lk_ord['id'],'quantities':{lk_ord['lines'][0]['lineId']:2},'carrier':'','trackingNo':'','pickupLocation':'','pickupExpiresAt':future},seller)
  lk_code=request('GET','/api/pickup-code/'+lk_ship['id'],token=buyer)['code']
  lk_info=request('POST','/api/pickup-code/lookup',{'merchantId':merchant['id'],'code':lk_code},token=seller)
  request('POST','/api/pickup-code/lookup',{'merchantId':other_merchant['id'],'code':lk_code},token=other,expected=422)
  for _ in range(7):request('POST','/api/pickup-code/lookup',{'merchantId':other_merchant['id'],'code':'00000000'},token=other,expected=422)
  request('POST','/api/pickup-code/lookup',{'merchantId':other_merchant['id'],'code':'00000000'},token=other,expected=429)
  record('门店8位提货码反查包裹预览、跨商家隔离且连续错码超限返回429',lk_info['shipmentId']==lk_ship['id'] and lk_info['willCompleteOrder'] is True and lk_info['lines'][0]['shipmentQty']==2)
  request('POST','/api/auth/logout',{},buyer);request('GET','/api/me',token=buyer,expected=401);record('注销后原会话不可继续使用')
  dup_err=request('GET','/api/catalog?q=a&q=b',expected=400)
  request('POST','/api/auth/login',{'login':'a'*300000,'password':'x'},expected=413)
  record('重复查询参数返回标准400 INVALID_REQUEST且非上传超大请求体返回413',dup_err.get('code')=='INVALID_REQUEST')
  summary={'passed':len(checks),'failed':0,'checks':checks,'host':'Spring Boot MarketApplication','storage':'MySQL V2 (MyBatisRelationalUnitOfWork)','process_restart_executed':process_restart,'excluded':['WeChat live payments','WeChat Developer Tools','real bank facts'],'test_money':'TEST channel; BANK only synthetic no-payment verification'}
 except Exception as e:
  summary={'passed':len(checks),'failed':1,'error':str(e),'checks':checks,'process_restart_executed':process_restart};print('FAIL',str(e));raise
 finally:
  summary['commit']=_git('rev-parse','HEAD');summary['dirty']=bool(_git('status','--porcelain'));summary['startedAt']=started_at;summary['finishedAt']=dt.datetime.now(dt.timezone.utc).isoformat()
  (RESULTS/'http-summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2),encoding='utf-8')
  server.stop();server.log.flush();(RESULTS/'http-host.log').write_text((server.path/'server.log').read_text(encoding='utf-8',errors='replace'),encoding='utf-8');server.close()
if __name__=='__main__':run()
