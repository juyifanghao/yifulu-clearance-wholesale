package com.yifulu.market.infrastructure.mybatis.catalog.query;

/** 店内目录检索单商家主键点查的公开名称轻量投影（仅允许单一规范构造器以兼容 MyBatis 自动映射）。 */
public record MerchantSearchNamesRow(String legalName, String shopName) {}
