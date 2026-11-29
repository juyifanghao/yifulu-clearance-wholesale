package com.yifulu.market.domain.shared.model.valobj;
import com.yifulu.market.types.Checks;
/** MVP 仅人民币，单位为分；不使用浮点数记账。 */
public record Money(long cents) {
    public Money {
        Checks.amount(cents);
    }
    public Money add(Money other) {
        return new Money(Checks.addAmount(cents, other.cents));
    }
    public Money multiply(int quantity) {
        return new Money(Checks.multiplyAmount(cents, quantity));
    }
}
