// Prints a page to a paginated PDF with the system WebKit (the engine Safari uses): a WKWebView in an offscreen
// window and NSPrintOperation, the path behind Safari's File > Print. Usage: webkit-print <url> <out.pdf> <ready-js> <result-js>
// It waits until <ready-js> evaluates to true, writes the string <result-js> evaluates to on one stdout line, then prints
// on A4 portrait paper with zero printer margins (the page's own @page margins apply).
import AppKit
import WebKit
let args=CommandLine.arguments
let url=URL(string:args[1])!, out=URL(fileURLWithPath:args[2]), ready=args[3], result=args[4]
final class Printer:NSObject,WKNavigationDelegate{
  let view:WKWebView;let window:NSWindow
  init(_ url:URL){
    view=WKWebView(frame:NSRect(x:0,y:0,width:800,height:1000),configuration:WKWebViewConfiguration())
    window=NSWindow(contentRect:view.frame,styleMask:[.borderless],backing:.buffered,defer:false)
    super.init();window.contentView=view;view.navigationDelegate=self;view.load(URLRequest(url:url))
  }
  func webView(_ webView:WKWebView,didFinish navigation:WKNavigation!){poll(0)}
  func poll(_ n:Int){
    view.evaluateJavaScript(ready){value,_ in
      if (value as? Bool)==true { self.report() }
      else if n>600 { FileHandle.standardError.write("not ready\n".data(using:.utf8)!);exit(2) }
      else { DispatchQueue.main.asyncAfter(deadline:.now()+0.1){self.poll(n+1)} }
    }
  }
  func report(){
    view.evaluateJavaScript(result){value,_ in
      Swift.print("result \((value as? String) ?? "null")");self.print()
    }
  }
  func print(){
    let info=NSPrintInfo()
    info.paperSize=NSSize(width:595.28,height:841.89) // A4 in points
    info.orientation = .portrait
    info.topMargin=0;info.bottomMargin=0;info.leftMargin=0;info.rightMargin=0
    info.horizontalPagination = .automatic;info.verticalPagination = .automatic
    info.isHorizontallyCentered=false;info.isVerticallyCentered=false
    info.jobDisposition = .save
    info.dictionary()[NSPrintInfo.AttributeKey.jobSavingURL]=out
    let op=view.printOperation(with:info)
    op.showsPrintPanel=false;op.showsProgressPanel=false
    op.view?.frame=view.bounds
    op.runModal(for:window,delegate:self,didRun:#selector(done(_:success:contextInfo:)),contextInfo:nil)
  }
  @objc func done(_ op:NSPrintOperation,success:Bool,contextInfo:UnsafeMutableRawPointer?){
    if success { exit(0) } else { FileHandle.standardError.write("print failed\n".data(using:.utf8)!);exit(1) }
  }
}
let app=NSApplication.shared
app.setActivationPolicy(.prohibited)
let printer=Printer(url)
DispatchQueue.main.asyncAfter(deadline:.now()+120){FileHandle.standardError.write("timeout\n".data(using:.utf8)!);exit(3)}
app.run()
