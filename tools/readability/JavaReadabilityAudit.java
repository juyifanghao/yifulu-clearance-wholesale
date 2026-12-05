import com.sun.source.tree.*;
import com.sun.source.util.*;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;
import java.util.regex.Pattern;
import javax.tools.*;

/**
 * JDK 17 {@code com.sun.source} AST readability metric collector for {@code market-*&#47;src/main/java}.
 *
 * <p>Follows the {@code JavacTask} + {@code TreeScanner} parsing model from
 * {@code tools/naming/SourceInventory.java} using syntax-only {@code task.parse()} so it runs
 * deterministically on both full checkouts and isolated fixture directories without a Maven classpath.
 *
 * <p>Metrics emitted as UTF-8 JSON (schemaVersion = 1):
 * <ul>
 *   <li>{@code java_method_lines}: physical AST line span per bodied method/constructor across all
 *       {@code market-*&#47;src/main/java}.</li>
 *   <li>{@code java_control_depth}: maximum real control-flow nesting depth per bodied method/constructor
 *       across all {@code market-*&#47;src/main/java}.</li>
 *   <li>{@code java_business_map}: per-file count of real {@code Map<String, Object>} /
 *       {@code Map<String, ?>} declarations in {@code market-domain}, {@code market-case},
 *       {@code market-api}, and {@code market-trigger}, excluding a tiny set of named infrastructure
 *       and backward-compatibility contracts.</li>
 *   <li>{@code java_magic_string}: per-file count of bidirectional uppercase business string literal
 *       {@code equals}/{@code equalsIgnoreCase}/{@code Objects.equals} comparisons in
 *       {@code market-domain} and {@code market-case}, skipping known external-protocol and
 *       non-business scenarios.</li>
 * </ul>
 */
public final class JavaReadabilityAudit {
    private static final Set<String> MAP_MODULES = Set.of(
            "market-domain",
            "market-case",
            "market-api",
            "market-trigger");

    private static final Set<String> MAGIC_STRING_MODULES = Set.of(
            "market-domain",
            "market-case");

    private static final Set<String> JAVA_UTIL_MAP_SIMPLE_NAMES = Set.of(
            "Map",
            "HashMap",
            "LinkedHashMap",
            "TreeMap",
            "ConcurrentHashMap",
            "ConcurrentMap",
            "SortedMap",
            "NavigableMap",
            "WeakHashMap",
            "IdentityHashMap",
            "Hashtable",
            "AbstractMap",
            "SequencedMap");

    private static final Set<String> JAVA_UTIL_MAP_QUALIFIED_NAMES = Set.of(
            "java.util.Map",
            "java.util.HashMap",
            "java.util.LinkedHashMap",
            "java.util.TreeMap",
            "java.util.SortedMap",
            "java.util.NavigableMap",
            "java.util.WeakHashMap",
            "java.util.IdentityHashMap",
            "java.util.Hashtable",
            "java.util.AbstractMap",
            "java.util.SequencedMap",
            "java.util.concurrent.ConcurrentHashMap",
            "java.util.concurrent.ConcurrentMap");

    /**
     * Named, justified whole-file boundary exclusions for {@code java_business_map}.
     *
     * <ul>
     *   <li>{@code DIAGNOSTIC_LOG_CONTRACT}: framework-free structured key-value observability port.</li>
     *   <li>{@code HTTP_WIRE_PROJECTION_INFRA}: generic HTTP JSON wire envelope, OpenAPI/structural
     *       projection engine, and frozen legacy JSON snapshot filter in {@code market-trigger}.</li>
     * </ul>
     */
    private static final Set<String> BUSINESS_MAP_EXEMPT_FILES = Set.of(
            "market-domain/src/main/java/com/yifulu/market/domain/shared/adapter/port/DiagnosticLogPort.java",
            "market-trigger/src/main/java/com/yifulu/market/trigger/HttpEnvelope.java",
            "market-trigger/src/main/java/com/yifulu/market/trigger/ResponseShape.java",
            "market-trigger/src/main/java/com/yifulu/market/trigger/HistoricalSnapshot.java");

    /**
     * Named, justified method-level boundary exclusions for {@code java_business_map}.
     *
     * <ul>
     *   <li>{@code DIAGNOSTIC_LOG_CONTRACT}: {@code ApiRouter.logRejection} and
     *       {@code ApiRouter.requestFields} build structured fields strictly for {@code DiagnosticLogPort}.</li>
     *   <li>{@code IDEMPOTENCY_FINGERPRINT_COMPAT}: {@code fingerprintFields} and
     *       {@code redFlushFingerprint} omit nullable optional fields from ordered maps to preserve
     *       historical command idempotency hash compatibility and cannot be converted to fixed records.</li>
     * </ul>
     */
    private static final Map<String, Set<String>> BUSINESS_MAP_EXEMPT_METHODS = Map.of(
            "market-trigger/src/main/java/com/yifulu/market/trigger/ApiRouter.java",
            Set.of("logRejection", "requestFields"),
            "market-api/src/main/java/com/yifulu/market/api/dto/RecordLegacyStocktake.java",
            Set.of("fingerprintFields"),
            "market-api/src/main/java/com/yifulu/market/api/dto/ScalarRequests.java",
            Set.of("fingerprintFields"),
            "market-case/src/main/java/com/yifulu/market/cases/InvoiceCases.java",
            Set.of("redFlushFingerprint"));

    /** Uppercase business string literal pattern (minimum length 2, starts with A-Z). */
    private static final Pattern UPPERCASE_LITERAL = Pattern.compile("^[A-Z][A-Z0-9_]{1,}$");

    /** External gateway HTTP status error codes (e.g., WECHAT_HTTP_404, HTTP_404). */
    private static final Pattern EXTERNAL_HTTP_STATUS_CODE = Pattern.compile("^(?:[A-Z]+_)?HTTP_\\d{3}$");

