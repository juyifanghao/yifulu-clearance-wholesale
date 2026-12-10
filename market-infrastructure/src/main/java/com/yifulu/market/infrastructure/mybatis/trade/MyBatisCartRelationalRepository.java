package com.yifulu.market.infrastructure.mybatis.trade;

import com.yifulu.market.domain.cart.adapter.repository.CartRelationalRepository;
import com.yifulu.market.domain.cart.model.aggregate.Cart;
import com.yifulu.market.infrastructure.mybatis.SpringMyBatisTx;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Clock;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import org.apache.ibatis.session.SqlSessionFactory;

/** 批发进货车受控原生 MyBatis 仓储适配器（对应 cart 与 cart_item，采用显式 sort_order 保序）。 */
public final class MyBatisCartRelationalRepository implements CartRelationalRepository {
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
            mapper.deleteItemsByCartId(cart.id());
            insertItemsIfPresent(mapper, cart, now);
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
        if (cart.items().isEmpty()) {
            return;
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
        mapper.insertItems(rows);
    }
}
