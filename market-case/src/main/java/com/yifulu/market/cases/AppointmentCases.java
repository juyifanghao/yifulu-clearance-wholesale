package com.yifulu.market.cases;

import com.yifulu.market.domain.catalog.model.valobj.ClearanceSaleMode;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.catalog.model.valobj.CatalogErrorCode;
import com.yifulu.market.domain.inventory.model.valobj.InventoryErrorCode;
import com.yifulu.market.domain.merchant.model.valobj.MerchantErrorCode;
import com.yifulu.market.domain.operations.model.valobj.OperationsErrorCode;
import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.operations.model.aggregate.Appointment;
import com.yifulu.market.domain.operations.model.valobj.AppointmentState;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import java.util.Objects;
import java.util.Set;
import static com.yifulu.market.types.BusinessException.require;

/** 清仓看货预约。 */
public final class AppointmentCases {
    private final CommandKernel commandKernel;
    private final ActorAuthorization authorization;
    private final EventJournal eventJournal;
    private final CaseRuntime runtime;

    public AppointmentCases(CaseSupport support) {
        this(support, support, support, support);
    }

    public AppointmentCases(
            CommandKernel commandKernel,
            ActorAuthorization authorization,
            EventJournal eventJournal,
            CaseRuntime runtime) {
        this.commandKernel = Objects.requireNonNull(commandKernel, "commandKernel");
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.eventJournal = Objects.requireNonNull(eventJournal, "eventJournal");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
    }

    public Appointment appointment(Actor buyer, String key, ScalarRequests.AppointmentCreate command) {
        return commandKernel.write(
                buyer,
                CommandId.APPOINTMENT_REQUEST,
                key,
                command,
                Appointment.class,
                tx -> {
                },
                tx -> {
                    authorization.lockActiveUser(tx, buyer);
                    runtime.validation().requireSceneEnabled("CLEARANCE");
                    var lot = tx.get(ClearanceLot.class, command.lotId());
                    var listing = tx.get(Listing.class, lot.id());
                    listing.purchasable();
                    var merchant = tx.get(Merchant.class, lot.merchantId());
                    merchant.sell(lot.category());
                    runtime.validation().requireSellerTypeAllowed(merchant.sellerType());
                    runtime.validation().requireCategory(tx, lot.category(), "CLEARANCE");
                    if (lot.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP) {
                        var supplier = tx.find(Supplier.class, lot.supplierId())
                                .orElseThrow(() -> new BusinessException(MerchantErrorCode.SUPPLIER_DISABLED));
                        require(supplier.merchantId().equals(lot.merchantId()) && supplier.active(),
                                MerchantErrorCode.SUPPLIER_DISABLED);
                    }
                    var stock = tx.get(InventoryItem.class, listing.stockId());
                    require(stock.available() > 0,
                            lot.saleModeEnum() == ClearanceSaleMode.TAKE_ALL && stock.sold() > 0
                                    ? (ErrorCode) CatalogErrorCode.LOT_ALREADY_SOLD
                                    : InventoryErrorCode.OUT_OF_STOCK);
                    require(runtime.now().isBefore(lot.expiresAt()), CatalogErrorCode.LISTING_EXPIRED);
                    require(
                            command.requestedAt().isAfter(runtime.now())
                                    && command.requestedAt().isBefore(lot.expiresAt()),
                            OperationsErrorCode.INVALID_APPOINTMENT_TIME);
                    Checks.text(command.message(), "MESSAGE", 1000);
                    var appointment = new Appointment(
                            runtime.id("apt"),
                            0,
                            buyer.userId(),
                            lot.merchantId(),
                            lot.id(),
                            command.requestedAt(),
                            command.message(),
                            AppointmentState.REQUESTED.name(),
                            "");
                    tx.save(appointment, -1);
                    eventJournal.emit(tx, buyer, OutboxEventType.VIEWING_APPOINTMENT_REQUESTED, appointment);
                    return appointment;
                },
                (tx, committed) -> authorization.owner(buyer, committed));
    }

    public Appointment appointmentReply(Actor merchantOperator, String key, ScalarRequests.AppointmentReply command) {
        return commandKernel.write(
                merchantOperator,
                CommandId.APPOINTMENT_REPLY,
                key,
                command,
                Appointment.class,
                tx -> {
                    var existing = tx.get(Appointment.class, command.appointmentId());
                    authorization.merchantAny(
                            tx,
                            merchantOperator,
                            existing.merchantId(),
                            Set.of(PermissionCatalog.MERCHANT_QUOTE_REPLY, PermissionCatalog.MERCHANT_CLEARANCE_EDIT));
                },
                tx -> {
                    runtime.validation().requireSceneEnabled("CLEARANCE");
                    var old = tx.getForUpdate(Appointment.class, command.appointmentId());
                    var merchant = tx.get(Merchant.class, old.merchantId());
                    runtime.validation().requireSellerTypeAllowed(merchant.sellerType());
                    if (command.accept()) {
                        require(merchant.isActive(), MerchantErrorCode.MERCHANT_NOT_ACTIVE);
                    }
                    var appointment = old.respond(command.accept(), command.reply());
                    tx.save(appointment, old.version());
                    eventJournal.emit(tx, merchantOperator, OutboxEventType.VIEWING_APPOINTMENT_REPLIED, appointment);
                    return appointment;
                },
                (tx, committed) -> authorization.merchantAny(
                        tx,
                        merchantOperator,
                        committed.merchantId(),
                        Set.of(PermissionCatalog.MERCHANT_QUOTE_REPLY, PermissionCatalog.MERCHANT_CLEARANCE_EDIT)));
    }

    public Appointment cancelAppointment(Actor actor, String key, ScalarRequests.AppointmentId command) {
        return commandKernel.write(
                actor,
                CommandId.APPOINTMENT_CANCEL,
                key,
                command,
                Appointment.class,
                tx -> {
                    var apt = tx.get(Appointment.class, command.appointmentId());
                    if (!apt.ownerId().equals(actor.userId())) {
                        authorization.merchantAny(
                                tx,
                                actor,
                                apt.merchantId(),
                                Set.of(PermissionCatalog.MERCHANT_QUOTE_REPLY,
                                        PermissionCatalog.MERCHANT_CLEARANCE_EDIT));
                    }
                },
                tx -> {
                    var aptPeek = tx.get(Appointment.class, command.appointmentId());
                    if (aptPeek.ownerId().equals(actor.userId())) {
                        authorization.lockActiveUser(tx, actor);
                    } else {
                        authorization.merchantAny(
                                tx,
                                actor,
                                aptPeek.merchantId(),
                                Set.of(PermissionCatalog.MERCHANT_QUOTE_REPLY,
                                        PermissionCatalog.MERCHANT_CLEARANCE_EDIT));
                    }
                    var old = tx.getForUpdate(Appointment.class, command.appointmentId());
                    var next = old.cancel();
                    tx.save(next, old.version());
                    eventJournal.emit(tx, actor, OutboxEventType.VIEWING_APPOINTMENT_CANCELLED, next);
                    return next;
                });
    }
}