    /** Standard ISO-4217 / charset / crypto / wire-format literals (not internal business enums). */
    private static final Set<String> STANDARD_PROTOCOL_LITERALS = Set.of(
            // ISO-4217 currency codes
            "CNY", "USD", "EUR", "GBP", "JPY", "HKD",
            // Standard HTTP methods (DELETE is handled contextually to avoid masking business DELETE actions)
            "GET", "POST", "PUT", "PATCH", "HEAD", "OPTIONS",
            // Standard charsets, hash/crypto algorithms, and wire formats
            "UTF8", "UTF_8", "ASCII", "SHA256", "SHA_256", "MD5", "HMAC_SHA256", "RSA", "AES", "TLS",
            "HTTP", "HTTPS", "JSON", "XML", "CSV", "PDF", "PNG", "JPEG", "JPG", "WEBP");

    private static final Set<String> EXTERNAL_WIRE_ACCESSORS = Set.of(
            "tradeState",
            "currency",
            "providerStatus");

    private static final Set<String> EXTERNAL_WIRE_IDENTIFIERS = Set.of(
            "tradeState",
            "currency",
            "providerStatus");

    private static final Set<String> CONFIRMATION_PHRASES = Set.of(
            "DELETE",
            "CONFIRM");

    private final Map<String, Integer> methodLines = new TreeMap<>();
    private final Map<String, Integer> controlDepth = new TreeMap<>();
    private final Map<String, Integer> businessMaps = new TreeMap<>();
    private final Map<String, Integer> magicStrings = new TreeMap<>();

    public static void main(String[] args) throws Exception {
        if (args.length < 2 || args.length > 3) {
            System.err.println(
                    "Usage: JavaReadabilityAudit <repoRoot> <relativeFilesListPath> [outputJsonPath]");
            System.exit(2);
        }
        Path rootArg = Path.of(args[0]);
        Path fileListPath = Path.of(args[1]).toAbsolutePath().normalize();
        Path outputPath = args.length == 3 ? Path.of(args[2]).toAbsolutePath().normalize() : null;

        if (!Files.isDirectory(rootArg)) {
            System.err.println("Repository root does not exist or is not a directory: " + rootArg);
            System.exit(2);
        }
        Path root = rootArg.toRealPath();
        if (!Files.isRegularFile(fileListPath)) {
            System.err.println("File list does not exist: " + fileListPath);
            System.exit(2);
        }

        List<String> relativeFiles = Files.readAllLines(fileListPath, StandardCharsets.UTF_8).stream()
                .map(String::trim)
                .filter(line -> !line.isEmpty())
                .toList();
        if (relativeFiles.isEmpty()) {
            System.err.println("No Java files supplied to JavaReadabilityAudit.");
            System.exit(2);
        }

        List<Path> absolutePaths = new ArrayList<>(relativeFiles.size());
        Map<Path, String> pathToRelative = new HashMap<>(relativeFiles.size());
        for (String rel : relativeFiles) {
            String normalizedRel = rel.replace('\\', '/');
            Path candidate = root.resolve(normalizedRel).toAbsolutePath().normalize();
            if (!Files.isRegularFile(candidate)) {
                System.err.println("Java source file not found: " + normalizedRel);
                System.exit(2);
            }
            Path resolved = candidate.toRealPath();
            absolutePaths.add(resolved);
            pathToRelative.put(resolved, normalizedRel);
        }

        JavaCompiler compiler = ToolProvider.getSystemJavaCompiler();
        if (compiler == null) {
            System.err.println("JDK compiler unavailable (ToolProvider.getSystemJavaCompiler() returned null).");
            System.exit(2);
        }

        var diagnostics = new DiagnosticCollector<JavaFileObject>();
        var audit = new JavaReadabilityAudit();

        try (StandardJavaFileManager manager =
                compiler.getStandardFileManager(diagnostics, Locale.ROOT, StandardCharsets.UTF_8)) {
            Iterable<? extends JavaFileObject> fileObjects = manager.getJavaFileObjectsFromPaths(absolutePaths);
            JavacTask task = (JavacTask) compiler.getTask(
                    null,
                    manager,
                    diagnostics,
                    List.of("--release", "17", "-proc:none"),
                    null,
                    fileObjects);
            List<CompilationUnitTree> units = new ArrayList<>();
            for (CompilationUnitTree unit : task.parse()) {
                units.add(unit);
            }

            List<Diagnostic<? extends JavaFileObject>> errors = diagnostics.getDiagnostics().stream()
                    .filter(d -> d.getKind() == Diagnostic.Kind.ERROR)
                    .toList();
            if (!errors.isEmpty()) {
                System.err.println("Java parse errors detected (" + errors.size() + "):");
                for (Diagnostic<? extends JavaFileObject> err : errors) {
                    String src = err.getSource() == null ? "<unknown>" : err.getSource().getName();
                    System.err.printf(
                            "  %s:%d:%d: %s%n",
                            src,
                            err.getLineNumber(),
                            err.getColumnNumber(),
                            err.getMessage(Locale.ROOT));
                }
                System.exit(1);
            }

            if (units.size() != relativeFiles.size()) {
                System.err.printf(
                        "Parsed compilation unit count mismatch: expected %d, got %d%n",
                        relativeFiles.size(),
                        units.size());
                System.exit(1);
            }

            SourcePositions positions = Trees.instance(task).getSourcePositions();
            for (CompilationUnitTree unit : units) {
                Path unitPath = Path.of(unit.getSourceFile().toUri()).toRealPath();
                String relPath = pathToRelative.get(unitPath);
                if (relPath == null) {
                    relPath = root.relativize(unitPath).toString().replace('\\', '/');
                }
                audit.analyzeUnit(unit, positions, relPath);
            }
        }

        String json = audit.toJson();
        if (outputPath != null) {
            if (outputPath.getParent() != null) {
                Files.createDirectories(outputPath.getParent());
            }
            Files.writeString(outputPath, json, StandardCharsets.UTF_8);
        } else {
            System.out.print(json);
        }
    }

