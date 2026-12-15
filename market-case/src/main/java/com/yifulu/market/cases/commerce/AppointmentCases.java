package com.yifulu.market.cases.commerce;

import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.shared.CaseRuntime;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.CommandId;
import com.yifulu.market.cases.shared.CommandKernel;
import com.yifulu.market.cases.shared.CommandValidation;
import com.yifulu.market.cases.shared.EventJournal;
import com.yifulu.market.cases.shared.IdempotentCommand;
import com.yifulu.market.cases.shared.RetryOnDeadlock;
import com.yifulu.market.api.dto.trade.AppointmentCreateRequestDTO;
import com.yifulu.market.api.dto.trade.AppointmentIdRequestDTO;
import com.yifulu.market.api.dto.trade.AppointmentReplyRequestDTO;
import com.yifulu.market.domain.catalog.model.valobj.ClearanceSaleMode;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.catalog.model.valobj.CatalogErrorCode;
import com.yifulu.market.domain.inventory.model.valobj.InventoryErrorCode;
import com.yifulu.market.domain.merchant.model.valobj.MerchantErrorCode;
import com.yifulu.market.domain.operations.model.valobj.OperationsErrorCode;
import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.operations.model.aggregate.Appointment;
import com.yifulu.market.domain.operations.model.valobj.AppointmentState;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CommonErrorCode;
import java.util.Objects;
import java.util.Set;
import static com.yifulu.market.types.BusinessException.require;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/** 清仓看货预约。 */
@Service
public class AppointmentCases {
    private final CommandKernel commandKernel;
    private final ActorAuthorization authorization;
    private final EventJournal eventJournal;
    private final CaseRuntime runtime;

    public AppointmentCases(CaseSupport support) {
        this(support, support, support, support);
    }

    @Autowired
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

    @RetryOnDeadlock
    @IdempotentCommand(command = "RequestViewingAppointment")
    public Appointment appointment(Actor buyer, String key, AppointmentCreateRequestDTO command) {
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
                    CommandValidation validation = runtime.validation();
                    validation.requireSceneEnabled("CLEARANCE");
                    ClearanceLot lot = tx.get(ClearanceLot.class, command.lotId());
                    lot.purchasable();
                    Merchant merchant = tx.get(Merchant.class, lot.merchantId());
                    merchant.sell(lot.category());
                    validation.requireSellerTypeAllowed(merchant.sellerType());
                    validation.requireCategory(tx, lot.category(), "CLEARANCE");
                    validation.requireActiveDropshipSupplier(
                            tx, lot.merchantId(), lot.fulfillmentMode(), lot.supplierId());
                    InventoryItem stock = tx.get(InventoryItem.class, lot.stockId());
                    require(stock.available() > 0,
                            lot.saleModeEnum() == ClearanceSaleMode.TAKE_ALL && stock.sold() > 0
                                    ? (ErrorCode) CatalogErrorCode.LOT_ALREADY_SOLD
                                    : InventoryErrorCode.OUT_OF_STOCK);
                    require(runtime.now().isBefore(lot.expiresAt()), CatalogErrorCode.LISTING_EXPIRED);
                    require(
                            command.requestedAt() != null
                                    && command.requestedAt().isAfter(runtime.now())
                                    && command.requestedAt().isBefore(lot.expiresAt()),
                            OperationsErrorCode.INVALID_APPOINTMENT_TIME);
                    Checks.text(command.message(), "MESSAGE", 1000);
                    String contactPhone = command.contactPhone() == null ? "" : command.contactPhone().strip();
                    if (!contactPhone.isEmpty()) {
                        require(contactPhone.matches("^1[3-9]\\d{9}$"), CommonErrorCode.INVALID_PHONE);
                    }
                    var appointment = new Appointment(
                            runtime.id("apt"),
                            0,
                            buyer.userId(),
                            lot.merchantId(),
                            lot.id(),
                            command.requestedAt(),
                            command.message(),
                            AppointmentState.REQUESTED.name(),
                            "",
                            contactPhone);
                    tx.save(appointment, -1);
                    eventJournal.emit(tx, buyer, OutboxEventType.VIEWING_APPOINTMENT_REQUESTED, appointment);
                    return appointment;
                },
                (tx, committed) -> authorization.owner(buyer, committed));
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "ReplyViewingAppointment")
    public Appointment appointmentReply(Actor merchantOperator, String key, AppointmentReplyRequestDTO command) {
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
                    var appointment = old.respond(command.accept(), command.reply());
                    if (command.accept()) {
                        require(merchant.isActive(), MerchantErrorCode.MERCHANT_NOT_ACTIVE);
                        ClearanceLot lot = tx.get(ClearanceLot.class, old.lotId());
                        lot.purchasable();
                        merchant.sell(lot.category());
                        runtime.validation().requireCategory(tx, lot.category(), "CLEARANCE");
                        runtime.validation().requireActiveDropshipSupplier(
                                tx, lot.merchantId(), lot.fulfillmentMode(), lot.supplierId());
                        InventoryItem stock = tx.get(InventoryItem.class, lot.stockId());
                        require(stock.available() > 0,
                                lot.saleModeEnum() == ClearanceSaleMode.TAKE_ALL && stock.sold() > 0
                                        ? (ErrorCode) CatalogErrorCode.LOT_ALREADY_SOLD
                                        : InventoryErrorCode.OUT_OF_STOCK);
                        require(runtime.now().isBefore(lot.expiresAt()), CatalogErrorCode.LISTING_EXPIRED);
                        require(old.requestedAt() != null && runtime.now().isBefore(old.requestedAt()),
                                OperationsErrorCode.INVALID_APPOINTMENT_TIME);
                    }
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

    @RetryOnDeadlock
    @IdempotentCommand(command = "CancelViewingAppointment")
    public Appointment cancelAppointment(Actor actor, String key, AppointmentIdRequestDTO command) {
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
