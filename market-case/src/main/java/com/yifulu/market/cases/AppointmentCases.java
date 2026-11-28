package com.yifulu.market.cases;

import com.yifulu.market.domain.catalog.ClearanceLot;
import com.yifulu.market.domain.catalog.Listing;
import com.yifulu.market.domain.merchant.Merchant;
import com.yifulu.market.domain.operations.Records.Appointment;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.types.Checks;
import java.util.Set;
import static com.yifulu.market.types.BusinessException.require;

/** 清仓看货预约。 */
public final class AppointmentCases {
    private final CaseSupport caseSupport;

    public AppointmentCases(CaseSupport support) {
        this.caseSupport = support;
    }

    public Appointment appointment(Actor buyer, String key, Commands.AppointmentCreate command) {
        return caseSupport.write(buyer, "RequestViewingAppointment", key, command, Appointment.class, tx -> {
        }, tx -> {
            caseSupport.lockActiveUser(tx, buyer);
            caseSupport.requireSceneEnabled("CLEARANCE");
            var lot = tx.get(ClearanceLot.class, command.lotId());
            tx.get(Listing.class, lot.id()).purchasable();
            var merchant = tx.get(Merchant.class, lot.merchantId());
            merchant.sell(lot.category());
            caseSupport.requireSellerTypeAllowed(merchant.sellerType());
            require(caseSupport.now().isBefore(lot.expiresAt()), "LISTING_EXPIRED");
            require(
                    command.requestedAt().isAfter(caseSupport.now()) && command.requestedAt().isBefore(lot.expiresAt()),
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
        });
    }

    public Appointment appointmentReply(Actor merchantOperator, String key, Commands.AppointmentReply command) {
        return caseSupport.write(
                merchantOperator,
                "ReplyViewingAppointment",
                key,
                command,
                Appointment.class,
                tx -> caseSupport.merchantAny(
                        tx,
                        merchantOperator,
                        tx.get(Appointment.class, command.appointmentId()).merchantId(),
                        Set.of("merchant.quote.reply", "merchant.clearance.edit")),
                tx -> {
                    caseSupport.requireSceneEnabled("CLEARANCE");
                    var old = tx.get(Appointment.class, command.appointmentId());
                    var merchant = tx.get(Merchant.class, old.merchantId());
                    caseSupport.requireSellerTypeAllowed(merchant.sellerType());
                    require(old.state().equals("REQUESTED"), "APPOINTMENT_ALREADY_REPLIED");
                    Checks.text(command.reply(), "REPLY", 1000);
                    var appointment = new Appointment(
                            old.id(),
                            old.version() + 1,
                            old.ownerId(),
                            old.merchantId(),
                            old.lotId(),
                            old.requestedAt(),
                            old.message(),
                            command.accept() ? "ACCEPTED" : "DECLINED",
                            command.reply());
                    tx.save(appointment, old.version());
                    caseSupport.emit(tx, merchantOperator, "ViewingAppointmentReplied", appointment);
                    return appointment;
                });
    }

    public Appointment cancelAppointment(Actor actor, String key, Commands.AppointmentId command) {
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
