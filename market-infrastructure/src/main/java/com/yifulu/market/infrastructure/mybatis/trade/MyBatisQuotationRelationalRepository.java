package com.yifulu.market.infrastructure.mybatis.trade;

import com.yifulu.market.domain.quotation.adapter.repository.QuotationRelationalRepository;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.quotation.model.valobj.QuotationErrorCode;
import com.yifulu.market.domain.quotation.model.valobj.QuotationState;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Clock;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import org.apache.ibatis.session.SqlSessionFactory;

/** 清仓议价报价单受控原生 MyBatis 仓储适配器（对应 quotation 表）。 */
public final class MyBatisQuotationRelationalRepository implements QuotationRelationalRepository {
    private static final String TABLE_NAME = "quotation";
    private static final String MESSAGE_COL = "message_enc";

    private final TradeTransactionManager txManager;
    private final FieldCryptoSupport cryptoSupport;
    private final Clock clock;

    public MyBatisQuotationRelationalRepository(
            SqlSessionFactory sessionFactory, FieldCryptoSupport cryptoSupport) {
        this(new TradeTransactionManager(sessionFactory), cryptoSupport, Clock.systemUTC());
    }

    public MyBatisQuotationRelationalRepository(
            TradeTransactionManager txManager, FieldCryptoSupport cryptoSupport) {
        this(txManager, cryptoSupport, Clock.systemUTC());
    }

    public MyBatisQuotationRelationalRepository(
            TradeTransactionManager txManager, FieldCryptoSupport cryptoSupport, Clock clock) {
        this.txManager = Objects.requireNonNull(txManager, "txManager");
        this.cryptoSupport = Objects.requireNonNull(cryptoSupport, "cryptoSupport");
        this.clock = Objects.requireNonNull(clock, "clock");
        MyBatisConfigurationGuard.verify(txManager.sessionFactory());
    }

    @Override
    public Optional<Quotation> findById(String quotationId) {
        if (TradeMyBatisSupport.isBlank(quotationId)) {
            return Optional.empty();
        }
        return txManager.inReadSnapshot(session -> {
            QuotationRow row = session.getMapper(QuotationMapper.class).selectById(quotationId);
            return row == null ? Optional.empty() : Optional.of(toDomain(row));
        });
    }

    @Override
    public Optional<Quotation> findByIdAndMerchantId(String quotationId, String merchantId) {
        if (TradeMyBatisSupport.isBlank(quotationId) || TradeMyBatisSupport.isBlank(merchantId)) {
            return Optional.empty();
        }
        return txManager.inReadSnapshot(session -> {
            QuotationRow row = session.getMapper(QuotationMapper.class)
                    .selectByIdAndMerchantId(quotationId, merchantId);
            return row == null ? Optional.empty() : Optional.of(toDomain(row));
        });
    }

    @Override
    public Optional<Quotation> findByIdAndOwnerId(String quotationId, String ownerId) {
        if (TradeMyBatisSupport.isBlank(quotationId) || TradeMyBatisSupport.isBlank(ownerId)) {
            return Optional.empty();
        }
        return txManager.inReadSnapshot(session -> {
            QuotationRow row = session.getMapper(QuotationMapper.class)
                    .selectByIdAndOwnerId(quotationId, ownerId);
            return row == null ? Optional.empty() : Optional.of(toDomain(row));
        });
    }

    @Override
    public void insert(Quotation quotation) {
        Objects.requireNonNull(quotation, "quotation");
        String orderId = validateAndNormalizeOrderId(quotation);
        LocalDateTime now = TradeMyBatisSupport.nowUtc(clock);
        String messageEnc = cryptoSupport.encryptField(TABLE_NAME, quotation.id(), MESSAGE_COL, quotation.message());
        QuotationRow row = new QuotationRow(
                quotation.id(),
                quotation.version(),
                quotation.ownerId(),
                quotation.merchantId(),
                quotation.lotId(),
                quotation.lotVersion(),
                quotation.saleMode(),
                quotation.quantity(),
                quotation.goodsTotalCents(),
                messageEnc,
                quotation.state(),
                TradeMyBatisSupport.toUtcDateTime(quotation.expiresAt()),
                orderId,
                now,
                now);
        txManager.inWriteSession(session -> {
            session.getMapper(QuotationMapper.class).insert(row);
            return null;
        });
    }

