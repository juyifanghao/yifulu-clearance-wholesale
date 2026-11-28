import com.sun.source.tree.*;
import com.sun.source.util.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.MessageDigest;
import java.util.*;
import java.util.regex.Pattern;
import javax.lang.model.element.*;
import javax.tools.*;

/** Attribute the working tree with the same external classpath as the Maven test reactor. */
public final class SourceInventory {
    static final Path ROOT = Path.of("").toAbsolutePath().normalize();
    final Trees trees;
    final Path output;
    final Map<Element, Symbol> symbols = new HashMap<>();
    final Map<String, String> edges = new TreeMap<>();
    final Set<String> domainUses = new TreeSet<>();
    final MessageDigest bindings = MessageDigest.getInstance("SHA-256");
    final MessageDigest contracts = MessageDigest.getInstance("SHA-256");
    final List<Symbol> ordered = new ArrayList<>();

    record Site(String file, int start, int end, int line) {}
    static final class Symbol {
        final Element element;
        final String kind, owner, name, type;
        final Site declaration;
        final int index;
        final List<Site> uses = new ArrayList<>();
        int last, count;
        Symbol(Element element, String kind, String owner, Site site, int index) {
            this.element = element;
            this.kind = kind;
            this.owner = owner;
            this.name = element.getSimpleName().toString();
            this.type = element.asType().toString().replace('\t', ' ').replace('\n', ' ');
            this.declaration = site;
            this.last = site.line();
            this.index = index;
        }
        boolean editable() {
            if (!productionSource(declaration.file))
                return false;
            if (kind.equals("PARAMETER") && element.getEnclosingElement() instanceof ExecutableElement method
                    && method.getKind() == ElementKind.CONSTRUCTOR
                    && method.getEnclosingElement().getKind() == ElementKind.RECORD)
                return false;
            return switch (kind) {
                case "FIELD" -> element.getModifiers().contains(Modifier.PRIVATE)
                        || element.getEnclosingElement().getModifiers().contains(Modifier.PRIVATE);
                case "PARAMETER", "LOCAL_VARIABLE", "RESOURCE_VARIABLE", "EXCEPTION_PARAMETER", "BINDING_VARIABLE" ->
                    true;
                default -> false;
            };
        }
    }

    SourceInventory(Trees trees, Path output) throws Exception {
        this.trees = trees;
        this.output = output;
    }

    static boolean productionSource(String file) {
        return file.startsWith("market-") && file.contains("/src/main/java/");
    }

    static String context(String qualified) {
        String prefix = "com.yifulu.market.domain.";
        if (!qualified.startsWith(prefix))
            return "";
        return qualified.substring(prefix.length()).split("\\.", 2)[0];
    }
    static TypeElement enclosingType(Element e) {
        while (e != null && !(e instanceof TypeElement))
            e = e.getEnclosingElement();
        return (TypeElement) e;
    }

    final class Scan extends TreePathScanner<Void, Void> {
        final CompilationUnitTree unit;
        final String file, source, domain;
        final boolean declarations;
        int ordinal;
        Scan(CompilationUnitTree unit, boolean declarations) throws IOException {
            this.unit = unit;
            this.declarations = declarations;
            this.file = ROOT.relativize(Path.of(unit.getSourceFile().toUri())).toString().replace('\\', '/');
            this.source = unit.getSourceFile().getCharContent(true).toString();
            this.domain = context(String.valueOf(unit.getPackageName()));
        }
        int start(Tree t) {
            return (int) trees.getSourcePositions().getStartPosition(unit, t);
        }
        int end(Tree t) {
            return (int) trees.getSourcePositions().getEndPosition(unit, t);
        }
        Site site(int from, int to) {
            return new Site(file, from, to, (int) unit.getLineMap().getLineNumber(from));
        }

        @Override
        public Void visitImport(ImportTree tree, Void v) {
            return null;
        }

