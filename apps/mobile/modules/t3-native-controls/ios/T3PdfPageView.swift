import ExpoModulesCore
import PDFKit
import UIKit

/// A local PDF that opens on one page, which WKWebView cannot do.
final class T3PdfPageView: ExpoView {
  var url: URL?
  /// Counted from 1, as people count pages.
  var page = 1

  private let pdfView = PDFView()

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    pdfView.backgroundColor = .clear
    pdfView.autoScales = true
    addSubview(pdfView)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    pdfView.frame = bounds
    // PDFView ignores a page it is sent to before it has a size. Later layouts keep the reader's place.
    guard pdfView.document == nil, !bounds.isEmpty, let url, let document = PDFDocument(url: url)
    else { return }
    pdfView.document = document
    pdfView.layoutDocumentView()
    if let target = document.page(at: page - 1) { pdfView.go(to: target) }
  }
}
