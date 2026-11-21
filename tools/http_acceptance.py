#!/usr/bin/env python3
"""实际 HTTP + JDK 进程重启验收，默认创建临时文件数据库，绝不请求真实微信。
运行：python tools/http_acceptance.py --spawn
外部服务器验收请使用人工 UAT 清单，避免本脚本对业务库写入测试商家。
"""
from pathlib import Path
import argparse,base64,json,os,secrets,socket,subprocess,sys,tempfile,time,urllib.request,urllib.error,uuid,shutil
if hasattr(sys.stdout,'reconfigure'):sys.stdout.reconfigure(encoding='utf-8',errors='replace')
if hasattr(sys.stderr,'reconfigure'):sys.stderr.reconfigure(encoding='utf-8',errors='replace')
ROOT=Path(__file__).resolve().parents[1];RESULTS=ROOT/'verification/results';RESULTS.mkdir(exist_ok=True)
PNG='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jF1kAAAAASUVORK5CYII='
class TestServer:
 def __init__(self):
  self.path=Path(tempfile.mkdtemp(prefix='yifulu-http-'));self.log=(self.path/'server.log').open('w',encoding='utf-8');s=socket.socket();s.bind(('127.0.0.1',0));self.port=s.getsockname()[1];s.close();self.base=f'http://127.0.0.1:{self.port}';self.password=secrets.token_urlsafe(24)
  self.env={**os.environ,'PORT':str(self.port),'BIND_HOST':'127.0.0.1','STORE_BACKEND':'file','DATA_DIR':str(self.path/'data'),'PICKUP_SECRET':secrets.token_hex(32),'BOOTSTRAP_ADMIN_LOGIN':'test_admin','BOOTSTRAP_ADMIN_PASSWORD':self.password,'LIVE_MODE':'false','TEST_PAYMENTS_ENABLED':'true','BANK_TRANSFER_ENABLED':'true','WECHAT_PAY_ENABLED':'false','WECHAT_APP_ID':'','WECHAT_APP_SECRET':''};self.process=None
 def start(self):
  self.process=subprocess.Popen(['java','-Dfile.encoding=UTF-8','-Dsun.stdout.encoding=UTF-8','-Dsun.stderr.encoding=UTF-8','-cp',str(ROOT/'.build'),'com.yifulu.market.app.LocalServer'],cwd=ROOT,env=self.env,stdout=self.log,stderr=subprocess.STDOUT)
  for _ in range(150):
   if self.process.poll() is not None:raise RuntimeError('Server failed to start; '+(self.path/'server.log').read_text(encoding='utf-8',errors='replace')[-2000:])
   try:urllib.request.urlopen(self.base+'/api/health',timeout=1);return
   except Exception:time.sleep(.1)
  raise RuntimeError('Server health did not become ready')
 def stop(self):
  if self.process and self.process.poll() is None:
   self.process.terminate()
   try:self.process.wait(timeout=8)
   except subprocess.TimeoutExpired:self.process.kill();self.process.wait()
 def close(self):
  self.stop();self.log.close();shutil.rmtree(self.path)
