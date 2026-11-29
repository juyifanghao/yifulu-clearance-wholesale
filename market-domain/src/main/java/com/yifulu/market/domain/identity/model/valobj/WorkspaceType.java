package com.yifulu.market.domain.identity.model.valobj;

/** 服务端受控工作空间枚举；仅作作用域语义区分，不信任客户端传入的 workspace 参数。 */
public enum WorkspaceType {
    PLATFORM, MERCHANT, SUPPLIER, BUYER
}
