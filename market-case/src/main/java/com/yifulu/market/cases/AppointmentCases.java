package com.yifulu.market.cases;
import com.yifulu.market.api.dto.ScalarRequests;

import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.operations.model.aggregate.Records.Appointment;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import java.util.Set;
import static com.yifulu.market.types.BusinessException.require;

/** 清仓看货预约。 */
public final class AppointmentCases {
    private final CaseSupport caseSupport;

    public AppointmentCases(CaseSupport support) {
        this.caseSupport = support;
    }

    public Appointment appointment(Actor buyer, String key, ScalarRequests.AppointmentCreate command) {
        return caseSupport.write(
                buyer,
                "RequestViewingAppointment",
                key,
                command,
                Appointment.class,
                tx -> {
                },
                tx -> {
                    caseSupport.lockActiveUser(tx, buyer);
                    caseSupport.requireSceneEnabled("CLEARANCE");
                    var lot = tx.get(ClearanceLot.class, command.lotId());
                    var listing = tx.get(Listing.class, lot.id());
                    listing.purchasable();
                    var merchant = tx.get(Merchant.class, lot.merchantId());
                    merchant.sell(lot.category());
                    caseSupport.requireSellerTypeAllowed(merchant.sellerType());
                    caseSupport.requireCategory(tx, lot.category(), "CLEARANCE");
                    if (lot.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP) {
                        var supplier = tx.find(Supplier.class, lot.supplierId())
                                .orElseThrow(() -> new BusinessException("SUPPLIER_DISABLED"));
                        require(supplier.merchantId().equals(lot.merchantId()) && supplier.active(),
                                "SUPPLIER_DISABLED");
                    }
                    var stock = tx.get(InventoryItem.class, listing.stockId());
                    require(stock.available() > 0,
                            lot.saleMode().equals("TAKE_ALL") && stock.sold() > 0
                                    ? "LOT_ALREADY_SOLD"
                                    : "OUT_OF_STOCK");
                    require(caseSupport.now().isBefore(lot.expiresAt()), "LISTING_EXPIRED");
                    require(
                            command.requestedAt().isAfter(caseSupport.now())
                                    && command.requestedAt().isBefore(lot.expiresAt()),
                            "INVALID_APPOINTMENT_TIME");
                    Checks.text(command.message(), "MESSAGE", 1000);
                    var appointment = new Appointment(
                            caseSupport.id("apt"),
                            0,
                            buyer.userId(),
                            lot.merchantId(),
                            lot.id(),
                            command.requestedAt(),
                            command.message(),
                            "REQUESTED",
                            "");
                    tx.save(appointment, -1);
                    caseSupport.emit(tx, buyer, "ViewingAppointmentRequested", appointment);
                    return appointment;
                },
                (tx, committed) -> {
                    caseSupport.owner(buyer, committed);
                    caseSupport.requireSceneEnabled("CLEARANCE");
                    caseSupport.requireSellerTypeAllowed(tx.get(Merchant.class, committed.merchantId()).sellerType());
                    var committedLot = tx.find(ClearanceLot.class, committed.lotId());
                    if (committedLot.isPresent()) {
                        caseSupport.requireCategory(tx, committedLot.get().category(), "CLEARANCE");
                        if (committedLot.get().fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP) {
                            var supplier = tx.find(Supplier.class, committedLot.get().supplierId())
                                    .orElseThrow(() -> new BusinessException("SUPPLIER_DISABLED"));
                            require(supplier.merchantId().equals(committedLot.get().merchantId()) && supplier.active(),
                                    "SUPPLIER_DISABLED");
                        }
                    }
                });
    }

    public Appointment appointmentReply(Actor merchantOperator, String key, ScalarRequests.AppointmentReply command) {
        return caseSupport.write(
                merchantOperator,
                "ReplyViewingAppointment",
                key,
                command,
                Appointment.class,
                tx -> {
                    var existing = tx.get(Appointment.class, command.appointmentId());
                    var merchant = caseSupport.merchantAny(
                            tx,
                            merchantOperator,
                            existing.merchantId(),
                            Set.of("merchant.quote.reply", "merchant.clearance.edit"));
                    caseSupport.requireSceneEnabled("CLEARANCE");
                    caseSupport.requireSellerTypeAllowed(merchant.sellerType());
                    if (command.accept()) {
                        require(merchant.state().equals("ACTIVE"), "MERCHANT_NOT_ACTIVE");
                    }
                },
                tx -> {
                    caseSupport.requireSceneEnabled("CLEARANCE");
                    var old = tx.getForUpdate(Appointment.class, command.appointmentId());
                    var merchant = tx.get(Merchant.class, old.merchantId());
                    caseSupport.requireSellerTypeAllowed(merchant.sellerType());
                    if (command.accept()) {
                        require(merchant.state().equals("ACTIVE"), "MERCHANT_NOT_ACTIVE");
                    }
                    var appointment = old.respond(command.accept(), command.reply());
                    tx.save(appointment, old.version());
                    caseSupport.emit(tx, merchantOperator, "ViewingAppointmentReplied", appointment);
                    return appointment;
                });
    }

    public Appointment cancelAppointment(Actor actor, String key, ScalarRequests.AppointmentId command) {
        return caseSupport.write(
                actor,
                "CancelViewingAppointment",
                key,
                command,
                Appointment.class,
                tx -> {
                    var apt = tx.get(Appointment.class, command.appointmentId());
                    if (!apt.ownerId().equals(actor.userId())) {
                        caseSupport.merchantAny(
                                tx,
                                actor,
                                apt.merchantId(),
                                Set.of("merchant.quote.reply", "merchant.clearance.edit"));
                    }
                },
                tx -> {
                    var aptPeek = tx.get(Appointment.class, command.appointmentId());
                    if (aptPeek.ownerId().equals(actor.userId())) {
                        caseSupport.lockActiveUser(tx, actor);
                    } else {
                        caseSupport.merchantAny(
                                tx,
                                actor,
                                aptPeek.merchantId(),
                                Set.of("merchant.quote.reply", "merchant.clearance.edit"));
                    }
                    var old = tx.getForUpdate(Appointment.class, command.appointmentId());
                    var next = old.cancel();
                    tx.save(next, old.version());
                    caseSupport.emit(tx, actor, "ViewingAppointmentCancelled", next);
                    return next;
                });
    }
}