def run():
 parser=argparse.ArgumentParser();parser.add_argument('--spawn',action='store_true',required=True);parser.parse_args()
 if not (ROOT/'.build/com/yifulu/market/app/LocalServer.class').exists():subprocess.run([sys.executable,str(ROOT/'tools/verify.py')],check=True)
 server=TestServer();checks=[];process_restart=False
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
 def evidence(token,purpose):return cmd('evidence.upload',{'mediaType':'image/png','base64':PNG,'purpose':purpose},token)['id']
 def query(kind,token,scope='buyer',merchantId='',state=''):
  from urllib.parse import urlencode
  return request('GET','/api/query?'+urlencode({'view':kind,'scope':scope,'merchantId':merchantId,'state':state}),token=token)
 try:
  server.start();h=request('GET','/api/health');record('真实本地 HTTP 宿主启动，明确为非生产模式',not h['liveMode'] and h['testPayments'] and not h['wechatPayments'])
  root=request('POST','/api/auth/login',{'login':'test_admin','password':server.password})['token']
  users={}
  for who in ['seller','buyer','other','reviewer','finance']:
   users[who]=request('POST','/api/auth/register',{'login':'test_'+who,'password':secrets.token_urlsafe(20)})
  seller,buyer,other,reviewer,finance=[users[n]['token']for n in ['seller','buyer','other','reviewer','finance']]
  cmd('platform.roles',{'userId':users['reviewer']['userId'],'roles':['REVIEWER']},root);cmd('platform.roles',{'userId':users['finance']['userId'],'roles':['FINANCE']},root);record('真实注册会话和平台角色授权')
  request('GET','/api/me',expected=401,headers={'X-User-Id':users['buyer']['userId'],'X-Role':'ADMIN'});record('伪造请求头不能登录')
  me=request('GET','/api/me',token=buyer);record('普通买家可登录且未获企业/平台权限',not me['platformRoles'] and 'passwordHash' not in me)
  organization=cmd('buyer.organization.create',{'legalName':'HTTP验收采购企业','subjectType':'ENTERPRISE'},buyer);record('真实HTTP创建未认证采购组织',organization['verificationStatus']=='UNVERIFIED')
  buyer_role=cmd('role.create',{'scopeType':'BUYER_ORG','scopeId':organization['id'],'code':'HTTP_AUDITOR','name':'HTTP采购审计','permissions':['buyer.order.read']},buyer)
  cmd('role.binding',{'userId':users['other']['userId'],'roleId':buyer_role['id'],'scopeType':'BUYER_ORG','scopeId':organization['id'],'enabled':True},buyer)
  other_me=request('GET','/api/me',token=other);record('采购组织成员通过/api/me获得独立作用域',any(item['id']==organization['id'] for item in other_me['buyerOrganizations']))
  buyer_roles=query('roles',buyer,'buyerOrg',organization['id']);record('采购组织角色查询按组织隔离',any(item['id']==buyer_role['id'] for item in buyer_roles['items']))
  request('GET','/api/resources/roles/'+buyer_role['id'],token=root,expected=404);record('平台管理员不能绕过采购组织角色隔离')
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
  preview=cmd('checkout.preview',{'selections':[{'listingId':lot['id'],'quantity':1,'quotationId':''}],'delivery':delivery},buyer)
  otherpreview=cmd('checkout.preview',{'selections':[{'listingId':lot['id'],'quantity':1,'quotationId':''}],'delivery':delivery},other)
  orderkey=uuid.uuid4().hex;order=cmd('order.place',{'checkoutQuoteId':preview['id']},buyer,orderkey);repeat=cmd('order.place',{'checkoutQuoteId':preview['id']},buyer,orderkey);record('同键相同请求返回原订单',repeat['id']==order['id'])
  record('整批总价未乘资产数量',order['goodsCents']==3000000 and order['totalCents']==3010000)
  request('GET','/api/resources/orders/'+order['id'],token=other,expected=404);record('其他买家不可查看订单')
  cmd('order.place',{'checkoutQuoteId':otherpreview['id']},other,expected=409);record('已被预占整批不能再生成第二笔订单')
  p=cmd('payment.create',{'orderId':order['id'],'channel':'TEST'},buyer)
  fact={'paymentId':p['id'],'amountCents':p['amountCents'],'payeeRef':p['payeeRef'],'providerTradeNo':'TEST-HTTP-NO-REAL-MONEY'}
  cmd('payment.testConfirm',fact,buyer,expected=403);record('买家不能自行标记付款')
  cmd('payment.testConfirm',fact,finance);cmd('payment.testConfirm',fact,finance);paid=request('GET','/api/resources/orders/'+order['id'],token=buyer);record('测试支付事实重复仅记一次',paid['paymentState']=='PAID')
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
  bulkpreview=cmd('checkout.preview',{'selections':[{'listingId':offer['id'],'quantity':20,'quotationId':''}],'delivery':delivery},buyer);bulk=cmd('order.place',{'checkoutQuoteId':bulkpreview['id']},buyer)
  bank=cmd('payment.create',{'orderId':bulk['id'],'channel':'BANK'},buyer);voucher=cmd('payment.voucher',{'paymentId':bank['id'],'evidenceIds':[evidence(buyer,'PAYMENT')],'payerNote':'SCREENSHOT-ONLY'},buyer);record('上传银行水单不等于收款',request('GET','/api/resources/payments/'+bank['id'],token=buyer)['state']=='PENDING')
  cmd('order.cancel',{'orderId':bulk['id']},buyer);record('银行付款事实不明时进入CLOSING而非放库存',request('GET','/api/resources/orders/'+bulk['id'],token=buyer)['state']=='CLOSING')
  cmd('payment.closeUnpaid',{'orderId':bulk['id'],'paymentId':bank['id'],'bankCheckReference':'TEST-STATEMENT-CONFIRMED-NO-PAYMENT'},finance);record('核实未收款后才取消释放',request('GET','/api/resources/orders/'+bulk['id'],token=buyer)['state']=='CANCELLED')
  request('POST','/api/admin/run-jobs',{},root);record('本地Outbox消息实际落地Inbox',len(query('inbox',buyer)['items'])>0)
  server.stop();server.start();process_restart=True;record('服务进程确实停止并重新启动')
  cart_reload=request('GET','/api/cart',token=buyer);record('新进程从文件数据库重载购物车',cart_reload['items'][0]['quantity']==20)
  persisted=request('GET','/api/resources/orders/'+order['id'],token=buyer);record('新进程重载原订单与退款预算',persisted['refundBudget']['paidCents'][order['lines'][0]['lineId']]==3000000)
  replay=cmd('order.place',{'checkoutQuoteId':preview['id']},buyer,orderkey);record('重启后仍返回原幂等结果',replay['id']==order['id'])
  cmd('platform.roles',{'userId':users['reviewer']['userId'],'roles':[]},root);cmd('merchant.review',review,reviewer,expected=403);record('旧登录会话权限撤销立即生效')
  cmd('listing.suspend',{'listingId':lot['id'],'reason':'核对下架后成交证据留存'},seller)
  historical=request('GET',f'/api/order-media/{order["id"]}/{img}',token=buyer);record('商品下架后本人仍可读成交快照图片',historical.startswith(b'\x89PNG'))
  request('GET',f'/api/order-media/{order["id"]}/{img}',token=other,expected=404);record('历史成交图片仍有订单归属保护')
  request('GET',f'/api/order-media/{order["id"]}/{proof}',token=buyer,expected=404);record('历史图片接口不能读取无关营业资质')
  request('POST','/api/auth/logout',{},buyer);request('GET','/api/me',token=buyer,expected=401);record('注销后原会话不可继续使用')
  summary={'passed':len(checks),'failed':0,'checks':checks,'host':'JDK HttpServer with the SAME ApiRouter/Cases as Spring shell','storage':'FileUnitOfWork actual persisted JSON file','process_restart_executed':process_restart,'excluded':['Spring Boot runtime','MySQL','WeChat live payments','WeChat Developer Tools','real bank facts'],'test_money':'TEST channel; BANK only synthetic no-payment verification'}
 except Exception as e:
  summary={'passed':len(checks),'failed':1,'error':str(e),'checks':checks,'process_restart_executed':process_restart};print('FAIL',str(e));raise
 finally:
  (RESULTS/'http-summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2),encoding='utf-8')
  server.stop();server.log.flush();(RESULTS/'http-host.log').write_text((server.path/'server.log').read_text(encoding='utf-8',errors='replace'),encoding='utf-8');server.close()
if __name__=='__main__':run()