        void declare(Tree t) {
            if (!declarations || start(t) < 0 || end(t) < 0)
                return;
            Element e = trees.getElement(getCurrentPath());
            if (e == null)
                return;
            String kind = e.getKind().name();
            TypeElement container = enclosingType(e.getEnclosingElement());
            if (e.getKind() == ElementKind.FIELD && container != null && container.getRecordComponents().stream()
                    .anyMatch(rc -> rc.getSimpleName().contentEquals(e.getSimpleName())))
                kind = "RECORD_COMPONENT";
            String owner = container == null
                    ? String.valueOf(unit.getPackageName())
                    : container.getQualifiedName().toString();
            if (e.getEnclosingElement() instanceof ExecutableElement method)
                owner += "#" + method;
            int pos = start(t);
            int nameEnd = pos;
            if (t instanceof VariableTree variable && productionSource(file)) {
                // Limit token lookup to the declaration head. Bind every use through javac below.
                int limit = variable.getInitializer() == null ? end(t) : start(variable.getInitializer());
                if (limit >= pos) {
                    var tokens = Pattern.compile(
                            "/\\*.*?\\*/|//[^\\r\\n]*|\"(?:\\\\.|[^\"\\\\])*\"|'(?:\\\\.|[^'\\\\])*'|[\\p{javaJavaIdentifierStart}][\\p{javaJavaIdentifierPart}]*",
                            Pattern.DOTALL)
                            .matcher(source).region(pos, limit);
                    while (tokens.find())
                        if (tokens.group().contentEquals(e.getSimpleName())) {
                            pos = tokens.start();
                            nameEnd = tokens.end();
                        }
                }
            }
            Symbol sym = new Symbol(e, kind, owner, site(pos, nameEnd), ++ordinal);
            if (kind.equals("RECORD_COMPONENT") || kind.equals("ENUM_CONSTANT"))
                contracts.update((file + "\t" + owner + "\t" + kind + "\t" + sym.name + "\t" + sym.type + "\n")
                        .getBytes(StandardCharsets.UTF_8));
            symbols.put(e, sym);
            ordered.add(sym);
        }
        @Override
        public Void visitClass(ClassTree t, Void v) {
            declare(t);
            return super.visitClass(t, v);
        }
        @Override
        public Void visitMethod(MethodTree t, Void v) {
            declare(t);
            return super.visitMethod(t, v);
        }
        @Override
        public Void visitTypeParameter(TypeParameterTree t, Void v) {
            declare(t);
            return super.visitTypeParameter(t, v);
        }
        @Override
        public Void visitVariable(VariableTree t, Void v) {
            declare(t);
            return super.visitVariable(t, v);
        }
        @Override
        public Void visitLiteral(LiteralTree t, Void v) {
            if (!declarations && file.contains("/src/main/") && t.getValue() instanceof String value)
                contracts.update((file + "\t" + value.length() + "\t" + value + "\n").getBytes(StandardCharsets.UTF_8));
            return super.visitLiteral(t, v);
        }