    private void analyzeUnit(CompilationUnitTree unit, SourcePositions positions, String relPath) throws IOException {
        String module = moduleName(relPath);
        boolean trackMap = MAP_MODULES.contains(module);
        boolean trackMagic = MAGIC_STRING_MODULES.contains(module);

        if (trackMap) {
            businessMaps.put(relPath, 0);
        }
        if (trackMagic) {
            magicStrings.put(relPath, 0);
        }

        String sourceText = unit.getSourceFile().getCharContent(true).toString();
        Map<String, String> explicitImports = collectExplicitImports(unit);

        UnitScanner scanner = new UnitScanner(
                unit,
                positions,
                relPath,
                sourceText,
                explicitImports,
                trackMap,
                trackMagic);
        scanner.scan(unit, null);

        if (trackMap) {
            businessMaps.put(relPath, scanner.businessMapCount);
        }
        if (trackMagic) {
            magicStrings.put(relPath, scanner.magicStringCount);
        }
    }

    private static String moduleName(String relPath) {
        int slash = relPath.indexOf('/');
        return slash < 0 ? relPath : relPath.substring(0, slash);
    }

    private static Map<String, String> collectExplicitImports(CompilationUnitTree unit) {
        Map<String, String> explicit = new HashMap<>();
        for (ImportTree imp : unit.getImports()) {
            if (imp.isStatic()) {
                continue;
            }
            String qualified = imp.getQualifiedIdentifier().toString();
            if (qualified.endsWith(".*")) {
                continue;
            }
            int lastDot = qualified.lastIndexOf('.');
            if (lastDot >= 0 && lastDot + 1 < qualified.length()) {
                explicit.put(qualified.substring(lastDot + 1), qualified);
            }
        }
        return explicit;
    }

    private static final class ScopeFrame {
        final String ownerPath;
        final boolean isRecord;
        final List<String> recordComponentTypes;
        int anonymousCounter;
        final Map<String, Integer> localClassCounts = new HashMap<>();

        ScopeFrame(String ownerPath, boolean isRecord, List<String> recordComponentTypes) {
            this.ownerPath = ownerPath;
            this.isRecord = isRecord;
            this.recordComponentTypes = recordComponentTypes;
        }
    }

    private final class UnitScanner extends TreeScanner<Void, Void> {
        private final CompilationUnitTree unit;
        private final SourcePositions positions;
        private final LineMap lineMap;
        private final String relPath;
        private final String sourceText;
        private final Map<String, String> explicitImports;
        private final boolean trackMap;
        private final boolean trackMagic;
        private final boolean fileExemptFromMap;
        private final Set<String> exemptMapMethods;

        private final Deque<ScopeFrame> scopeStack = new ArrayDeque<>();
        private final Deque<String> methodNameStack = new ArrayDeque<>();
        private final Deque<ExpressionTree> switchExprStack = new ArrayDeque<>();
        private final Map<String, Integer> seenMethodKeyCounts = new HashMap<>();
        private final Set<Long> seenBusinessMapSpans = new HashSet<>();
        private String pendingEnumConstantName;

        int businessMapCount;
        int magicStringCount;

        UnitScanner(
                CompilationUnitTree unit,
                SourcePositions positions,
                String relPath,
                String sourceText,
                Map<String, String> explicitImports,
                boolean trackMap,
                boolean trackMagic) {
            this.unit = unit;
            this.positions = positions;
            this.lineMap = unit.getLineMap();
            this.relPath = relPath;
            this.sourceText = sourceText;
            this.explicitImports = explicitImports;
            this.trackMap = trackMap;
            this.trackMagic = trackMagic;
            this.fileExemptFromMap = BUSINESS_MAP_EXEMPT_FILES.contains(relPath);
            this.exemptMapMethods = BUSINESS_MAP_EXEMPT_METHODS.getOrDefault(relPath, Set.of());
        }

        private boolean inExemptMapMethod() {
            if (fileExemptFromMap) {
                return true;
            }
            for (String methodName : methodNameStack) {
                if (exemptMapMethods.contains(methodName)) {
                    return true;
                }
            }
            return false;
        }

        @Override
        public Void visitImport(ImportTree node, Void unused) {
            return null;
        }

        @Override
        public Void visitPackage(PackageTree node, Void unused) {
            return null;
        }

        @Override
        public Void visitClass(ClassTree node, Void unused) {
            String simpleName = node.getSimpleName().toString();
            String ownerPath;
            if (scopeStack.isEmpty()) {
                ownerPath = simpleName.isEmpty() ? "$anon" : simpleName;
            } else {
                ScopeFrame parent = scopeStack.peek();
                if (!simpleName.isEmpty()) {
                    if (!methodNameStack.isEmpty()) {
                        int count = parent.localClassCounts.merge(simpleName, 1, Integer::sum);
                        String suffix = count == 1 ? simpleName : simpleName + "$" + count;
                        ownerPath = parent.ownerPath + "$" + suffix;
                    } else {
                        ownerPath = parent.ownerPath + "." + simpleName;
                    }
                } else if (pendingEnumConstantName != null) {
                    ownerPath = parent.ownerPath + "." + pendingEnumConstantName;
                } else {
                    parent.anonymousCounter++;
                    ownerPath = parent.ownerPath + "$anon" + parent.anonymousCounter;
                }
            }

            boolean isRecord = node.getKind() == Tree.Kind.RECORD;
            List<String> recordComponents = isRecord ? extractRecordComponentTypes(node) : List.of();
            String savedEnumConst = pendingEnumConstantName;
            pendingEnumConstantName = null;

            scopeStack.push(new ScopeFrame(ownerPath, isRecord, recordComponents));
            try {
                if (node.getKind() == Tree.Kind.ENUM) {
                    scan(node.getModifiers(), null);
                    scan(node.getTypeParameters(), null);
                    scan(node.getExtendsClause(), null);
                    scan(node.getImplementsClause(), null);
                    scan(node.getPermitsClause(), null);
                    for (Tree member : node.getMembers()) {
                        if (member instanceof VariableTree varTree
                                && varTree.getInitializer() instanceof NewClassTree newClass
                                && newClass.getClassBody() != null) {
                            pendingEnumConstantName = varTree.getName().toString();
                            try {
                                scan(member, null);
                            } finally {
                                pendingEnumConstantName = null;
                            }
                        } else {
                            scan(member, null);
                        }
                    }
                    return null;
                }
                return super.visitClass(node, null);
            } finally {
                scopeStack.pop();
                pendingEnumConstantName = savedEnumConst;
            }
        }

