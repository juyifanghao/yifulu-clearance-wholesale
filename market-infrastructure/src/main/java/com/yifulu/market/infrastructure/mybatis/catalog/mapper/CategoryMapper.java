package com.yifulu.market.infrastructure.mybatis.catalog.mapper;

import com.yifulu.market.infrastructure.mybatis.catalog.row.CategoryRow;
import java.util.List;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

/** 商品类目受控 MyBatis Mapper（适用场景已内聚为 {@code scenes_json} 列）。 */
public interface CategoryMapper {
    @Select("""
            SELECT code, version, name, parent_code, scenes_json, sort_order, enabled
            FROM category
            WHERE code = #{code}
            """)
    CategoryRow selectByCode(@Param("code") String code);

    @Select("""
            SELECT code, version, name, parent_code, scenes_json, sort_order, enabled
            FROM category
            WHERE enabled = 1
            ORDER BY sort_order ASC, code ASC
            """)
    List<CategoryRow> selectEnabled();

    @Insert("""
            INSERT INTO category (code, version, name, parent_code, scenes_json, sort_order, enabled, updated_at)
            VALUES (#{code}, #{version}, #{name}, #{parentCode}, #{scenesJson}, #{sortOrder}, #{enabled}, CURRENT_TIMESTAMP(3))
            """)
    int insertCategory(
            @Param("code") String code,
            @Param("version") long version,
            @Param("name") String name,
            @Param("parentCode") String parentCode,
            @Param("scenesJson") String scenesJson,
            @Param("sortOrder") int sortOrder,
            @Param("enabled") int enabled);

    @Update("""
            UPDATE category
            SET name = #{name},
                parent_code = #{parentCode},
                scenes_json = #{scenesJson},
                sort_order = #{sortOrder},
                enabled = #{enabled},
                version = version + 1,
                updated_at = CURRENT_TIMESTAMP(3)
            WHERE code = #{code}
              AND version = #{expectedVersion}
            """)
    int updateCategoryOptimistic(
            @Param("code") String code,
            @Param("name") String name,
            @Param("parentCode") String parentCode,
            @Param("scenesJson") String scenesJson,
            @Param("sortOrder") int sortOrder,
            @Param("enabled") int enabled,
            @Param("expectedVersion") long expectedVersion);
}
