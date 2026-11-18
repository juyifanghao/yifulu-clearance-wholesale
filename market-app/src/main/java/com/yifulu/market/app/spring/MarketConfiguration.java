package com.yifulu.market.app.spring;
import com.yifulu.market.app.RuntimeWiring;
import org.springframework.context.annotation.*;
import org.springframework.scheduling.annotation.*;
@Configuration
@EnableScheduling
public class MarketConfiguration {
    @Bean(destroyMethod="close")RuntimeWiring runtime(){return new RuntimeWiring(System.getenv());}
    @Bean JobRunner reliabilityJob(RuntimeWiring runtime){return new JobRunner(runtime);}
    public static class JobRunner {
        private final RuntimeWiring runtime;JobRunner(RuntimeWiring runtime){this.runtime=runtime;}
        @Scheduled(fixedDelayString="${market.jobs.delay:30000}")public void tick(){runtime.jobs.expire();runtime.jobs.dispatch();if(runtime.wechat!=null){var result=runtime.wechat.sweep();if(result.get("failures")>0)System.err.println("WeChat reconciliation requires attention: "+result);}}
    }
}
