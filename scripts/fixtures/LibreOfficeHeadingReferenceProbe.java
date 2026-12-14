import com.sun.star.beans.PropertyValue;
import com.sun.star.bridge.XUnoUrlResolver;
import com.sun.star.comp.helper.Bootstrap;
import com.sun.star.connection.NoConnectException;
import com.sun.star.document.MacroExecMode;
import com.sun.star.document.UpdateDocMode;
import com.sun.star.frame.XComponentLoader;
import com.sun.star.frame.XDesktop;
import com.sun.star.frame.XStorable;
import com.sun.star.lang.XComponent;
import com.sun.star.text.XBookmarksSupplier;
import com.sun.star.text.XTextContent;
import com.sun.star.text.XTextCursor;
import com.sun.star.text.XTextField;
import com.sun.star.text.XTextFieldsSupplier;
import com.sun.star.uno.UnoRuntime;
import com.sun.star.uno.XComponentContext;
import com.sun.star.util.XRefreshable;
import java.nio.file.Path;
import java.util.HashMap;

class LibreOfficeHeadingReferenceProbe {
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

    private static String url(String path) {
        return Path.of(path).toUri().toString();
    }

    public static void main(String[] args) throws Exception {
        var context = connect(args[0]);
        var desktop = context.getServiceManager().createInstanceWithContext("com.sun.star.frame.Desktop", context);
        var loader = UnoRuntime.queryInterface(XComponentLoader.class, desktop);
        XComponent document = loader.loadComponentFromURL(url(args[1]), "_blank", 0, new PropertyValue[] {
            property("Hidden", true),
            property("MacroExecutionMode", MacroExecMode.NEVER_EXECUTE),
            property("UpdateDocMode", UpdateDocMode.NO_UPDATE),
        });
        try {
            if (document == null) throw new IllegalStateException("Writer did not load the DOCX");
            var fields = UnoRuntime.queryInterface(XTextFieldsSupplier.class, document).getTextFields();
            var elements = fields.createEnumeration();
            var field = UnoRuntime.queryInterface(XTextField.class, elements.nextElement());
            if (field == null || elements.hasMoreElements()) throw new IllegalStateException("Expected one text field");
            var bookmarks = UnoRuntime.queryInterface(XBookmarksSupplier.class, document).getBookmarks();
            var bookmark = UnoRuntime.queryInterface(XTextContent.class, bookmarks.getByName(args[3]));
            var anchor = bookmark.getAnchor();
            String cached = field.getPresentation(false);
            if (!anchor.getString().equals(args[4])) throw new IllegalStateException("Expected the whole heading bookmark");
            XTextCursor edit = anchor.getText().createTextCursorByRange(anchor.getStart());
            if (!edit.goRight((short) 1, false) || !edit.goRight((short) 1, true)) {
                throw new IllegalStateException("Could not select the letter inside the bookmark");
            }
            edit.setString("i");
            UnoRuntime.queryInterface(XRefreshable.class, fields).refresh();
            System.out.println(cached);
            System.out.println(field.getPresentation(false));
            UnoRuntime.queryInterface(XStorable.class, document).storeToURL(url(args[2]), new PropertyValue[] {
                property("FilterName", "MS Word 2007 XML"),
            });
        } finally {
            if (document != null) document.dispose();
            UnoRuntime.queryInterface(XDesktop.class, desktop).terminate();
        }
    }
}