        void use(Tree t, String spelling) {
            if (declarations || start(t) < 0 || end(t) < 0)
                return;
            Element e = trees.getElement(getCurrentPath());
            if (e == null)
                return;
            Symbol sym = symbols.get(e);
            if (sym != null) {
                // Declaration ordinals and resolved use order survive renaming and formatter line wraps.
                bindings.update((file + "\t" + sym.declaration.file + "\t" + sym.index + "\n")
                        .getBytes(StandardCharsets.UTF_8));
                sym.count++;
                int to = end(t), from = to - spelling.length();
                if (from >= 0 && source.regionMatches(from, spelling, 0, spelling.length())) {
                    Site s = site(from, to);
                    if (file.equals(sym.declaration.file))
                        sym.last = Math.max(sym.last, s.line());
                    if (sym.editable())
                        sym.uses.add(s);
                }
            }
            if (!domain.isEmpty() && file.startsWith("market-domain/src/main/")) {
                TypeElement target = enclosingType(e);
                if (target != null) {
                    String to = context(target.getQualifiedName().toString());
                    if (!to.isEmpty() && !to.equals(domain)) {
                        String key = domain + "\t" + to;
                        String evidence = file + "\t" + unit.getLineMap().getLineNumber(start(t)) + "\t"
                                + target.getQualifiedName();
                        edges.putIfAbsent(key, evidence);
                        domainUses.add(key + "\t" + evidence);
                    }
                }
            }
        }
        @Override
        public Void visitIdentifier(IdentifierTree t, Void v) {
            use(t, t.getName().toString());
            return super.visitIdentifier(t, v);
        }
        @Override
        public Void visitMemberSelect(MemberSelectTree t, Void v) {
            use(t, t.getIdentifier().toString());
            return super.visitMemberSelect(t, v);
        }
        @Override
        public Void visitMemberReference(MemberReferenceTree t, Void v) {
            use(t, t.getName().toString());
            return super.visitMemberReference(t, v);
        }
    }
    void write() throws IOException {
        try (var syms = writer("symbols.tsv");
                var sites = writer("rename-sites.tsv");
                var graph = writer("domain-edges.tsv")) {
            syms.println("path\tline\tordinal\tkind\towner\tname\ttype\tuses\tlastLine\teditable");
            sites.println("declarationPath\tordinal\tpath\tstartUtf16\tendUtf16");
            for (var s : ordered) {
                var d = s.declaration;
                syms.printf("%s\t%d\t%d\t%s\t%s\t%s\t%s\t%d\t%d\t%b%n", d.file, d.line, s.index,
                        s.kind, s.owner, s.name, s.type, s.count, s.last, s.editable());
                if (s.editable() && s.name.length() <= 5 && d.end > d.start) {
                    for (var use : s.uses)
                        writeSite(sites, s, use);
                    writeSite(sites, s, d);
                }
            }
            graph.println("from\tto\tpath\tline\treferencedType");
            edges.forEach((edge, witness) -> graph.println(edge + "\t" + witness));
        }
        Files.writeString(output.resolve("bindings.sha256"), HexFormat.of().formatHex(bindings.digest()) + "\n");
        Files.writeString(output.resolve("contracts.sha256"), HexFormat.of().formatHex(contracts.digest()) + "\n");
        try (var uses = writer("domain-uses.tsv")) {
            uses.println("from\tto\tpath\tline\treferencedType");
            domainUses.forEach(uses::println);
        }
    }
    void writeSite(PrintWriter w, Symbol s, Site p) {
        w.printf("%s\t%d\t%s\t%d\t%d%n", s.declaration.file, s.index, p.file, p.start, p.end);
    }
    PrintWriter writer(String name) throws IOException {
        return new PrintWriter(Files.newBufferedWriter(output.resolve(name), StandardCharsets.UTF_8));
    }
    public static void main(String[] args) throws Exception {
        Path output = Path.of(args[0]);
        var compiler = ToolProvider.getSystemJavaCompiler();
        try (var manager = compiler.getStandardFileManager(null, Locale.ROOT, StandardCharsets.UTF_8)) {
            var files = manager.getJavaFileObjectsFromStrings(Files.readAllLines(output.resolve("java-files.txt")));
            var diagnostics = new DiagnosticCollector<JavaFileObject>();
            var task = (JavacTask) compiler.getTask(null, manager, diagnostics,
                    List.of("--release", "17", "-proc:none", "-classpath",
                            Files.readString(output.resolve("classpath.txt")).strip()),
                    null, files);
            var units = new ArrayList<CompilationUnitTree>();
            task.parse().forEach(units::add);
            task.analyze();
            var errors = diagnostics.getDiagnostics().stream().filter(d -> d.getKind() == Diagnostic.Kind.ERROR)
                    .toList();
            if (!errors.isEmpty())
                throw new IllegalStateException("Unresolved source: " + errors);
            var inventory = new SourceInventory(Trees.instance(task), output);
            for (boolean declarations : List.of(true, false))
                for (var unit : units)
                    inventory.new Scan(unit, declarations).scan(unit, null);
            inventory.write();
        }
    }
}