    @Override
    public void updateWithOptimisticLock(Quotation quotation, long expectedVersion) {
        Objects.requireNonNull(quotation, "quotation");
        TradeMyBatisSupport.requireValidExpectedVersion(expectedVersion);
        String orderId = validateAndNormalizeOrderId(quotation);
        LocalDateTime now = TradeMyBatisSupport.nowUtc(clock);
        String messageEnc = cryptoSupport.encryptField(TABLE_NAME, quotation.id(), MESSAGE_COL, quotation.message());
        LocalDateTime expiresAt = TradeMyBatisSupport.toUtcDateTime(quotation.expiresAt());
        txManager.inWriteSession(session -> {
            QuotationMapper mapper = session.getMapper(QuotationMapper.class);
            int affected = quotation.stateEnum() == QuotationState.CONSUMED
                    ? mapper.consumeOptimistic(
                            quotation.id(),
                            quotation.goodsTotalCents(),
                            messageEnc,
                            quotation.state(),
                            expiresAt,
                            orderId,
                            now,
                            expectedVersion)
                    : mapper.updateOptimistic(
                            quotation.id(),
                            quotation.goodsTotalCents(),
                            messageEnc,
                            quotation.state(),
                            expiresAt,
                            orderId,
                            now,
                            expectedVersion);
            if (affected == 0) {
                throw new BusinessException(CommonErrorCode.VERSION_CONFLICT);
            }
            return null;
        });
    }

    @Override
    public List<Quotation> listByOwnerAndState(String ownerId, QuotationState state, int limit) {
        int checkedLimit = TradeMyBatisSupport.validateLimit(limit);
        if (TradeMyBatisSupport.isBlank(ownerId)) {
            return List.of();
        }
        return txManager.inReadSnapshot(session -> {
            QuotationMapper mapper = session.getMapper(QuotationMapper.class);
            List<QuotationRow> rows = state == null
                    ? mapper.selectByOwner(ownerId, checkedLimit)
                    : mapper.selectByOwnerAndState(ownerId, state.name(), checkedLimit);
            return toDomainList(rows);
        });
    }

    @Override
    public List<Quotation> listByMerchantAndState(String merchantId, QuotationState state, int limit) {
        int checkedLimit = TradeMyBatisSupport.validateLimit(limit);
        if (TradeMyBatisSupport.isBlank(merchantId)) {
            return List.of();
        }
        return txManager.inReadSnapshot(session -> {
            QuotationMapper mapper = session.getMapper(QuotationMapper.class);
            List<QuotationRow> rows = state == null
                    ? mapper.selectByMerchant(merchantId, checkedLimit)
                    : mapper.selectByMerchantAndState(merchantId, state.name(), checkedLimit);
            return toDomainList(rows);
        });
    }

    @Override
    public List<Quotation> listByLotAndState(String lotId, QuotationState state, int limit) {
        int checkedLimit = TradeMyBatisSupport.validateLimit(limit);
        if (TradeMyBatisSupport.isBlank(lotId)) {
            return List.of();
        }
        return txManager.inReadSnapshot(session -> {
            QuotationMapper mapper = session.getMapper(QuotationMapper.class);
            List<QuotationRow> rows = state == null
                    ? mapper.selectByLot(lotId, checkedLimit)
                    : mapper.selectByLotAndState(lotId, state.name(), checkedLimit);
            return toDomainList(rows);
        });
    }

    private List<Quotation> toDomainList(List<QuotationRow> rows) {
        var result = new ArrayList<Quotation>(rows.size());
        for (QuotationRow row : rows) {
            result.add(toDomain(row));
        }
        return List.copyOf(result);
    }

    private Quotation toDomain(QuotationRow row) {
        String message = cryptoSupport.decryptField(TABLE_NAME, row.id(), MESSAGE_COL, row.messageEnc());
        return new Quotation(
                row.id(),
                row.version(),
                row.ownerId(),
                row.merchantId(),
                row.lotId(),
                row.lotVersion(),
                row.saleMode(),
                row.quantity(),
                row.goodsTotalCents(),
                message,
                row.state(),
                TradeMyBatisSupport.toInstant(row.expiresAt()),
                row.orderId());
    }

    private static String validateAndNormalizeOrderId(Quotation quotation) {
        String rawOrderId = quotation.orderId();
        String normalizedOrderId = TradeMyBatisSupport.isBlank(rawOrderId) ? null : rawOrderId;
        if (quotation.stateEnum() == QuotationState.CONSUMED) {
            if (normalizedOrderId == null) {
                throw new BusinessException(QuotationErrorCode.INVALID_QUOTE_BINDING);
            }
        } else if (normalizedOrderId != null || (rawOrderId != null && !rawOrderId.isEmpty())) {
            throw new BusinessException(QuotationErrorCode.INVALID_QUOTE_BINDING);
        }
        return normalizedOrderId;
    }
}