        private List<String> extractRecordComponentTypes(ClassTree recordTree) {
            long recordStart = positions.getStartPosition(unit, recordTree);
            long modsEnd = recordTree.getModifiers() == null
                    ? -1
                    : positions.getEndPosition(unit, recordTree.getModifiers());
            long scanStart = modsEnd > recordStart ? modsEnd : recordStart;
            // In JDK 17 task.parse(), record header components appear as VariableTree members
            // positioned before the opening '{' of the record body.
            int bodyBrace = findRecordBodyOpenBrace(scanStart);
            if (bodyBrace < 0) {
                return List.of();
            }
            List<String> types = new ArrayList<>();
            for (Tree member : recordTree.getMembers()) {
                if (member instanceof VariableTree varTree) {
                    long memberStart = positions.getStartPosition(unit, varTree);
                    if (memberStart >= 0 && memberStart < bodyBrace) {
                        types.add(renderType(varTree.getType()));
                    }
                }
            }
            return types;
        }

        private int findRecordBodyOpenBrace(long recordStart) {
            if (recordStart < 0 || recordStart >= sourceText.length()) {
                return -1;
            }
            int idx = (int) recordStart;
            int len = sourceText.length();
            int parenDepth = 0;
            boolean sawHeaderParen = false;
            while (idx < len) {
                char c = sourceText.charAt(idx);
                if (c == '/' && idx + 1 < len && sourceText.charAt(idx + 1) == '/') {
                    idx += 2;
                    while (idx < len && sourceText.charAt(idx) != '\n') {
                        idx++;
                    }
                    continue;
                }
                if (c == '/' && idx + 1 < len && sourceText.charAt(idx + 1) == '*') {
                    idx += 2;
                    while (idx + 1 < len
                            && !(sourceText.charAt(idx) == '*' && sourceText.charAt(idx + 1) == '/')) {
                        idx++;
                    }
                    idx += 2;
                    continue;
                }
                if (c == '"' || c == '\'') {
                    idx = skipStringOrCharLiteral(sourceText, idx);
                    continue;
                }
                if (c == '(') {
                    parenDepth++;
                    sawHeaderParen = true;
                } else if (c == ')') {
                    parenDepth = Math.max(0, parenDepth - 1);
                } else if (c == '{' && sawHeaderParen && parenDepth == 0) {
                    return idx;
                }
                idx++;
            }
            return -1;
        }

        @Override
        public Void visitMethod(MethodTree node, Void unused) {
            boolean isConstructor = node.getReturnType() == null && node.getName().contentEquals("<init>");
            String rawMethodName = node.getName().toString();

            BlockTree body = node.getBody();
            long startPos = positions.getStartPosition(unit, node);
            long endPos = positions.getEndPosition(unit, node);

            boolean isConcreteExplicit = body != null && startPos >= 0 && endPos > startPos;
            if (isConcreteExplicit) {
                ScopeFrame enclosing = scopeStack.peek();
                String ownerPath = enclosing == null ? "<top>" : enclosing.ownerPath;
                List<String> paramTypes = resolveParameterTypes(node, isConstructor, enclosing);
                String signature = ownerPath + "." + rawMethodName + "(" + String.join(",", paramTypes) + ")";
                String baseKey = relPath + "#" + signature;
                int seenCount = seenMethodKeyCounts.merge(baseKey, 1, Integer::sum);
                String uniqueKey = seenCount == 1 ? baseKey : baseKey + "#" + seenCount;

                int startLine = (int) lineMap.getLineNumber(startPos);
                // End position from javac is exclusive; subtract 1 so trailing newline is never counted.
                long inclusiveEnd = Math.max(startPos, endPos - 1);
                int endLine = (int) lineMap.getLineNumber(inclusiveEnd);
                int lineCount = Math.max(1, endLine - startLine + 1);

                methodLines.put(uniqueKey, lineCount);
                int maxDepth = computeControlDepth(body);
                controlDepth.put(uniqueKey, maxDepth);

                boolean compactRecordCtor = isConstructor
                        && enclosing != null
                        && enclosing.isRecord
                        && isCompactRecordConstructor(node, startPos, positions.getStartPosition(unit, body));
                methodNameStack.push(rawMethodName);
                // Push a transient method-scope frame for local classes declared inside this method.
                scopeStack.push(new ScopeFrame(signature, false, List.of()));
                try {
                    if (compactRecordCtor) {
                        // Compact record constructors carry javac-synthesized parameter clones pointing
                        // back to the record header components; avoid re-scanning those synthetic clones.
                        scan(node.getModifiers(), null);
                        scan(node.getReturnType(), null);
                        scan(node.getTypeParameters(), null);
                        scan(node.getReceiverParameter(), null);
                        scan(node.getThrows(), null);
                        scan(node.getBody(), null);
                        scan(node.getDefaultValue(), null);
                        return null;
                    }
                    if (trackMap && !inExemptMapMethod()) {
                        checkRawMapType(node.getReturnType());
                    }
                    return super.visitMethod(node, null);
                } finally {
                    scopeStack.pop();
                    methodNameStack.pop();
                }
            }

            if (trackMap && !inExemptMapMethod()) {
                checkRawMapType(node.getReturnType());
            }
            methodNameStack.push(rawMethodName);
            try {
                return super.visitMethod(node, null);
            } finally {
                methodNameStack.pop();
            }
        }

        private List<String> resolveParameterTypes(
                MethodTree node,
                boolean isConstructor,
                ScopeFrame enclosing) {
            List<? extends VariableTree> params = node.getParameters();
            if (!params.isEmpty()) {
                List<String> types = new ArrayList<>(params.size());
                for (VariableTree param : params) {
                    types.add(renderType(param.getType()));
                }
                return types;
            }
            if (isConstructor && enclosing != null && enclosing.isRecord && !enclosing.recordComponentTypes.isEmpty()) {
                long methodStart = positions.getStartPosition(unit, node);
                long bodyStart = positions.getStartPosition(unit, node.getBody());
                if (isCompactRecordConstructor(node, methodStart, bodyStart)) {
                    return enclosing.recordComponentTypes;
                }
            }
            return List.of();
        }

