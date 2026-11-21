package com.yifulu.market.app.spring;

import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;

/** Vite 产物没有目录级 welcome page，显式提供稳定入口。 */
@Controller
public class ConsoleController {
    @GetMapping({"/console", "/console/"})
    public String console() {
        return "forward:/console/index.html";
    }
}
