package com.yifulu.market.infrastructure.mybatis.trade;

import com.yifulu.market.domain.cart.adapter.repository.CartRelationalRepository;
import com.yifulu.market.domain.cart.model.aggregate.Cart;
import com.yifulu.market.infrastructure.mybatis.SpringMyBatisTx;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Clock;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import org.apache.ibatis.session.SqlSessionFactory;

/** 批发进货车受控原生 MyBatis 仓储适配器（对应 cart 与 cart_item，采用显式 sort_order 保序）。 */
public final class MyBatisCartRelationalRepository implements CartRelationalRepository {
    private static final int BATCH_SIZE = 200;

    private final SpringMyBatisTx tx;
    private final Clock clock;

    public MyBatisCartRelationalRepository(SqlSessionFactory sessionFactory) {
        this(SpringMyBatisTx.of(sessionFactory), Clock.systemUTC());
    }

    public MyBatisCartRelationalRepository(SpringMyBatisTx tx) {
        this(tx, Clock.systemUTC());
    }

    public MyBatisCartRelationalRepository(SpringMyBatisTx tx, Clock clock) {
        this.tx = Objects.requireNonNull(tx, "tx");
        this.clock = Objects.requireNonNull(clock, "clock");
    }

    @Override
    public Optional<Cart> findByOwnerId(String ownerId) {
        if (TradeMyBatisSupport.isBlank(ownerId)) {
            return Optional.empty();
        }
        return TradeMyBatisSupport.inReadSnapshot(tx, session -> {
            CartMapper mapper = session.getMapper(CartMapper.class);
            CartRow header = mapper.selectCartByOwnerId(ownerId);
            return assembleCart(mapper, header);
        });
    }

    @Override
    public Optional<Cart> findById(String cartId) {
        if (TradeMyBatisSupport.isBlank(cartId)) {
            return Optional.empty();
        }
        return TradeMyBatisSupport.inReadSnapshot(tx, session -> {
            CartMapper mapper = session.getMapper(CartMapper.class);
            CartRow header = mapper.selectCartById(cartId);
            return assembleCart(mapper, header);
        });
    }

    public Optional<Cart> findByIdForUpdate(String cartId) {
        return TradeMyBatisSupport.inActiveWriteSession(tx, session -> {
            if (TradeMyBatisSupport.isBlank(cartId)) {
                return Optional.empty();
            }
            CartMapper mapper = session.getMapper(CartMapper.class);
            CartRow header = mapper.selectCartByIdForUpdate(cartId);
            return assembleCart(mapper, header);
        });
    }

    @Override
    public void insert(Cart cart) {
        Objects.requireNonNull(cart, "cart");
        LocalDateTime now = TradeMyBatisSupport.nowUtc(clock);
        TradeMyBatisSupport.inWriteSession(tx, session -> {
            CartMapper mapper = session.getMapper(CartMapper.class);
            mapper.insertCart(new CartRow(cart.id(), cart.version(), cart.ownerId(), now));
            insertItemsIfPresent(mapper, cart, now);
            return null;
        });
    }

    @Override
    public void updateWithOptimisticLock(Cart cart, long expectedVersion) {
        Objects.requireNonNull(cart, "cart");
        TradeMyBatisSupport.requireValidExpectedVersion(expectedVersion);
        LocalDateTime now = TradeMyBatisSupport.nowUtc(clock);
        TradeMyBatisSupport.inWriteSession(tx, session -> {
            CartMapper mapper = session.getMapper(CartMapper.class);
            int affected = mapper.updateCartOptimistic(cart.id(), now, expectedVersion);
            if (affected == 0) {
                throw new BusinessException(CommonErrorCode.VERSION_CONFLICT);
            }
            syncItemsDiff(mapper, cart, now);
            return null;
        });
    }

    private static Optional<Cart> assembleCart(CartMapper mapper, CartRow header) {
        if (header == null) {
            return Optional.empty();
        }
        List<CartItemRow> itemRows = mapper.selectItemsByCartId(header.id());
        var items = new ArrayList<Cart.Item>(itemRows.size());
        for (CartItemRow row : itemRows) {
            items.add(new Cart.Item(
                    row.listingId(),
                    row.merchantId(),
                    row.quantity(),
                    row.seenVersion(),
                    row.selected()));
        }
        return Optional.of(new Cart(header.id(), header.version(), header.ownerId(), items));
    }

    private static void insertItemsIfPresent(CartMapper mapper, Cart cart, LocalDateTime now) {
        List<CartItemRow> rows = toItemRows(cart, now);
        for (int start = 0; start < rows.size(); start += BATCH_SIZE) {
            mapper.insertItems(rows.subList(start, Math.min(start + BATCH_SIZE, rows.size())));
        }
    }

    private static void syncItemsDiff(CartMapper mapper, Cart cart, LocalDateTime now) {
        List<CartItemRow> existingRows = mapper.selectItemsByCartId(cart.id());
        Map<String, CartItemRow> existingByListing = new LinkedHashMap<>(existingRows.size());
        for (CartItemRow row : existingRows) {
            existingByListing.put(row.listingId(), row);
        }
        List<CartItemRow> desiredRows = toItemRows(cart, now);
        Map<String, CartItemRow> desiredByListing = new LinkedHashMap<>(desiredRows.size());
        for (CartItemRow row : desiredRows) {
            desiredByListing.put(row.listingId(), row);
        }
        var toDelete = new ArrayList<String>();
        for (CartItemRow existing : existingRows) {
            if (!desiredByListing.containsKey(existing.listingId())) {
                toDelete.add(existing.listingId());
            }
        }
        var toInsert = new ArrayList<CartItemRow>();
        var toUpdate = new ArrayList<CartItemRow>();
        for (CartItemRow desired : desiredRows) {
            CartItemRow existing = existingByListing.get(desired.listingId());
            if (existing == null) {
                toInsert.add(desired);
            } else if (!sameItemState(existing, desired)) {
                toUpdate.add(desired);
            }
        }
        for (int start = 0; start < toDelete.size(); start += BATCH_SIZE) {
            mapper.deleteItemsByListingIds(
                    cart.id(), toDelete.subList(start, Math.min(start + BATCH_SIZE, toDelete.size())));
        }
        for (int start = 0; start < toUpdate.size(); start += BATCH_SIZE) {
            mapper.updateItemsBatch(
                    cart.id(), toUpdate.subList(start, Math.min(start + BATCH_SIZE, toUpdate.size())));
        }
        for (int start = 0; start < toInsert.size(); start += BATCH_SIZE) {
            mapper.insertItems(toInsert.subList(start, Math.min(start + BATCH_SIZE, toInsert.size())));
        }
    }

    private static boolean sameItemState(CartItemRow existing, CartItemRow desired) {
        return Objects.equals(existing.merchantId(), desired.merchantId())
                && existing.quantity() == desired.quantity()
                && existing.seenVersion() == desired.seenVersion()
                && existing.selected() == desired.selected()
                && existing.sortOrder() == desired.sortOrder();
    }

    private static List<CartItemRow> toItemRows(Cart cart, LocalDateTime now) {
        if (cart.items().isEmpty()) {
            return List.of();
        }
        var rows = new ArrayList<CartItemRow>(cart.items().size());
        for (int index = 0; index < cart.items().size(); index++) {
            Cart.Item item = cart.items().get(index);
            rows.add(new CartItemRow(
                    cart.id(),
                    item.listingId(),
                    item.merchantId(),
                    item.quantity(),
                    item.seenVersion(),
                    Boolean.TRUE.equals(item.selected()),
                    index,
                    now));
        }
        return rows;
    }
}