        private boolean isCompactRecordConstructor(MethodTree node, long methodStart, long bodyStart) {
            if (methodStart < 0 || bodyStart <= methodStart || bodyStart > sourceText.length()) {
                return false;
            }
            long modsEnd = node.getModifiers() == null
                    ? -1
                    : positions.getEndPosition(unit, node.getModifiers());
            int idx = (int) (modsEnd > methodStart && modsEnd < bodyStart ? modsEnd : methodStart);
            int limit = (int) bodyStart;
            while (idx < limit) {
                char c = sourceText.charAt(idx);
                if (c == '/' && idx + 1 < limit && sourceText.charAt(idx + 1) == '/') {
                    idx += 2;
                    while (idx < limit && sourceText.charAt(idx) != '\n') {
                        idx++;
                    }
                    continue;
                }
                if (c == '/' && idx + 1 < limit && sourceText.charAt(idx + 1) == '*') {
                    idx += 2;
                    while (idx + 1 < limit
                            && !(sourceText.charAt(idx) == '*' && sourceText.charAt(idx + 1) == '/')) {
                        idx++;
                    }
                    idx += 2;
                    continue;
                }
                if (c == '"' || c == '\'') {
                    idx = Math.min(limit, skipStringOrCharLiteral(sourceText, idx));
                    continue;
                }
                if (c == '(') {
                    return false;
                }
                idx++;
            }
            return true;
        }

        @Override
        public Void visitVariable(VariableTree node, Void unused) {
            if (trackMap && !inExemptMapMethod()) {
                Tree declaredType = node.getType();
                boolean declaredRawMap = isRawMapType(declaredType);
                if (declaredRawMap) {
                    recordBusinessMapSpan(declaredType);
                }
                if (node.getInitializer() instanceof NewClassTree newClass) {
                    Tree ctorId = newClass.getIdentifier();
                    if (declaredType != null
                            && ctorId != null
                            && ((containsBusinessMapType(declaredType) && containsBusinessMapType(ctorId))
                                    || (declaredRawMap && isRawMapType(ctorId)))) {
                        // Avoid double-counting `Map<String, Object> m = new HashMap<String, Object>()` or `Map m = new HashMap()`.
                        scan(node.getModifiers(), null);
                        scan(declaredType, null);
                        scan(newClass.getEnclosingExpression(), null);
                        scan(newClass.getTypeArguments(), null);
                        scan(newClass.getArguments(), null);
                        scan(newClass.getClassBody(), null);
                        return null;
                    }
                }
            }
            return super.visitVariable(node, null);
        }

        @Override
        public Void visitTypeCast(TypeCastTree node, Void unused) {
            if (trackMap && !inExemptMapMethod()) {
                checkRawMapType(node.getType());
            }
            return super.visitTypeCast(node, null);
        }

        @Override
        public Void visitNewClass(NewClassTree node, Void unused) {
            if (trackMap && !inExemptMapMethod()) {
                checkRawMapType(node.getIdentifier());
            }
            return super.visitNewClass(node, null);
        }

        @Override
        public Void visitParameterizedType(ParameterizedTypeTree node, Void unused) {
            if (trackMap && !inExemptMapMethod()) {
                if (isBusinessMapParameterizedType(node)) {
                    recordBusinessMapSpan(node);
                }
                for (Tree typeArg : node.getTypeArguments()) {
                    checkRawMapType(typeArg);
                }
            }
            return super.visitParameterizedType(node, null);
        }

        @Override
        public Void visitSwitch(SwitchTree node, Void unused) {
            switchExprStack.push(unwrapParens(node.getExpression()));
            try {
                return super.visitSwitch(node, null);
            } finally {
                switchExprStack.pop();
            }
        }

        @Override
        public Void visitSwitchExpression(SwitchExpressionTree node, Void unused) {
            switchExprStack.push(unwrapParens(node.getExpression()));
            try {
                return super.visitSwitchExpression(node, null);
            } finally {
                switchExprStack.pop();
            }
        }

        @Override
        public Void visitCase(CaseTree node, Void unused) {
            if (trackMagic) {
                ExpressionTree switched = switchExprStack.peek();
                for (ExpressionTree expr : node.getExpressions()) {
                    String lit = extractUppercaseLiteral(unwrapParens(expr));
                    if (lit != null && !isKnownNonBusinessComparison(lit, switched)) {
                        magicStringCount++;
                    }
                }
            }
            return super.visitCase(node, null);
        }

        private void recordBusinessMapSpan(Tree node) {
            long start = positions.getStartPosition(unit, node);
            long end = positions.getEndPosition(unit, node);
            if (start >= 0) {
                long spanKey = (start << 32) ^ (end & 0xffffffffL);
                if (seenBusinessMapSpans.add(spanKey)) {
                    businessMapCount++;
                }
            }
        }

        private void checkRawMapType(Tree typeTree) {
            if (isRawMapType(typeTree)) {
                recordBusinessMapSpan(typeTree);
            }
        }

        private boolean isRawMapType(Tree typeTree) {
            if (typeTree == null) {
                return false;
            }
            Tree unwrapped = unwrapAnnotated(typeTree);
            if (unwrapped instanceof ParameterizedTypeTree) {
                return false;
            }
            return isJavaUtilMapBase(unwrapped);
        }

        @Override
        public Void visitMethodInvocation(MethodInvocationTree node, Void unused) {
            if (trackMagic && isBusinessMagicStringComparison(node)) {
                magicStringCount++;
            }
            return super.visitMethodInvocation(node, null);
        }

        private boolean containsBusinessMapType(Tree typeTree) {
            final boolean[] found = {false};
            new TreeScanner<Void, Void>() {
                @Override
                public Void visitParameterizedType(ParameterizedTypeTree node, Void unused) {
                    if (isBusinessMapParameterizedType(node)) {
                        found[0] = true;
                        return null;
                    }
                    return super.visitParameterizedType(node, null);
                }
            }.scan(typeTree, null);
            return found[0];
        }

        private boolean isBusinessMapParameterizedType(ParameterizedTypeTree node) {
            List<? extends Tree> args = node.getTypeArguments();
            if (args.size() != 2) {
                return false;
            }
            if (!isJavaUtilMapBase(node.getType())) {
                return false;
            }
            return isStringType(args.get(0)) && isUntypedObjectOrWildcard(args.get(1));
        }

