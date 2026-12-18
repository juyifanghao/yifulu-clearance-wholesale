package com.yifulu.market.infrastructure.mybatis.catalog.mapper;

import com.yifulu.market.infrastructure.mybatis.catalog.row.CategoryRow;
import java.util.List;
import org.apache.ibatis.annotations.Param;

/** 商品类目受控 MyBatis Mapper（适用场景已内聚为 {@code scenes_json} 列）。 */
public interface CategoryMapper {
    CategoryRow selectByCode(@Param("code") String code);

    List<CategoryRow> selectEnabled();

    int insertCategory(
            @Param("code") String code,
            @Param("version") long version,
            @Param("name") String name,
            @Param("parentCode") String parentCode,
            @Param("scenesJson") String scenesJson,
            @Param("sortOrder") int sortOrder,
            @Param("enabled") int enabled);

    int updateCategoryOptimistic(
            @Param("code") String code,
            @Param("name") String name,
            @Param("parentCode") String parentCode,
            @Param("scenesJson") String scenesJson,
            @Param("sortOrder") int sortOrder,
            @Param("enabled") int enabled,
            @Param("expectedVersion") long expectedVersion);
}
