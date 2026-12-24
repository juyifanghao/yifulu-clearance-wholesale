package com.yifulu.market.types;

import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/**
 * Marks an optional collection/map/string record component whose JSON property must be omitted when {@code null} or empty.
 *
 * <p>Keeps Java accessors non-null (e.g. {@code List.of()}) while preserving canonical JSON fingerprint compatibility
 * for frozen historical command payloads without coupling pure domain/case modules to Jackson.
 */
@Target({ElementType.RECORD_COMPONENT, ElementType.METHOD, ElementType.FIELD})
@Retention(RetentionPolicy.RUNTIME)
public @interface OmitIfEmpty {
}