        private boolean isJavaUtilMapBase(Tree baseType) {
            Tree unwrapped = unwrapAnnotated(baseType);
            if (unwrapped instanceof IdentifierTree ident) {
                String name = ident.getName().toString();
                if (!JAVA_UTIL_MAP_SIMPLE_NAMES.contains(name)) {
                    return false;
                }
                String imported = explicitImports.get(name);
                return imported == null || JAVA_UTIL_MAP_QUALIFIED_NAMES.contains(imported);
            }
            if (unwrapped instanceof MemberSelectTree select) {
                String qualified = renderType(select);
                return JAVA_UTIL_MAP_QUALIFIED_NAMES.contains(qualified);
            }
            return false;
        }

        private boolean isStringType(Tree typeTree) {
            Tree unwrapped = unwrapAnnotated(typeTree);
            if (unwrapped instanceof IdentifierTree ident) {
                String name = ident.getName().toString();
                if (!"String".equals(name)) {
                    return false;
                }
                String imported = explicitImports.get("String");
                return imported == null || "java.lang.String".equals(imported);
            }
            if (unwrapped instanceof MemberSelectTree select) {
                return "java.lang.String".equals(renderType(select));
            }
            return false;
        }

        private boolean isUntypedObjectOrWildcard(Tree typeTree) {
            Tree unwrapped = unwrapAnnotated(typeTree);
            if (unwrapped instanceof WildcardTree wildcard) {
                if (wildcard.getKind() == Tree.Kind.UNBOUNDED_WILDCARD) {
                    return true;
                }
                if (wildcard.getKind() == Tree.Kind.EXTENDS_WILDCARD) {
                    return isObjectType(wildcard.getBound());
                }
                return false;
            }
            return isObjectType(unwrapped);
        }

        private boolean isObjectType(Tree typeTree) {
            Tree unwrapped = unwrapAnnotated(typeTree);
            if (unwrapped instanceof IdentifierTree ident) {
                String name = ident.getName().toString();
                if (!"Object".equals(name)) {
                    return false;
                }
                String imported = explicitImports.get("Object");
                return imported == null || "java.lang.Object".equals(imported);
            }
            if (unwrapped instanceof MemberSelectTree select) {
                return "java.lang.Object".equals(renderType(select));
            }
            return false;
        }

        private boolean isBusinessMagicStringComparison(MethodInvocationTree node) {
            ExpressionTree methodSelect = node.getMethodSelect();
            List<? extends ExpressionTree> args = node.getArguments();

            // Case 1: receiver.equals(arg) or receiver.equalsIgnoreCase(arg)
            if (methodSelect instanceof MemberSelectTree select) {
                String methodName = select.getIdentifier().toString();
                if (("equals".equals(methodName) || "equalsIgnoreCase".equals(methodName)) && args.size() == 1) {
                    ExpressionTree receiver = unwrapParens(select.getExpression());
                    ExpressionTree arg = unwrapParens(args.get(0));
                    String receiverLiteral = extractUppercaseLiteral(receiver);
                    if (receiverLiteral != null) {
                        return !isKnownNonBusinessComparison(receiverLiteral, arg);
                    }
                    String argLiteral = extractUppercaseLiteral(arg);
                    if (argLiteral != null) {
                        return !isKnownNonBusinessComparison(argLiteral, receiver);
                    }
                    return false;
                }
                // Case 2a: Objects.equals(a, b) / java.util.Objects.equals(a, b)
                if ("equals".equals(methodName) && args.size() == 2 && isObjectsReceiver(select.getExpression())) {
                    return matchPairwiseMagicString(args.get(0), args.get(1));
                }
                return false;
            }

            // Case 2b: static-imported equals(a, b)
            if (methodSelect instanceof IdentifierTree ident
                    && "equals".equals(ident.getName().toString())
                    && args.size() == 2) {
                return matchPairwiseMagicString(args.get(0), args.get(1));
            }

            return false;
        }

        private boolean matchPairwiseMagicString(ExpressionTree rawFirst, ExpressionTree rawSecond) {
            ExpressionTree first = unwrapParens(rawFirst);
            ExpressionTree second = unwrapParens(rawSecond);
            String firstLiteral = extractUppercaseLiteral(first);
            if (firstLiteral != null) {
                return !isKnownNonBusinessComparison(firstLiteral, second);
            }
            String secondLiteral = extractUppercaseLiteral(second);
            if (secondLiteral != null) {
                return !isKnownNonBusinessComparison(secondLiteral, first);
            }
            return false;
        }

        private boolean isObjectsReceiver(ExpressionTree expr) {
            String rendered = renderSimpleExpr(unwrapParens(expr));
            return "Objects".equals(rendered) || "java.util.Objects".equals(rendered);
        }

        private String extractUppercaseLiteral(ExpressionTree expr) {
            if (expr instanceof LiteralTree lit
                    && lit.getKind() == Tree.Kind.STRING_LITERAL
                    && lit.getValue() instanceof String value
                    && UPPERCASE_LITERAL.matcher(value).matches()) {
                return value;
            }
            return null;
        }

        /**
         * Named, semantically justified exclusions for external-protocol / non-business literals.
         *
         * <ol>
         *   <li>Standard ISO-4217 currencies, HTTP verbs, encodings, crypto/wire formats.</li>
         *   <li>External gateway HTTP status error codes ({@code *_HTTP_NNN}, e.g. {@code WECHAT_HTTP_404}).</li>
         *   <li>External channel wire-protocol operands ({@code *.tradeState()}, {@code *.currency()},
         *       {@code providerStatus}, {@code refundFact.status()}).</li>
         *   <li>HTTP method comparisons for {@code DELETE} ({@code *.method()}, {@code httpMethod}).</li>
         *   <li>Non-business user-typed confirmation phrases ({@code *.confirmation()} vs {@code DELETE}/{@code CONFIRM}).</li>
         * </ol>
         */
        private boolean isKnownNonBusinessComparison(String literal, ExpressionTree otherOperand) {
            if (STANDARD_PROTOCOL_LITERALS.contains(literal)) {
                return true;
            }
            if (EXTERNAL_HTTP_STATUS_CODE.matcher(literal).matches()) {
                return true;
            }
            if (isExternalWireOperand(otherOperand)) {
                return true;
            }
            if ("DELETE".equals(literal) && isHttpMethodOperand(otherOperand)) {
                return true;
            }
            if (CONFIRMATION_PHRASES.contains(literal) && isConfirmationOperand(otherOperand)) {
                return true;
            }
            return false;
        }

