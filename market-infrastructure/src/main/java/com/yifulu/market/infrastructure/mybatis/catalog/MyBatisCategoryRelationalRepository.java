package com.yifulu.market.infrastructure.mybatis.catalog;

import com.yifulu.market.domain.catalog.adapter.repository.CategoryRelationalRepository;
import com.yifulu.market.domain.catalog.model.aggregate.Category;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.infrastructure.mybatis.catalog.mapper.CategoryMapper;
import com.yifulu.market.infrastructure.mybatis.catalog.row.CategoryRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.CategorySceneRow;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CommonErrorCode;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.EnumSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import org.apache.ibatis.exceptions.PersistenceException;
import org.apache.ibatis.session.SqlSession;

/** 受控商品类目关系型 MyBatis 仓储实现。 */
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
        if (row == null) {
            return Optional.empty();
        }
        List<CategorySceneRow> sceneRows = mapper.selectScenesByCategoryCode(row.code());
        return Optional.of(toDomain(row, extractScenes(sceneRows)));
    }

    @Override
    public List<Category> listEnabled() {
        List<CategoryRow> rows = mapper.selectEnabled();
        if (rows.isEmpty()) {
            return List.of();
        }
        List<String> codes = rows.stream().map(CategoryRow::code).toList();
        List<CategorySceneRow> allSceneRows = mapper.selectScenesByCategoryCodes(codes);
        Map<String, Set<MarketScene>> scenesByCode = groupScenesByCategory(allSceneRows);
        var result = new ArrayList<Category>(rows.size());
        for (CategoryRow row : rows) {
            Set<MarketScene> scenes = scenesByCode.getOrDefault(row.code(), Set.of());
            result.add(toDomain(row, scenes));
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
        int updated = mapper.updateCategoryOptimistic(
                category.code(),
                category.name(),
                category.parentCode(),
                category.sortOrder(),
                UtcDateTimeCodec.toTinyInt(category.enabled()),
                expectedVersion);
        if (updated == 0) {
            throw new BusinessException(CommonErrorCode.VERSION_CONFLICT);
        }
        mapper.deleteScenesByCategoryCode(category.code());
        mapper.insertCategoryScenes(toSceneRows(category.code(), category.scenes()));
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
                    category.sortOrder(),
                    UtcDateTimeCodec.toTinyInt(category.enabled()));
            mapper.insertCategoryScenes(toSceneRows(category.code(), category.scenes()));
            return category;
        } catch (PersistenceException ex) {
            if (UtcDateTimeCodec.isIntegrityConstraintViolation(ex)) {
                throw new BusinessException(CommonErrorCode.VERSION_CONFLICT);
            }
            throw ex;
        }
    }

    private static List<CategorySceneRow> toSceneRows(String code, Set<MarketScene> scenes) {
        return scenes.stream()
                .sorted(Comparator.comparing(Enum::name))
                .map(scene -> new CategorySceneRow(code, scene.name()))
                .toList();
    }

    private static Set<MarketScene> extractScenes(List<CategorySceneRow> rows) {
        var scenes = EnumSet.noneOf(MarketScene.class);
        for (CategorySceneRow row : rows) {
            scenes.add(MarketScene.parse(row.scene()));
        }
        return Set.copyOf(scenes);
    }

    private static Map<String, Set<MarketScene>> groupScenesByCategory(List<CategorySceneRow> rows) {
        var grouped = new LinkedHashMap<String, EnumSet<MarketScene>>();
        for (CategorySceneRow row : rows) {
            grouped.computeIfAbsent(row.categoryCode(), ignored -> EnumSet.noneOf(MarketScene.class))
                    .add(MarketScene.parse(row.scene()));
        }
        var result = new LinkedHashMap<String, Set<MarketScene>>(grouped.size());
        grouped.forEach((code, sceneSet) -> result.put(code, Set.copyOf(sceneSet)));
        return result;
    }

    private static Category toDomain(CategoryRow row, Set<MarketScene> scenes) {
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
}
