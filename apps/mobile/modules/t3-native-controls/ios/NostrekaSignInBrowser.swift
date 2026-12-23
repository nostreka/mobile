import ExpoModulesCore
import SafariServices
import UIKit

extension T3NativeControlsModule {
  // Expo's openBrowserAsync resolves on dismissal. Sign-in needs confirmation at presentation.
  func presentSignInBrowser(_ url: URL, promise: Promise) {
    guard ["https", "http"].contains(url.scheme?.lowercased() ?? ""),
      url.host != nil, url.user == nil, url.password == nil,
      let presenter = self.appContext?.utilities?.currentViewController(),
      presenter.viewIfLoaded?.window != nil, presenter.presentedViewController == nil,
      !presenter.isBeingDismissed, !presenter.isBeingPresented, !(presenter is SFSafariViewController)
    else {
      promise.resolve(false)
      return
    }
    let browser = SFSafariViewController(url: url)
    presenter.present(browser, animated: true) {
      promise.resolve(browser.viewIfLoaded?.window != nil && !browser.isBeingDismissed)
    }
    // UIKit can drop a presentation without calling its completion.
    if browser.presentingViewController == nil { promise.resolve(false) }
  }
}