        private boolean isExternalWireOperand(ExpressionTree expr) {
            ExpressionTree target = unwrapParens(expr);
            if (target instanceof IdentifierTree ident) {
                return EXTERNAL_WIRE_IDENTIFIERS.contains(ident.getName().toString());
            }
            if (target instanceof MemberSelectTree member) {
                return EXTERNAL_WIRE_IDENTIFIERS.contains(member.getIdentifier().toString());
            }
            if (target instanceof MethodInvocationTree call) {
                String name = invokedMethodName(call);
                if (EXTERNAL_WIRE_ACCESSORS.contains(name)) {
                    return true;
                }
                if ("status".equals(name) && call.getMethodSelect() instanceof MemberSelectTree select) {
                    String receiverText = renderSimpleExpr(unwrapParens(select.getExpression()))
                            .toLowerCase(Locale.ROOT);
                    return receiverText.contains("refundfact")
                            || receiverText.contains("paymentfact")
                            || receiverText.contains("provider")
                            || receiverText.contains("gateway")
                            || receiverText.contains("wire");
                }
            }
            return false;
        }

        private boolean isHttpMethodOperand(ExpressionTree expr) {
            ExpressionTree target = unwrapParens(expr);
            if (target instanceof IdentifierTree ident) {
                String name = ident.getName().toString();
                return "httpMethod".equals(name) || "requestMethod".equals(name);
            }
            if (target instanceof MemberSelectTree member) {
                String name = member.getIdentifier().toString();
                return "httpMethod".equals(name) || "requestMethod".equals(name);
            }
            if (target instanceof MethodInvocationTree call) {
                String name = invokedMethodName(call);
                return "method".equals(name) || "httpMethod".equals(name) || "getMethod".equals(name);
            }
            return false;
        }

        private boolean isConfirmationOperand(ExpressionTree expr) {
            ExpressionTree target = unwrapParens(expr);
            if (target instanceof IdentifierTree ident) {
                String name = ident.getName().toString();
                return "confirmation".equals(name) || "confirmText".equals(name);
            }
            if (target instanceof MemberSelectTree member) {
                String name = member.getIdentifier().toString();
                return "confirmation".equals(name) || "confirmText".equals(name);
            }
            if (target instanceof MethodInvocationTree call) {
                String name = invokedMethodName(call);
                return "confirmation".equals(name) || "confirmText".equals(name);
            }
            return false;
        }

        private String invokedMethodName(MethodInvocationTree call) {
            ExpressionTree sel = call.getMethodSelect();
            if (sel instanceof MemberSelectTree member) {
                return member.getIdentifier().toString();
            }
            if (sel instanceof IdentifierTree ident) {
                return ident.getName().toString();
            }
            return "";
        }
    }

    /**
     * Computes maximum real control-flow nesting depth within a single method/constructor body.
     *
     * <p>Control-flow nodes (+1): {@code if} (with {@code else if} chains kept at the same depth),
     * {@code for}, enhanced {@code for}, {@code while}, {@code do-while}, {@code switch} statement,
     * {@code switch} expression, and {@code try} ({@code catch}/{@code finally} stay at the
     * enclosing {@code try} depth).
     *
     * <p>Non-control nodes (+0): ordinary {@code BlockTree}, parentheses, literals/text blocks,
     * comments, {@code synchronized}, labeled statements, ternaries, and lambdas (lambdas are
     * traversed at the same depth because transactional callbacks like {@code uow().transact(tx -> ...)}
     * carry the method's real control flow). Nested {@code ClassTree} bodies are skipped because
     * their methods are measured independently.
     */
    private static int computeControlDepth(BlockTree body) {
        ControlDepthScanner scanner = new ControlDepthScanner();
        scanner.scan(body, 0);
        return scanner.maxDepth;
    }

    private static final class ControlDepthScanner extends TreeScanner<Void, Integer> {
        int maxDepth;

        private void enterControl(int depth) {
            if (depth > maxDepth) {
                maxDepth = depth;
            }
        }

        @Override
        public Void visitClass(ClassTree node, Integer depth) {
            // Do not leak nested/local/anonymous class methods into the enclosing method's depth.
            return null;
        }

        @Override
        public Void visitIf(IfTree node, Integer depth) {
            return scanIf(node, depth, false);
        }

        private Void scanIf(IfTree node, int depth, boolean isElseIf) {
            int nextDepth = isElseIf ? depth : depth + 1;
            enterControl(nextDepth);
            scan(node.getCondition(), nextDepth);
            scan(node.getThenStatement(), nextDepth);
            StatementTree elseStmt = node.getElseStatement();
            if (elseStmt instanceof IfTree elseIfTree) {
                scanIf(elseIfTree, nextDepth, true);
            } else if (elseStmt != null) {
                scan(elseStmt, nextDepth);
            }
            return null;
        }

        @Override
        public Void visitForLoop(ForLoopTree node, Integer depth) {
            int nextDepth = depth + 1;
            enterControl(nextDepth);
            return super.visitForLoop(node, nextDepth);
        }

        @Override
        public Void visitEnhancedForLoop(EnhancedForLoopTree node, Integer depth) {
            int nextDepth = depth + 1;
            enterControl(nextDepth);
            return super.visitEnhancedForLoop(node, nextDepth);
        }

        @Override
        public Void visitWhileLoop(WhileLoopTree node, Integer depth) {
            int nextDepth = depth + 1;
            enterControl(nextDepth);
            return super.visitWhileLoop(node, nextDepth);
        }

        @Override
        public Void visitDoWhileLoop(DoWhileLoopTree node, Integer depth) {
            int nextDepth = depth + 1;
            enterControl(nextDepth);
            return super.visitDoWhileLoop(node, nextDepth);
        }

