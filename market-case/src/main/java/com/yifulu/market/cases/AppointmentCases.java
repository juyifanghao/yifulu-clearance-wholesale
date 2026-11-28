package com.yifulu.market.cases;
import com.yifulu.market.domain.shared.model.valobj.Actor;

import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.operations.model.aggregate.Records.Appointment;
import com.yifulu.market.types.Checks;
import java.util.Set;
import static com.yifulu.market.types.BusinessException.require;

/** 清仓看货预约。 */
public final class AppointmentCases {
    private final CaseSupport s;

    public AppointmentCases(CaseSupport support) {
        this.s = support;
    }

    public Appointment appointment(Actor actor, String key, Commands.AppointmentCreate command) {
        return s.write(actor, "RequestViewingAppointment", key, command, Appointment.class, tx -> {
        }, tx -> {
            s.lockActiveUser(tx, actor);
            s.requireSceneEnabled("CLEARANCE");
            var lot = tx.get(ClearanceLot.class, command.lotId());
            tx.get(Listing.class, lot.id()).purchasable();
            var merchant = tx.get(Merchant.class, lot.merchantId());
            merchant.sell(lot.category());
            s.requireSellerTypeAllowed(merchant.sellerType());
            require(s.now().isBefore(lot.expiresAt()), "LISTING_EXPIRED");
            require(
                    command.requestedAt().isAfter(s.now()) && command.requestedAt().isBefore(lot.expiresAt()),
                    "INVALID_APPOINTMENT_TIME");
            Checks.text(command.message(), "MESSAGE", 1000);
            var appointment = new Appointment(
                    s.id("apt"),
                    0,
                    actor.userId(),
                    lot.merchantId(),
                    lot.id(),
                    command.requestedAt(),
                    command.message(),
                    "REQUESTED",
                    "");
            tx.save(appointment, -1);
            s.emit(tx, actor, "ViewingAppointmentRequested", appointment);
            return appointment;
        });
    }

    public Appointment appointmentReply(Actor actor, String key, Commands.AppointmentReply command) {
        return s.write(
                actor,
                "ReplyViewingAppointment",
                key,
                command,
                Appointment.class,
                tx -> s.merchantAny(
                        tx,
                        actor,
                        tx.get(Appointment.class, command.appointmentId()).merchantId(),
                        Set.of("merchant.quote.reply", "merchant.clearance.edit")),
                tx -> {
                    s.requireSceneEnabled("CLEARANCE");
                    var old = tx.get(Appointment.class, command.appointmentId());
                    var merchant = tx.get(Merchant.class, old.merchantId());
                    s.requireSellerTypeAllowed(merchant.sellerType());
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
                    s.emit(tx, actor, "ViewingAppointmentReplied", appointment);
                    return appointment;
                });
    }

    public Appointment cancelAppointment(Actor actor, String key, Commands.AppointmentId command) {
        return s.write(
                actor,
                "CancelViewingAppointment",
                key,
                command,
                Appointment.class,
                tx -> {
                    var apt = tx.get(Appointment.class, command.appointmentId());
                    if (!apt.ownerId().equals(actor.userId())) {
                        s.merchantAny(
                                tx,
                                actor,
                                apt.merchantId(),
                                Set.of("merchant.quote.reply", "merchant.clearance.edit"));
                    }
                },
                tx -> {
                    var aptPeek = tx.get(Appointment.class, command.appointmentId());
                    if (aptPeek.ownerId().equals(actor.userId())) {
                        s.lockActiveUser(tx, actor);
                    } else {
                        s.merchantAny(
                                tx,
                                actor,
                                aptPeek.merchantId(),
                                Set.of("merchant.quote.reply", "merchant.clearance.edit"));
                    }
                    var old = tx.getForUpdate(Appointment.class, command.appointmentId());
                    var next = old.cancel();
                    tx.save(next, old.version());
                    s.emit(tx, actor, "ViewingAppointmentCancelled", next);
                    return next;
                });
    }
}
