import com.sun.star.beans.PropertyValue;
import com.sun.star.beans.XPropertySet;
import com.sun.star.bridge.XUnoUrlResolver;
import com.sun.star.comp.helper.Bootstrap;
import com.sun.star.connection.NoConnectException;
import com.sun.star.container.XIndexAccess;
import com.sun.star.document.MacroExecMode;
import com.sun.star.document.UpdateDocMode;
import com.sun.star.frame.XComponentLoader;
import com.sun.star.frame.XDesktop;
import com.sun.star.lang.XComponent;
import com.sun.star.text.XDocumentIndex;
import com.sun.star.text.XDocumentIndexesSupplier;
import com.sun.star.text.XTextRange;
import com.sun.star.uno.UnoRuntime;
import com.sun.star.uno.XComponentContext;
import com.sun.star.util.XSearchDescriptor;
import com.sun.star.util.XSearchable;
import java.nio.file.Path;
import java.util.HashMap;

/** Used by capture-libreoffice-contents-check.mjs with a fresh Writer process. */
class LibreOfficeContentsProbe {
    private static PropertyValue property(String name, Object value) {
        PropertyValue property = new PropertyValue();
        property.Name = name;
        property.Value = value;
        return property;
    }

    private static XComponentContext connect(String url) throws Exception {
        XComponentContext initial = Bootstrap.createInitialComponentContext(new HashMap<String, Object>());
        Object service = initial.getServiceManager().createInstanceWithContext("com.sun.star.bridge.UnoUrlResolver", initial);
        XUnoUrlResolver resolver = UnoRuntime.queryInterface(XUnoUrlResolver.class, service);
        for (int attempt = 0; attempt < 80; attempt++) {
            try {
                return UnoRuntime.queryInterface(XComponentContext.class, resolver.resolve(url));
            } catch (NoConnectException error) {
                Thread.sleep(250);
            }
        }
        throw new IllegalStateException("Unable to connect to the scratch Writer process");
    }

    private static void printEntries(String name, XDocumentIndex index) {
        System.out.println(name + "=" + index.getAnchor().getString().replace("\n", "|"));
    }

    public static void main(String[] args) throws Exception {
        XComponentContext context = connect(args[0]);
        Object desktop = context.getServiceManager().createInstanceWithContext("com.sun.star.frame.Desktop", context);
        XComponentLoader loader = UnoRuntime.queryInterface(XComponentLoader.class, desktop);
        XComponent document = loader.loadComponentFromURL(Path.of(args[1]).toUri().toString(), "_blank", 0, new PropertyValue[] {
            property("Hidden", true),
            property("MacroExecutionMode", MacroExecMode.NEVER_EXECUTE),
            property("UpdateDocMode", UpdateDocMode.NO_UPDATE),
        });
        try {
            if (document == null) throw new IllegalStateException("Writer did not load the DOCX");
            XIndexAccess indexes = UnoRuntime.queryInterface(XDocumentIndexesSupplier.class, document).getDocumentIndexes();
            if (indexes.getCount() != 1) throw new IllegalStateException("Expected exactly one index");
            XDocumentIndex index = UnoRuntime.queryInterface(XDocumentIndex.class, indexes.getByIndex(0));
            XPropertySet properties = UnoRuntime.queryInterface(XPropertySet.class, index);
            System.out.println("count=" + indexes.getCount());
            System.out.println("service=" + index.getServiceName());
            System.out.println("maxLevel=" + properties.getPropertyValue("Level"));
            printEntries("cached", index);

            XSearchable search = UnoRuntime.queryInterface(XSearchable.class, document);
            XSearchDescriptor query = search.createSearchDescriptor();
            query.setSearchString(args[2]);
            XTextRange cachedEntry = UnoRuntime.queryInterface(XTextRange.class, search.findFirst(query));
            XTextRange sourceHeading = UnoRuntime.queryInterface(XTextRange.class, search.findNext(cachedEntry, query));
            if (sourceHeading == null || search.findNext(sourceHeading, query) != null) {
                throw new IllegalStateException("Expected a cached entry followed by exactly one source heading");
            }
            sourceHeading.setString(args[3]);
            printEntries("beforeUpdate", index);
            index.update();
            printEntries("updated", index);
        } finally {
            if (document != null) document.dispose();
            UnoRuntime.queryInterface(XDesktop.class, desktop).terminate();
        }
    }
}
