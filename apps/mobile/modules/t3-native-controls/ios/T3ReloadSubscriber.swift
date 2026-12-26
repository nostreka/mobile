import ExpoModulesCore
import UIKit

/// Closes sheets and modal screens when the JavaScript app restarts. When a sheet covers another
/// modal, react-native-screens dismisses only the sheet, and the modal stays over the new app.
public final class T3ReloadSubscriber: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    var restarts = ["RCTTriggerReloadCommandNotification"]
    #if DEBUG
      // The dev launcher swaps apps without a reload command. Closing sheets any earlier crashes
      // react-native-screens, because the old JavaScript still runs and reacts to it.
      restarts.append("RCTJavaScriptDidLoadNotification")
    #endif
    for name in restarts {
      NotificationCenter.default.addObserver(
        self, selector: #selector(dismissPresented), name: Notification.Name(name), object: nil
      )
    }
    return true
  }

  @objc private func dismissPresented() {
    for case let scene as UIWindowScene in UIApplication.shared.connectedScenes {
      for window in scene.windows where window.rootViewController?.presentedViewController != nil {
        window.rootViewController?.dismiss(animated: false)
      }
    }
  }
}
