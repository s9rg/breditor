import com.sun.star.beans.PropertyValue;
import com.sun.star.bridge.XUnoUrlResolver;
import com.sun.star.comp.helper.Bootstrap;
import com.sun.star.connection.NoConnectException;
import com.sun.star.container.XEnumerationAccess;
import com.sun.star.document.MacroExecMode;
import com.sun.star.document.UpdateDocMode;
import com.sun.star.frame.XComponentLoader;
import com.sun.star.frame.XDesktop;
import com.sun.star.lang.XComponent;
import com.sun.star.lang.XServiceInfo;
import com.sun.star.text.XTextDocument;
import com.sun.star.text.XTextFieldsSupplier;
import com.sun.star.text.XTextRange;
import com.sun.star.uno.UnoRuntime;
import com.sun.star.uno.XComponentContext;
import com.sun.star.util.XRefreshable;
import java.nio.file.Path;
import java.util.HashMap;

/**
 * Load one Breditor-generated fixture hidden in a scratch Writer process, print its body paragraphs as loaded,
 * refresh every text field, then print the body paragraphs again. Nothing is saved. Lines are prefixed with
 * "cached\t" or "updated\t"; the field count comes first as "fields\t<n>".
 */
class LibreOfficeCrossReferenceProbe {
    private static PropertyValue property(String name, Object value) {
        PropertyValue property = new PropertyValue();
        property.Name = name;
        property.Value = value;
        return property;
    }

    private static XComponentContext connect(String url) throws Exception {
        var initial = Bootstrap.createInitialComponentContext(new HashMap<String, Object>());
        var service = initial.getServiceManager().createInstanceWithContext("com.sun.star.bridge.UnoUrlResolver", initial);
        var resolver = UnoRuntime.queryInterface(XUnoUrlResolver.class, service);
        for (int attempt = 0; attempt < 80; attempt++) {
            try {
                return UnoRuntime.queryInterface(XComponentContext.class, resolver.resolve(url));
            } catch (NoConnectException error) {
                Thread.sleep(250);
            }
        }
        throw new IllegalStateException("Unable to connect to the scratch Writer process");
    }

    private static void paragraphs(XComponent document, String prefix) throws Exception {
        var text = UnoRuntime.queryInterface(XTextDocument.class, document).getText();
        var elements = UnoRuntime.queryInterface(XEnumerationAccess.class, text).createEnumeration();
        while (elements.hasMoreElements()) {
            Object element = elements.nextElement();
            var info = UnoRuntime.queryInterface(XServiceInfo.class, element);
            if (info == null || !info.supportsService("com.sun.star.text.Paragraph")) continue;
            String value = UnoRuntime.queryInterface(XTextRange.class, element).getString();
            System.out.println(prefix + "\t" + value.replace('\n', ' ').replace('\r', ' ').replace('\t', ' '));
        }
    }

    public static void main(String[] args) throws Exception {
        var context = connect(args[0]);
        var desktop = context.getServiceManager().createInstanceWithContext("com.sun.star.frame.Desktop", context);
        var loader = UnoRuntime.queryInterface(XComponentLoader.class, desktop);
        XComponent document = loader.loadComponentFromURL(Path.of(args[1]).toUri().toString(), "_blank", 0, new PropertyValue[] {
            property("Hidden", true),
            property("ReadOnly", true),
            property("MacroExecutionMode", MacroExecMode.NEVER_EXECUTE),
            property("UpdateDocMode", UpdateDocMode.NO_UPDATE),
        });
        try {
            if (document == null) throw new IllegalStateException("Writer did not load the generated file");
            var fields = UnoRuntime.queryInterface(XTextFieldsSupplier.class, document).getTextFields();
            int count = 0;
            for (var all = fields.createEnumeration(); all.hasMoreElements(); all.nextElement()) count++;
            System.out.println("fields\t" + count);
            paragraphs(document, "cached");
            UnoRuntime.queryInterface(XRefreshable.class, fields).refresh();
            UnoRuntime.queryInterface(XRefreshable.class, document).refresh();
            UnoRuntime.queryInterface(XRefreshable.class, fields).refresh();
            paragraphs(document, "updated");
        } finally {
            if (document != null) document.dispose();
            UnoRuntime.queryInterface(XDesktop.class, desktop).terminate();
        }
    }
}
