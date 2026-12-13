package com.yifulu.market.types;

import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/**
 * Marks an optional record component whose JSON property must be omitted when its value is {@code null}.
 *
 * <p>Preserves canonical JSON fingerprint compatibility for frozen historical command payloads and
 * conditional catalog projection fields without coupling pure domain/case modules to Jackson.
 */
@Target({ElementType.RECORD_COMPONENT, ElementType.METHOD, ElementType.FIELD})
@Retention(RetentionPolicy.RUNTIME)
public @interface OmitIfNull {
}
