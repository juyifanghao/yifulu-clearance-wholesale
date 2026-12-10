package com.yifulu.market.infrastructure.mybatis.catalog;

import com.yifulu.market.domain.catalog.adapter.repository.CategoryRelationalRepository;
import com.yifulu.market.domain.catalog.model.aggregate.Category;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.infrastructure.mybatis.MyBatisJson;
import com.yifulu.market.infrastructure.mybatis.catalog.mapper.CategoryMapper;
import com.yifulu.market.infrastructure.mybatis.catalog.row.CategoryRow;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CommonErrorCode;
import java.util.ArrayList;
import java.util.EnumSet;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Collectors;
import org.apache.ibatis.exceptions.PersistenceException;
import org.apache.ibatis.session.SqlSession;

/** 受控商品类目关系型 MyBatis 仓储实现（适用场景内聚在 {@code scenes_json}）。 */
public final class MyBatisCategoryRelationalRepository implements CategoryRelationalRepository {
    private final CategoryMapper mapper;

    public MyBatisCategoryRelationalRepository(SqlSession sqlSession) {
        Objects.requireNonNull(sqlSession, "sqlSession");
        this.mapper = sqlSession.getMapper(CategoryMapper.class);
    }

    @Override
    public Optional<Category> findByCode(String code) {
        String normalizedCode = Checks.text(code, "CATEGORY_CODE", 40);
        CategoryRow row = mapper.selectByCode(normalizedCode);
        return row == null ? Optional.empty() : Optional.of(toDomain(row));
    }

    @Override
    public List<Category> listEnabled() {
        List<CategoryRow> rows = mapper.selectEnabled();
        if (rows.isEmpty()) {
            return List.of();
        }
        var result = new ArrayList<Category>(rows.size());
        for (CategoryRow row : rows) {
            result.add(toDomain(row));
        }
        return List.copyOf(result);
    }

    @Override
    public Category upsertWithOptimisticLock(Category category, long expectedVersion) {
        Objects.requireNonNull(category, "category");
        CategoryRow existing = mapper.selectByCode(category.code());
        if (existing == null) {
            return insertNewCategory(category, expectedVersion);
        }
        if (category.version() != expectedVersion + 1) {
            throw new BusinessException(CommonErrorCode.VERSION_CONFLICT);
        }
        String scenesJson = encodeScenes(category.scenes());
        int updated = mapper.updateCategoryOptimistic(
                category.code(),
                category.name(),
                category.parentCode(),
                scenesJson,
                category.sortOrder(),
                UtcDateTimeCodec.toTinyInt(category.enabled()),
                expectedVersion);
        if (updated == 0) {
            throw new BusinessException(CommonErrorCode.VERSION_CONFLICT);
        }
        return new Category(
                category.id(),
                expectedVersion + 1,
                category.code(),
                category.name(),
                category.parentCode(),
                category.scenes(),
                category.sortOrder(),
                category.enabled());
    }

    private Category insertNewCategory(Category category, long expectedVersion) {
        if (expectedVersion != 0L || category.version() != 0L) {
            throw new BusinessException(CommonErrorCode.VERSION_CONFLICT);
        }
        try {
            mapper.insertCategory(
                    category.code(),
                    0L,
                    category.name(),
                    category.parentCode(),
                    encodeScenes(category.scenes()),
                    category.sortOrder(),
                    UtcDateTimeCodec.toTinyInt(category.enabled()));
            return category;
        } catch (PersistenceException ex) {
            if (UtcDateTimeCodec.isIntegrityConstraintViolation(ex)) {
                throw new BusinessException(CommonErrorCode.VERSION_CONFLICT);
            }
            throw ex;
        }
    }

    public static Category toDomain(CategoryRow row) {
        Set<MarketScene> scenes = decodeScenes(row.scenesJson());
        return new Category(
                row.code(),
                row.version(),
                row.code(),
                row.name(),
                row.parentCode(),
                scenes,
                row.sortOrder(),
                row.enabled());
    }

    private static String encodeScenes(Set<MarketScene> scenes) {
        Set<String> names = scenes.stream().map(Enum::name).collect(Collectors.toSet());
        return MyBatisJson.writeStringSet(names);
    }

    private static Set<MarketScene> decodeScenes(String scenesJson) {
        Set<String> raw = MyBatisJson.readStringSet(scenesJson);
        var scenes = EnumSet.noneOf(MarketScene.class);
        for (String name : raw) {
            scenes.add(MarketScene.parse(name));
        }
        return Set.copyOf(scenes);
    }
}
