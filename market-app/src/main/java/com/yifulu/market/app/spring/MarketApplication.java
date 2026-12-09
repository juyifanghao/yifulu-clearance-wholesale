package com.yifulu.market.app.spring;

import org.mybatis.spring.boot.autoconfigure.MybatisAutoConfiguration;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.autoconfigure.flyway.FlywayAutoConfiguration;
import org.springframework.boot.autoconfigure.jdbc.DataSourceAutoConfiguration;

@SpringBootApplication(scanBasePackages = {"com.yifulu.market.app.spring",
        "com.yifulu.market.trigger.http"}, exclude = {
                DataSourceAutoConfiguration.class,
                FlywayAutoConfiguration.class,
                MybatisAutoConfiguration.class})
public class MarketApplication {
    public static void main(String[] args) {
        SpringApplication.run(MarketApplication.class, args);
    }
}
