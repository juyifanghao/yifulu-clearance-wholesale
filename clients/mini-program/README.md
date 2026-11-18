# 独立买家微信小程序（工程候选）

微信开发者工具导入本目录；替换project.config.json AppID和config.js API HTTPS合法域名。AppSecret只在后端环境变量。原易富路仅参考integration/yifulu-entry-example.js配置跳转，不能传旧OpenID作为身份。

默认禁用密码开发入口。无真实AppID时可在隔离开发环境临时设置allowDevelopmentPassword=true，使用后端预先注册的测试账号；发布必须关闭。微信支付入口取/api/health的实际能力，不存在客户端自标付款按钮。前端requestPayment结果后仍向服务端查单。

核心页面含双场景浏览、详情披露、清仓询价/看货、持久进货车、服务端预览/下单、微信及受控银行凭证入口、分批收货/自提、售后及申诉。图片上传使用JPEG/PNG≤2MiB；真机压缩/相册权限需验收。

已做语法/页面/命令契约检查及Mock控制器测试，不表示真机或微信实付通过。完整地址簿、账户注销、隐私政策授权页、精细地区/品类筛选仍是上线前工作。每单输入地址不是完整地址管理。无虚假评价、销量或模拟到账数据。
