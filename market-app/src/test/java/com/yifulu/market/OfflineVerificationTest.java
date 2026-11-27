package com.yifulu.market;
import org.junit.jupiter.api.Test;
import com.yifulu.market.verification.*;
/** Maven 环境使用真正 JUnit 调用相同业务套件；离线执行日志不是该测试的执行证据。 */
class OfflineVerificationTest {
    @Test
    void domainCasesAndCrypto() throws Exception {
        CoreVerification.main(new String[0]);
        WechatVerification.main(new String[0]);
        Round4TradeAuthVerification.main(new String[0]);
    }
}
