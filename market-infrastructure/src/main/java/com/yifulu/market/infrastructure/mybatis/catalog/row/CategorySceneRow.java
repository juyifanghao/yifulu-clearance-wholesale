package com.yifulu.market.infrastructure.mybatis.catalog.row;

/** 类目适用市场场景子表行对象（对应 category_scene）。 */
public record CategorySceneRow(
        String categoryCode,
        String scene) {}
