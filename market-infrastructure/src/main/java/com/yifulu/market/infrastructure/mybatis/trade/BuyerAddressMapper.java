package com.yifulu.market.infrastructure.mybatis.trade;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Param;

/** 买家云端收货地址簿（{@code buyer_address}）受控 MyBatis Mapper（SQL 定义于 trade/BuyerAddressMapper.xml）。 */
public interface BuyerAddressMapper {

    List<BuyerAddressRow> selectByOwner(@Param("ownerId") String ownerId);

    BuyerAddressRow selectByIdAndOwner(@Param("id") String id, @Param("ownerId") String ownerId);

    int countByOwner(@Param("ownerId") String ownerId);

    int insertAddress(
            @Param("id") String id,
            @Param("version") long version,
            @Param("ownerId") String ownerId,
            @Param("receiver") String receiver,
            @Param("phoneEnc") String phoneEnc,
            @Param("address") String address,
            @Param("isDefault") int isDefault,
            @Param("createdAt") LocalDateTime createdAt,
            @Param("updatedAt") LocalDateTime updatedAt);

    int updateAddressOptimistic(
            @Param("id") String id,
            @Param("ownerId") String ownerId,
            @Param("receiver") String receiver,
            @Param("phoneEnc") String phoneEnc,
            @Param("address") String address,
            @Param("isDefault") int isDefault,
            @Param("updatedAt") LocalDateTime updatedAt,
            @Param("expectedVersion") long expectedVersion);

    int clearDefaultByOwner(@Param("ownerId") String ownerId, @Param("excludeId") String excludeId);

    int markDefaultByIdAndOwner(
            @Param("id") String id,
            @Param("ownerId") String ownerId,
            @Param("updatedAt") LocalDateTime updatedAt);

    int deleteByIdAndOwner(@Param("id") String id, @Param("ownerId") String ownerId);

    int deleteAllByOwner(@Param("ownerId") String ownerId);
}
