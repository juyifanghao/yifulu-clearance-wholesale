package com.yifulu.market.app.spring;

import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;

/**
 * Vite 产物没有目录级 welcome page，显式提供稳定入口。
 * 产物使用相对资源路径（base "./"），因此 /console 先重定向到 /console/，
 * 确保相对静态资源解析到 /console/assets/*，并与 LocalServer 行为一致。
 */
@Controller
public class ConsoleController {
    @GetMapping("/")
    public String root() {
        return "redirect:/console/";
    }

    @GetMapping("/console")
    public String consoleWithoutSlash() {
        return "redirect:/console/";
    }

    @GetMapping("/console/")
    public String console() {
        return "forward:/console/index.html";
    }
}