        @Override
        public Void visitSwitch(SwitchTree node, Integer depth) {
            int nextDepth = depth + 1;
            enterControl(nextDepth);
            return super.visitSwitch(node, nextDepth);
        }

        @Override
        public Void visitSwitchExpression(SwitchExpressionTree node, Integer depth) {
            int nextDepth = depth + 1;
            enterControl(nextDepth);
            return super.visitSwitchExpression(node, nextDepth);
        }

        @Override
        public Void visitTry(TryTree node, Integer depth) {
            int nextDepth = depth + 1;
            enterControl(nextDepth);
            return super.visitTry(node, nextDepth);
        }
    }

    private static Tree unwrapAnnotated(Tree tree) {
        Tree current = tree;
        while (current instanceof AnnotatedTypeTree annotated) {
            current = annotated.getUnderlyingType();
        }
        return current;
    }

    private static ExpressionTree unwrapParens(ExpressionTree expr) {
        ExpressionTree current = expr;
        while (current instanceof ParenthesizedTree paren) {
            current = paren.getExpression();
        }
        return current;
    }

    private static String renderSimpleExpr(ExpressionTree expr) {
        if (expr instanceof IdentifierTree ident) {
            return ident.getName().toString();
        }
        if (expr instanceof MemberSelectTree select) {
            return renderSimpleExpr(select.getExpression()) + "." + select.getIdentifier();
        }
        return expr == null ? "" : expr.toString();
    }

    private static String renderType(Tree typeTree) {
        if (typeTree == null) {
            return "";
        }
        Tree unwrapped = unwrapAnnotated(typeTree);
        if (unwrapped instanceof PrimitiveTypeTree prim) {
            return prim.getPrimitiveTypeKind().name().toLowerCase(Locale.ROOT);
        }
        if (unwrapped instanceof IdentifierTree ident) {
            return ident.getName().toString();
        }
        if (unwrapped instanceof MemberSelectTree select) {
            return renderType(select.getExpression()) + "." + select.getIdentifier();
        }
        if (unwrapped instanceof ArrayTypeTree arr) {
            return renderType(arr.getType()) + "[]";
        }
        if (unwrapped instanceof ParameterizedTypeTree param) {
            StringBuilder sb = new StringBuilder(renderType(param.getType()));
            sb.append('<');
            List<? extends Tree> args = param.getTypeArguments();
            for (int i = 0; i < args.size(); i++) {
                if (i > 0) {
                    sb.append(',');
                }
                sb.append(renderType(args.get(i)));
            }
            sb.append('>');
            return sb.toString();
        }
        if (unwrapped instanceof WildcardTree wildcard) {
            return switch (wildcard.getKind()) {
                case UNBOUNDED_WILDCARD -> "?";
                case EXTENDS_WILDCARD -> "? extends " + renderType(wildcard.getBound());
                case SUPER_WILDCARD -> "? super " + renderType(wildcard.getBound());
                default -> "?";
            };
        }
        if (unwrapped instanceof UnionTypeTree union) {
            List<String> parts = new ArrayList<>();
            for (Tree alt : union.getTypeAlternatives()) {
                parts.add(renderType(alt));
            }
            return String.join("|", parts);
        }
        if (unwrapped instanceof IntersectionTypeTree inter) {
            List<String> parts = new ArrayList<>();
            for (Tree bound : inter.getBounds()) {
                parts.add(renderType(bound));
            }
            return String.join("&", parts);
        }
        return unwrapped.toString().replaceAll("\\s+", "");
    }

    private static int skipStringOrCharLiteral(String text, int start) {
        int len = text.length();
        char quote = text.charAt(start);
        // Handle Java text block """ ... """
        if (quote == '"'
                && start + 2 < len
                && text.charAt(start + 1) == '"'
                && text.charAt(start + 2) == '"') {
            int idx = start + 3;
            while (idx + 2 < len) {
                char c = text.charAt(idx);
                if (c == '\\') {
                    idx += 2;
                    continue;
                }
                if (c == '"' && text.charAt(idx + 1) == '"' && text.charAt(idx + 2) == '"') {
                    return idx + 3;
                }
                idx++;
            }
            return len;
        }
        int idx = start + 1;
        while (idx < len) {
            char c = text.charAt(idx);
            if (c == '\\') {
                idx += 2;
                continue;
            }
            if (c == quote) {
                return idx + 1;
            }
            idx++;
        }
        return len;
    }

    private String toJson() {
        StringBuilder sb = new StringBuilder(16384);
        sb.append("{\"schemaVersion\":1,\"metrics\":{");
        appendMetricMap(sb, "java_method_lines", methodLines, false);
        appendMetricMap(sb, "java_control_depth", controlDepth, true);
        appendMetricMap(sb, "java_business_map", businessMaps, true);
        appendMetricMap(sb, "java_magic_string", magicStrings, true);
        sb.append("}}\n");
        return sb.toString();
    }

    private static void appendMetricMap(
            StringBuilder sb,
            String metricName,
            Map<String, Integer> entries,
            boolean leadingComma) {
        if (leadingComma) {
            sb.append(',');
        }
        appendJsonString(sb, metricName);
        sb.append(":{");
        boolean first = true;
        for (Map.Entry<String, Integer> entry : entries.entrySet()) {
            if (!first) {
                sb.append(',');
            }
            first = false;
            appendJsonString(sb, entry.getKey());
            sb.append(':');
            sb.append(entry.getValue());
        }
        sb.append('}');
    }

    private static void appendJsonString(StringBuilder sb, String value) {
        sb.append('"');
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            switch (c) {
                case '"' -> sb.append("\\\"");
                case '\\' -> sb.append("\\\\");
                case '\b' -> sb.append("\\b");
                case '\f' -> sb.append("\\f");
                case '\n' -> sb.append("\\n");
                case '\r' -> sb.append("\\r");
                case '\t' -> sb.append("\\t");
                default -> {
                    if (c < 0x20) {
                        sb.append(String.format(Locale.ROOT, "\\u%04x", (int) c));
                    } else {
                        sb.append(c);
                    }
                }
            }
        }
        sb.append('"');
    }
}
