package com.yifulu.market.infrastructure.mybatis.catalog.mapper;

import com.yifulu.market.infrastructure.mybatis.catalog.row.CategoryRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.CategorySceneRow;
import java.util.List;
import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

/** 商品类目与适用场景受控 MyBatis Mapper（无隐式插件、显式乐观锁与主键/索引点查）。 */
public interface CategoryMapper {
    @Select("""
            SELECT code, version, name, parent_code, sort_order, enabled
            FROM category
            WHERE code = #{code}
            """)
    CategoryRow selectByCode(@Param("code") String code);

    @Select("""
            SELECT code, version, name, parent_code, sort_order, enabled
            FROM category
            WHERE enabled = 1
            ORDER BY sort_order ASC, code ASC
            """)
    List<CategoryRow> selectEnabled();

    @Select("""
            SELECT category_code, scene
            FROM category_scene
            WHERE category_code = #{categoryCode}
            ORDER BY scene ASC
            """)
    List<CategorySceneRow> selectScenesByCategoryCode(@Param("categoryCode") String categoryCode);

    @Select("""
            <script>
            SELECT category_code, scene
            FROM category_scene
            WHERE category_code IN
            <foreach collection="categoryCodes" item="code" open="(" separator="," close=")">
                #{code}
            </foreach>
            ORDER BY category_code ASC, scene ASC
            </script>
            """)
    List<CategorySceneRow> selectScenesByCategoryCodes(@Param("categoryCodes") List<String> categoryCodes);

    @Insert("""
            INSERT INTO category (code, version, name, parent_code, sort_order, enabled, updated_at)
            VALUES (#{code}, #{version}, #{name}, #{parentCode}, #{sortOrder}, #{enabled}, CURRENT_TIMESTAMP(3))
            """)
    int insertCategory(
            @Param("code") String code,
            @Param("version") long version,
            @Param("name") String name,
            @Param("parentCode") String parentCode,
            @Param("sortOrder") int sortOrder,
            @Param("enabled") int enabled);

    @Update("""
            UPDATE category
            SET name = #{name},
                parent_code = #{parentCode},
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
            @Param("sortOrder") int sortOrder,
            @Param("enabled") int enabled,
            @Param("expectedVersion") long expectedVersion);

    @Delete("""
            DELETE FROM category_scene
            WHERE category_code = #{categoryCode}
            """)
    int deleteScenesByCategoryCode(@Param("categoryCode") String categoryCode);

    @Insert("""
            <script>
            INSERT INTO category_scene (category_code, scene)
            VALUES
            <foreach collection="scenes" item="item" separator=",">
                (#{item.categoryCode}, #{item.scene})
            </foreach>
            </script>
            """)
    int insertCategoryScenes(@Param("scenes") List<CategorySceneRow> scenes);
}
