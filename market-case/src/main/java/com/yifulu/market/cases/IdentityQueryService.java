package com.yifulu.market.cases;

import com.yifulu.market.domain.shared.Actor;
import java.util.*;

/** 当前身份与可进入工作空间。 */
public final class IdentityQueryService {
    private final CaseSupport s;

    public IdentityQueryService(CaseSupport support) {
        this.s = support;
    }

    public Map<String, Object> me(Actor actor) {
        return s.uow.readOnly(tx -> {
            var context = s.accessContext(tx, actor);
            var merchants = new ArrayList<Map<String, Object>>();
            context.merchants().values().forEach(merchant -> merchants.add(Map.of(
                    "id", merchant.merchantId(),
                    "name", merchant.merchantName(),
                    "state", merchant.merchantState(),
                    "owner", merchant.owner(),
                    "roles", merchant.roles(),
                    "permissions", merchant.permissions(),
                    "revision", merchant.revision()
            )));
            var buyerOrganizations = new ArrayList<Map<String, Object>>();
            for (var organization : s.accessibleBuyerOrganizations(tx, actor)) {
                buyerOrganizations.add(Map.of(
                        "id", organization.id(),
                        "name", organization.legalName(),
                        "subjectType", organization.subjectType(),
                        "verificationStatus", organization.verificationStatus(),
                        "owner", organization.ownerId().equals(context.userId()),
                        "roles", s.buyerOrgRoles(tx, actor, organization.id()),
                        "permissions", s.buyerOrgPermissions(tx, actor, organization.id()),
                        "revision", s.permissionRevision(tx, "BUYER_ORG", organization.id())
                ));
            }
            var workspaces = context.availableWorkspaces().stream().map(Enum::name).sorted().toList();
            return Map.of(
                    "id", context.userId(),
                    "login", context.login(),
                    "workspaces", workspaces,
                    "platformRoles", context.platformRoles(),
                    "permissions", context.platformPermissions(),
                    "platformRevision", context.platformRevision(),
                    "merchants", merchants,
                    "buyerOrganizations", buyerOrganizations
            );
        });
    }
}

